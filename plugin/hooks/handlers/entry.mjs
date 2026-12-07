import { pruneState } from "../lib/store.mjs";
import { parseSwitches, readSwitches } from "../lib/switches.mjs";
import { workflowFor } from "../lib/switchboard.mjs";

const guided = [
  "empstack is this user's engineering workflow. For any non-trivial engineering task (bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work), your first tool call is the Skill `empstack:empstack`. Follow it.",
  "Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it.",
].join(" ");

const lite = [
  "empstack is this user's engineering workflow, and yours is lite: how you solve the task is yours.",
  "Before your first edit in a non-trivial engineering task, invoke the Skill `empstack:empstack`. Its Contract section binds. The rest is a catalog: take a playbook or principle when it fits, and skip the rules on naming a stage, the task list and naming principles.",
].join(" ");

const UNATTENDED = " In an unattended run under any empstack skill, read and follow Unattended runs in `../empstack/SKILL.md`.";
export const NOTES = { guided: guided + UNATTENDED, lite: lite + UNATTENDED };

const DEFAULTS = parseSwitches("");

function settings({ mode, autonomousScope, approval }) {
  const set = [
    mode !== DEFAULTS.mode && `mode ${mode}`,
    autonomousScope !== DEFAULTS.autonomousScope && `autonomous scope ${autonomousScope}`,
    approval !== DEFAULTS.approval && `subagent approval ${approval}`,
  ].filter(Boolean);
  if (!set.length) return "";
  const wait = approval === "on" ? ", so show the delegation plan and wait for the person's yes before the first subagent" : "";
  return ` empstack switches: ${set.join(", ")}${wait}.`;
}

// `adaptive autocompact: on`: hooks/module.tsx registers the tool this rule names.
// Lite states the tool and the cost it saves, and leaves when to compact to the model.
export const ADAPTIVE = {
  guided:
    " empstack compaction is yours, judged by relevance, not room: when a request doesn't build on your context (another subject or files), compact first, at any size. Say so in one line and call mcp__empstack__adaptive-autocompact with what to keep and the request; empstack compacts as your turn ends and answers it. Kept context is re-read every turn. Size lines are for room.",
  lite: " empstack compaction is yours at any size: mcp__empstack__adaptive-autocompact takes what to keep and the request, compacts as your turn ends, then answers it. Kept context is re-read every turn, whether the request builds on it or not. Say so in one line when you call it.",
};

export function SessionStart(input) {
  pruneState(input.session_id);
  const switches = readSwitches();
  const workflow = workflowFor(input.model, switches.workflow);
  return { context: NOTES[workflow] + settings(switches) + (switches.adaptiveAutocompact === "on" ? ADAPTIVE[workflow] : "") };
}
