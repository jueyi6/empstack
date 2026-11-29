// Finish checks: a turn or a worker that tries to end with open plan items, an
// empty answer or a missing Status line gets a bounded continuation.
//
// A cycle runs from one real user prompt to the next. The cycle doc has one
// writer (UserPromptSubmit). Each continuation is its own fact file under the
// cycle, because SubagentStop hooks of parallel workers can run at once.
import { openStore } from "../lib/store.mjs";
import { agentKey } from "../lib/identity.mjs";
import { planState, readJsonl } from "../lib/transcript.mjs";

const MAIN_PLAN_CAP = 3;
const CYCLE_CAP = 8;
const HEAD = "[mpstack finish check]";
const STATUS_LINE = /^\s*(\*\*)?Status:(\*\*)?\s*(done|partial|blocked)\b/i;

const EMPTY = "Your final message is empty. Write your report now as your final message.";
const NO_STATUS = "Your report does not start with a `Status: done|partial|blocked` line. Send the whole report again with that line first.";
const openItems = (items) =>
  ["Your plan still has open items:", ...items.map((t) => `- ${t.content} (${t.status})`), "Continue them, or close each one with its status."].join("\n");

// The main transcript can be huge. Only lines that can change the plan are parsed.
const mayTouchPlan = (raw) =>
  raw.includes("TodoWrite") || raw.includes("mcp__ccd_turn__") || raw.includes('"TaskCreate"') || raw.includes('"TaskUpdate"') || raw.includes('"task":{');

function cycleOf(store) {
  return store.doc("cycle")?.id ?? "none";
}

function continuations(store, cycle) {
  return store.facts("continue", cycle);
}

// Other running background work will wake this agent again, so its plan is not
// finished yet. A stopping subagent lists itself as running.
function waitingOnOthers(input) {
  const tasks = Array.isArray(input.background_tasks) ? input.background_tasks : [];
  return tasks.some((t) => t?.status === "running" && t.id !== input.agent_id);
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join("");
}

function kickoff(lines) {
  const first = lines.find((l) => l?.type === "user");
  return textOf(first?.message?.content);
}

// The report: the last assistant text, or the message of a closing
// SubagentHandback call when the harness delivers the report that way.
function report(input, lines) {
  const text = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
  if (text.trim()) return text;
  for (let i = lines.length - 1; i >= 0; i--) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    const handback = content.find((b) => b?.type === "tool_use" && b.name === "SubagentHandback");
    if (handback) return typeof handback.input?.message === "string" ? handback.input.message : "";
    if (textOf(content).trim()) break;
  }
  return "";
}

// checks: { reason: text }, in the order the texts are shown.
function emit(store, cycle, agent, checks) {
  const n = continuations(store, cycle).filter((c) => c.agent === agent).length;
  store.fact("continue", cycle, `${agent}-${n}`, { agent, reasons: Object.keys(checks) });
  return { context: [HEAD, ...Object.values(checks)].join("\n\n") };
}

export function UserPromptSubmit(input) {
  if (input.agent_id) return;
  if (String(input.prompt ?? "").trimStart().startsWith("<task-notification>")) return;
  openStore(input.session_id).save("cycle", { id: input.prompt_id || "none" });
}

export function Stop(input) {
  if (input.stop_hook_active || waitingOnOthers(input)) return;
  const store = openStore(input.session_id);
  const cycle = cycleOf(store);
  const done = continuations(store, cycle);
  if (done.length >= CYCLE_CAP) return;
  if (done.filter((c) => c.agent === "main" && c.reasons.includes("plan")).length >= MAIN_PLAN_CAP) return;
  const open = planState(readJsonl(input.transcript_path, { match: mayTouchPlan }));
  if (!open.length) return;
  return emit(store, cycle, "main", { plan: openItems(open) });
}

export function SubagentStop(input) {
  if (!input.agent_type || input.stop_hook_active) return;
  const store = openStore(input.session_id);
  const cycle = cycleOf(store);
  const done = continuations(store, cycle);
  if (done.length >= CYCLE_CAP) return;
  const agent = agentKey(input);
  const used = new Set(done.filter((c) => c.agent === agent).flatMap((c) => c.reasons));
  const lines = readJsonl(input.agent_transcript_path);
  const text = report(input, lines);

  const checks = {};
  if (!text.trim()) checks.empty = EMPTY;
  else if (/\bworker\.md\b/.test(kickoff(lines)) && !STATUS_LINE.test(text)) checks.status = NO_STATUS;
  if (!waitingOnOthers(input)) {
    const open = planState(lines);
    if (open.length) checks.plan = openItems(open);
  }
  for (const reason of used) delete checks[reason];
  if (!Object.keys(checks).length) return;
  return emit(store, cycle, agent, checks);
}
