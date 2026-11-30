import { pruneSessions } from "../lib/store.mjs";
import { parseSwitches, readSwitches } from "../lib/switches.mjs";

const context = [
  "empstack is this user's engineering workflow. For any non-trivial engineering task (bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work), your first tool call is the Skill `empstack:empstack`. Follow it.",
  "Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it.",
  "In an unattended run under any empstack skill, read and follow Unattended runs in `../empstack/SKILL.md`.",
].join(" ");

// One more sentence only for switches off their defaults, so the default note
// stays byte for byte what it was.
const DEFAULTS = parseSwitches("");

function settings({ mode, sideFixes, approval }) {
  const set = [
    mode !== DEFAULTS.mode && `mode ${mode}`,
    sideFixes !== DEFAULTS.sideFixes && `side fixes ${sideFixes}`,
    approval !== DEFAULTS.approval && `approval ${approval}`,
  ].filter(Boolean);
  if (!set.length) return "";
  const wait = approval === "on" ? ", so show the delegation plan and wait for the person's yes before the first subagent" : "";
  return ` empstack switches: ${set.join(", ")}${wait}.`;
}

export function SessionStart(input) {
  pruneSessions(input.session_id);
  return { context: context + settings(readSwitches()) };
}
