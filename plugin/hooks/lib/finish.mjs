// The finish checks: what a turn or a subagent's run may not end without.
import { asksCompaction } from "./compaction.mjs";
import { agentKey } from "./identity.mjs";
import { HEAD as LANGUAGE_HEAD, MINIMUM, REPLY_LETTERS, share } from "./language.mjs";
import { readLanguage } from "./language-names.mjs";
import { agentFile, isPrompt, readLines, textOf, toolUses } from "./lines.mjs";
import { scan, unvisitedUses } from "./reach.mjs";
import { within } from "./paths.mjs";
import { PLAN_TOOLS } from "./plan.mjs";
import { addedText } from "./prose.mjs";
import { facts, readDoc, saveFact } from "./session.mjs";
import { boundaryIndexes, planState, recentLines, replies, skillsUsed } from "./transcript.mjs";

const MAIN_PLAN_CAP = 3;
const REACH_FILES = 8;
const CYCLE_CAP = 8;
const HEAD = "[empstack finish check]";
// Measured 2026-12-13 on 2,319 local Opus and Fable requests: 6.4% added 100 or more lines of code inside the project, and 3 of those 149 ran simplify.
const SIMPLIFY_LINES = 100;
const CODE = /\.(m?jsx?|cjs|tsx?|mts|cts|py|go|rs|java|kt|rb|php|cs|c|cc|cpp|h|hpp|swift|sh|ps1|lua|gd|glsl|vue|svelte|scala|dart)$/i;
const THROWAWAY = /(^|[\\/])\.empstack[\\/]/;
const STATUS_LINE = /^\s*[*`]*Status:[*`]*\s*`?(done|partial|blocked)\b/i;
// The first line, or the second under a one-line greeting such as comment-sicko's.
const hasStatus = (text) => text.split("\n").filter((l) => l.trim()).slice(0, 2).some((l) => STATUS_LINE.test(l));

const EMPTY = "Your final message is empty. Write your report now as your final message.";
const NO_STATUS = "Your report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.";
const openItems = (items) =>
  ["Your plan still has open items:", ...items.map((t) => `- ${t.content} (${t.status})`), "Continue them, or close each one with its status."].join("\n");

async function reach(lines, io) {
  const found = await unvisitedUses(lines, io);
  if (!found || (!found.files.length && !found.wide.length)) return undefined;
  const { files, wide } = found;
  return [
    "Your edits changed these names, and this turn never opened these files that use them:",
    ...files.slice(0, REACH_FILES).map((f) => `- ${f.file}: ${f.names.join(", ")}`),
    ...(files.length > REACH_FILES ? [`...and ${files.length - REACH_FILES} more files.`] : []),
    ...wide.map((w) => `\`${w.name}\` is used in ${w.count} files.`),
    "Check each one, or say in your reply why it is unaffected.",
  ].join("\n");
}

const lineCount = (text) => (text ? text.replace(/\n$/, "").split("\n").length : 0);

// Lines of code that successful edits added inside the project; scratch files outside it or under .empstack/ do not count.
function codeLines(lines, cwd) {
  const { results } = scan(lines);
  let n = 0;
  for (const { id, name, input } of toolUses(lines)) {
    const file = String(input?.file_path ?? "");
    const result = results.get(id);
    if (result && !result.failed && CODE.test(file) && within(cwd, file) && !THROWAWAY.test(file)) n += lineCount(addedText(name, input, result.original));
  }
  return n;
}

const ranSimplify = (lines) =>
  skillsUsed(lines).some((s) => /\bsimplify\b/.test(s)) ||
  lines.some((l) => l?.type === "user" && textOf(l.message?.content).includes("<command-name>/simplify</command-name>"));

async function simplify(input, lines, io) {
  if (/\bsimplify\b/i.test(String(input.last_assistant_message ?? "")) || ranSimplify(lines)) return undefined;
  let n = codeLines(lines, input.cwd);
  const agents = new Set(lines.map((l) => (l?.type === "user" ? l.toolUseResult?.agentId : undefined)).filter((id) => typeof id === "string"));
  const read = (id) => readLines(agentFile(input.transcript_path, id), io, (raw) => raw.includes('"tool_use'));
  for (const agentLines of await Promise.all([...agents].map(read))) {
    if (ranSimplify(agentLines)) return undefined;
    n += codeLines(agentLines, input.cwd);
  }
  if (n < SIMPLIFY_LINES) return undefined;
  return `This request added ${n} lines of code and never ran the \`simplify\` skill. Run it on the diff now, or say in one line why it is not needed.`;
}

function cycleStart(lines, cycle) {
  const at = lines.findIndex((l) => l?.type === "user" && l.promptId === cycle);
  return at >= 0 ? at : lines.findLastIndex(isPrompt) + 1;
}

// The checks that already sent this prompt's work back, undefined once it was sent back often enough.
async function budget(input, io) {
  const cycle = (await readDoc(input, io, "cycle"))?.id ?? "none";
  const done = await facts(input, io, "continue", cycle);
  return done.length < CYCLE_CAP ? { cycle, done } : undefined;
}

const runningTasks = (input) => (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter((t) => t?.status === "running");
const running = (input) => runningTasks(input).map((t) => String(t.id));

const LAUNCHED = /running in background with ID: (\w+)|\bagentId: (\w+)|Monitor started \(task (\w+)/g;

// The ids of the background work these lines launched.
function* launched(lines) {
  for (const line of lines) {
    const content = line?.type === "user" ? line.message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content)
      if (block?.type === "tool_result") for (const m of textOf(block.content).matchAll(LAUNCHED)) yield m[1] ?? m[2] ?? m[3];
  }
}

// The lead is woken when a running subagent, or work it launched in this request, ends, so its turn is not over.
// A dev server or Monitor from an earlier request may run all session and holds nothing.
function leadWaits(input, cycleLines) {
  const tasks = runningTasks(input);
  if (tasks.some((t) => t.type === "subagent")) return true;
  const ids = new Set(tasks.map((t) => String(t.id)));
  return ids.size > 0 && [...launched(cycleLines)].some((id) => ids.has(id));
}

// A background subagent, which lists itself as running, is woken again when work it
// launched ends, so it has not finished. A foreground one is not woken again, and the
// session's list also holds other agents' work.
function waitingOnOwn(input, lines) {
  const ids = new Set(running(input));
  if (!ids.delete(String(input.agent_id)) || !ids.size) return false;
  for (const id of launched(lines)) if (ids.has(id)) return true;
  return false;
}

function kickoff(lines) {
  const first = lines.find((l) => l?.type === "user");
  return textOf(first?.message?.content);
}

// Claude Code can deliver the report as the message of a closing SubagentHandback call,
// and last_assistant_message then holds only the text beside it.
function report(input, lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    const handback = content.find((b) => b?.type === "tool_use" && b.name === "SubagentHandback");
    if (handback) return typeof handback.input?.message === "string" ? handback.input.message : "";
    if (textOf(content).trim()) break;
  }
  return typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
}

async function sendBack(input, io, { cycle, done }, agent, checks) {
  const n = done.filter((c) => c.agent === agent).length;
  await saveFact(input, io, "continue", cycle, `${agent}-${n}`, { agent, reasons: Object.keys(checks) });
  return { context: [HEAD, ...Object.values(checks)].join("\n\n") };
}

// An adaptive compaction parks the plan: its summary keeps the open items, so only lines from the last such compaction on count.
function sinceAdaptive(lines) {
  const boundaries = boundaryIndexes(lines);
  for (let b = boundaries.length - 1; b >= 0; b--) {
    for (let i = boundaries[b] - 1; i > (boundaries[b - 1] ?? -1) && !isPrompt(lines[i]); i--)
      if (asksCompaction(lines[i])) return lines.slice(boundaries[b]);
  }
  return lines;
}

export async function stop(input, io) {
  if (input.stop_hook_active) return;
  const b = await budget(input, io);
  if (!b) return;
  const reasons = b.done.filter((c) => c.agent === "main").flatMap((c) => c.reasons);
  const planLeft = reasons.filter((r) => r === "plan").length < MAIN_PLAN_CAP;
  const reachLeft = !reasons.includes("reach");
  const simplifyLeft = !reasons.includes("simplify");
  if (!planLeft && !reachLeft && !simplifyLeft) return;
  const lines = await recentLines(input, io);
  const cycleLines = lines.slice(cycleStart(lines, b.cycle));
  if (leadWaits(input, cycleLines)) return;
  const checks = {};
  // A plan this request never touched was left by the user, who may have interrupted it; it is not this turn's to finish.
  if (planLeft && [...toolUses(cycleLines)].some((u) => PLAN_TOOLS.includes(u.name))) {
    const open = planState(sinceAdaptive(lines));
    if (open.length) checks.plan = openItems(open);
  }
  if (reachLeft) {
    const note = await reach(cycleLines, io);
    if (note) checks.reach = note;
  }
  if (simplifyLeft) {
    const note = await simplify(input, cycleLines, io);
    if (note) checks.simplify = note;
  }
  if (!Object.keys(checks).length) return;
  return sendBack(input, io, b, "main", checks);
}

// The transcript can lag behind the message that ended the turn.
function currentReply(input, lines) {
  const text = replies(lines).at(-1);
  const last = typeof input.last_assistant_message === "string" ? input.last_assistant_message.trim() : "";
  return last && !text.trimEnd().endsWith(last) ? `${text}\n${last}` : text;
}

export async function replyLanguage(input, io) {
  const language = await readLanguage(io);
  if (!language) return;
  const cycle = (await readDoc(input, io, "cycle"))?.id ?? "none";
  if ((await facts(input, io, "language", cycle)).length) return;
  const lines = await recentLines(input, io);
  if (leadWaits(input, lines.slice(cycleStart(lines, cycle)))) return;
  const { letters, ratio } = share(currentReply(input, lines), language);
  if (letters < REPLY_LETTERS || ratio >= MINIMUM) return;
  await saveFact(input, io, "language", cycle, "rewrite", { ratio });
  return {
    context: `${LANGUAGE_HEAD} Your reply was ${Math.floor(ratio * 100)}% ${language.name}. Write the same content again in ${language.name}, with no apology or preface. Keep code, commands, identifiers, paths, URLs and quoted text as they are.`,
  };
}

export async function subagentStop(input, io) {
  if (!input.agent_type || input.stop_hook_active) return;
  const b = await budget(input, io);
  if (!b) return;
  const agent = agentKey(input);
  const used = new Set(b.done.filter((c) => c.agent === agent).flatMap((c) => c.reasons));
  const lines = await readLines(input.agent_transcript_path, io);
  if (waitingOnOwn(input, lines)) return;
  const text = report(input, lines);

  const checks = {};
  if (!text.trim()) {
    if (!used.has("empty")) checks.empty = EMPTY;
  } else if (!used.has("status") && /\bworker\.md\b/.test(kickoff(lines)) && !hasStatus(text)) checks.status = NO_STATUS;
  if (!used.has("plan")) {
    const open = planState(lines);
    if (open.length) checks.plan = openItems(open);
  }
  if (!used.has("reach")) {
    const note = await reach(lines, io);
    if (note) checks.reach = note;
  }
  if (!Object.keys(checks).length) return;
  return sendBack(input, io, b, agent, checks);
}
