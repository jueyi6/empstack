// The finish checks: what a turn or a subagent's run may not end without.
import { asksCompaction } from "./compaction.mjs";
import { agentKey } from "./identity.mjs";
import { HEAD as LANGUAGE_HEAD, MINIMUM, REPLY_LETTERS, share } from "./language.mjs";
import { languageOf } from "./language-names.mjs";
import { isPrompt, parseJsonl, TAIL_BYTES, textOf } from "./lines.mjs";
import { unvisitedUses } from "./reach.mjs";
import { facts, readDoc, saveFact } from "./session.mjs";
import { boundaryIndexes, planState, recentLines, replies } from "./transcript.mjs";

const MAIN_PLAN_CAP = 3;
const REACH_FILES = 8;
const CYCLE_CAP = 8;
const HEAD = "[empstack finish check]";
const STATUS_LINE = /^\s*(\*\*)?Status:(\*\*)?\s*(done|partial|blocked)\b/i;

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

const running = (input) =>
  (Array.isArray(input.background_tasks) ? input.background_tasks : []).filter((t) => t?.status === "running").map((t) => String(t.id));

const LAUNCHED = /running in background with ID: (\w+)|\bagentId: (\w+)|Monitor started \(task (\w+)/g;

// A background subagent, which lists itself as running, is woken again when work it
// launched ends, so it has not finished. A foreground one is not woken again, and the
// session's list also holds other agents' work.
function waitingOnOwn(input, lines) {
  const ids = new Set(running(input));
  if (!ids.delete(String(input.agent_id)) || !ids.size) return false;
  for (const line of lines) {
    const content = line?.type === "user" ? line.message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content)
      if (block?.type === "tool_result")
        for (const m of textOf(block.content).matchAll(LAUNCHED)) if (ids.has(m[1] ?? m[2] ?? m[3])) return true;
  }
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
    for (let i = boundaries[b] - 1; i >= 0 && !isPrompt(lines[i]); i--)
      if (asksCompaction(lines[i])) return lines.slice(boundaries[b]);
  }
  return lines;
}

export async function stop(input, io) {
  if (input.stop_hook_active || running(input).length) return;
  const b = await budget(input, io);
  if (!b) return;
  const reasons = b.done.filter((c) => c.agent === "main").flatMap((c) => c.reasons);
  const planLeft = reasons.filter((r) => r === "plan").length < MAIN_PLAN_CAP;
  const reachLeft = !reasons.includes("reach");
  if (!planLeft && !reachLeft) return;
  const lines = await recentLines(input, io);
  const checks = {};
  if (planLeft) {
    const open = planState(sinceAdaptive(lines));
    if (open.length) checks.plan = openItems(open);
  }
  if (reachLeft) {
    const note = await reach(lines.slice(cycleStart(lines, b.cycle)), io);
    if (note) checks.reach = note;
  }
  if (!Object.keys(checks).length) return;
  return sendBack(input, io, b, "main", checks);
}

// The transcript can lag behind the message that ended the turn.
async function currentReply(input, io) {
  const text = replies(await recentLines(input, io)).at(-1);
  const last = typeof input.last_assistant_message === "string" ? input.last_assistant_message.trim() : "";
  return last && !text.trimEnd().endsWith(last) ? `${text}\n${last}` : text;
}

export async function replyLanguage(input, io) {
  const language = languageOf(await io.read(await io.languageFile()));
  if (!language) return;
  const cycle = (await readDoc(input, io, "cycle"))?.id ?? "none";
  if ((await facts(input, io, "language", cycle)).length) return;
  const { letters, ratio } = share(await currentReply(input, io), language);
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
  const lines = parseJsonl((await io.tail(input.agent_transcript_path, TAIL_BYTES)) ?? "");
  if (waitingOnOwn(input, lines)) return;
  const text = report(input, lines);

  const checks = {};
  if (!text.trim()) {
    if (!used.has("empty")) checks.empty = EMPTY;
  } else if (!used.has("status") && /\bworker\.md\b/.test(kickoff(lines)) && !STATUS_LINE.test(text)) checks.status = NO_STATUS;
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
