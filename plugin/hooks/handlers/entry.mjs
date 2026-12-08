import { fileURLToPath } from "node:url";
import { pruneState } from "../lib/store.mjs";
import { parseSwitches, readSwitches } from "../lib/switches.mjs";
// Every session pays for this note, so it holds only what the model needs before it invokes the skill.
// How closely each model follows the skill is in the skill.
export const NOTE =
  "empstack is this user's engineering workflow. For any non-trivial engineering task (bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work), your first tool call is the Skill `empstack:empstack`. Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it.";

const DEFAULTS = parseSwitches("");

// The entry skill reads the workflow from here. Subagent approval gates any spawn, empstack or not; other switches are read where they apply.
function settings({ workflow, approval }) {
  const set = [
    workflow !== DEFAULTS.workflow && `workflow ${workflow}`,
    approval === "on" && "subagent approval on, so show the delegation plan and spawn; the first spawn of each request asks the person in a dialog",
  ].filter(Boolean);
  return set.length ? ` empstack switches: ${set.join(", ")}.` : "";
}

export function SessionStart(input) {
  pruneState(input.session_id);
  return { context: NOTE + settings(readSwitches()) };
}

// A skill the person types runs without the entry skill, whose Contract holds the unattended-run rule.
const ENTRY_SKILL = fileURLToPath(new URL("../../skills/empstack/SKILL.md", import.meta.url)).replace(/\\/g, "/");
const UNATTENDED = `[empstack] In an unattended run ("don't stop", "run until done", "going to bed"), read and follow Unattended runs in \`${ENTRY_SKILL}\`.`;

export function UserPromptSubmit(input) {
  const skill = /^\s*\/empstack:([\w-]+)/.exec(input.prompt ?? "")?.[1];
  if (skill && skill !== "empstack") return { context: UNATTENDED };
}
