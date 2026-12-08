import { openStore } from "../lib/store.mjs";
import { agentKey } from "../lib/identity.mjs";
import { unvisitedUses } from "../lib/reach.mjs";
import { asksCompaction } from "../lib/compaction.mjs";
import { isPrompt, textOf } from "../lib/lines.mjs";
import { boundaryIndexes, planState, readJsonl } from "../lib/transcript.mjs";

const MAIN_PLAN_CAP = 3;
const REACH_FILES = 8;
const CYCLE_CAP = 8;
const HEAD = "[empstack finish check]";
const STATUS_LINE = /^\s*(\*\*)?Status:(\*\*)?\s*(done|partial|blocked)\b/i;

const EMPTY = "Your final message is empty. Write your report now as your final message.";
const NO_STATUS = "Your report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.";
const openItems = (items) =>
  ["Your plan still has open items:", ...items.map((t) => `- ${t.content} (${t.status})`), "Continue them, or close each one with its status."].join("\n");

function reach(lines) {
  const found = unvisitedUses(lines);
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

function budget(sessionId) {
  const store = openStore(sessionId);
  const cycle = store.doc("cycle")?.id ?? "none";
  const done = store.facts("continue", cycle);
  return done.length < CYCLE_CAP ? { store, cycle, done } : undefined;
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

function emit({ store, cycle, done }, agent, checks) {
  const n = done.filter((c) => c.agent === agent).length;
  store.fact("continue", cycle, `${agent}-${n}`, { agent, reasons: Object.keys(checks) });
  return { context: [HEAD, ...Object.values(checks)].join("\n\n") };
}

export function UserPromptSubmit(input) {
  if (input.agent_id) return;
  if (String(input.prompt ?? "").trimStart().startsWith("<task-notification>")) return;
  openStore(input.session_id).save("cycle", { id: input.prompt_id || "none" });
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

export function Stop(input) {
  if (input.stop_hook_active || running(input).length) return;
  const b = budget(input.session_id);
  if (!b) return;
  const reasons = b.done.filter((c) => c.agent === "main").flatMap((c) => c.reasons);
  const planLeft = reasons.filter((r) => r === "plan").length < MAIN_PLAN_CAP;
  const reachLeft = !reasons.includes("reach");
  if (!planLeft && !reachLeft) return;
  const lines = readJsonl(input.transcript_path);
  const checks = {};
  if (planLeft) {
    const open = planState(sinceAdaptive(lines));
    if (open.length) checks.plan = openItems(open);
  }
  if (reachLeft) {
    const note = reach(lines.slice(cycleStart(lines, b.cycle)));
    if (note) checks.reach = note;
  }
  if (!Object.keys(checks).length) return;
  return emit(b, "main", checks);
}

export function SubagentStop(input) {
  if (!input.agent_type || input.stop_hook_active) return;
  const b = budget(input.session_id);
  if (!b) return;
  const agent = agentKey(input);
  const used = new Set(b.done.filter((c) => c.agent === agent).flatMap((c) => c.reasons));
  const lines = readJsonl(input.agent_transcript_path);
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
    const note = reach(lines);
    if (note) checks.reach = note;
  }
  if (!Object.keys(checks).length) return;
  return emit(b, agent, checks);
}
