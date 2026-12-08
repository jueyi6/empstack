import { pruneState } from "../lib/store.mjs";
import { parseSwitches, readSwitches } from "../lib/switches.mjs";
const TASKS = "(bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work)";
const GUIDED_SKIP =
  "Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it.";
const LITE_RULES =
  "Its Contract section binds. The rest is a catalog: take a playbook or principle when it fits, and skip the rules on naming a stage, the task list and naming principles.";

const guided = `empstack is this user's engineering workflow. For any non-trivial engineering task ${TASKS}, your first tool call is the Skill \`empstack:empstack\`. Follow it. ${GUIDED_SKIP}`;
const lite = `empstack is this user's engineering workflow, and yours is lite: how you solve the task is yours. Before your first edit in a non-trivial engineering task, invoke the Skill \`empstack:empstack\`. ${LITE_RULES}`;
// No hook input names the model (Claude Code 2.1.332, measured), so under auto the model picks its own branch.
const auto = [
  `empstack is this user's engineering workflow. For a non-trivial engineering task ${TASKS}, invoke the Skill \`empstack:empstack\`.`,
  `- If you are a stronger model than Sonnet: invoke it before your first edit. ${LITE_RULES}`,
  `- Otherwise: invoke it as your first tool call and follow it. ${GUIDED_SKIP}`,
].join("\n");

const UNATTENDED = "In an unattended run under any empstack skill, read and follow Unattended runs in `../empstack/SKILL.md`.";
export const NOTES = { guided: `${guided} ${UNATTENDED}`, lite: `${lite} ${UNATTENDED}`, auto: `${auto}\n${UNATTENDED}` };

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
// Every workflow gets it: when compacting pays is about the harness, not how a task is solved.
export const ADAPTIVE =
  " empstack compaction is yours, judged by relevance, not room: when a request doesn't build on your context (another subject or files), compact first, at any size. Say so in one line and call mcp__empstack__adaptive-autocompact with what to keep and the request; empstack compacts as your turn ends and answers it. Kept context is re-read every turn. Size lines are for room.";

export function SessionStart(input) {
  pruneState(input.session_id);
  const switches = readSwitches();
  return { context: (NOTES[switches.workflow] ?? NOTES.auto) + settings(switches) + (switches.adaptiveAutocompact === "on" ? ADAPTIVE : "") };
}
