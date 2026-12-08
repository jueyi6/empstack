import { pruneState } from "../lib/store.mjs";
import { parseSwitches, readSwitches } from "../lib/switches.mjs";
// Every session pays for this note, so it holds only what the model needs before it invokes the skill.
// How closely each model follows the skill is in the skill.
export const NOTE =
  "empstack is this user's engineering workflow. For any non-trivial engineering task (bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work), your first tool call is the Skill `empstack:empstack`. Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it. In an unattended run under any empstack skill, read and follow Unattended runs in `../empstack/SKILL.md`.";

const DEFAULTS = parseSwitches("");

// The entry skill reads the workflow from here. Subagent approval gates any spawn, empstack or not; other switches are read where they apply.
function settings({ workflow, approval }) {
  const set = [
    workflow !== DEFAULTS.workflow && `workflow ${workflow}`,
    approval === "on" && "subagent approval on, so show the delegation plan and wait for the person's yes before the first subagent",
  ].filter(Boolean);
  return set.length ? ` empstack switches: ${set.join(", ")}.` : "";
}

// `adaptive autocompact: on`: hooks/module.tsx registers the tool this rule names.
// Every workflow gets it: when compacting pays is about the harness, not how a task is solved.
export const ADAPTIVE =
  " empstack compaction is yours, judged by relevance, not room: when a request doesn't build on your context (another subject or files), compact first, at any size. Say so in one line and call mcp__empstack__adaptive-autocompact with what to keep and the request; empstack compacts as your turn ends and answers it. Kept context is re-read every turn. Size lines are for room.";

export function SessionStart(input) {
  pruneState(input.session_id);
  const switches = readSwitches();
  return { context: NOTE + settings(switches) + (switches.adaptiveAutocompact === "on" ? ADAPTIVE : "") };
}
