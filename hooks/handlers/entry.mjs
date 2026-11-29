const context = [
  "empstack is this user's engineering workflow. For any non-trivial engineering task (bug, feature, refactor, perf, investigation, prototype, planning, multi-step or long autonomous work), your first tool call is the Skill `empstack:empstack`. Follow it.",
  "Skip it only for questions, conversation, and a single edit whose exact text the user gave. A bug fix or a change you must investigate or test is never a skip, however small. When unsure, invoke it.",
].join(" ");

export function SessionStart() {
  return { context };
}
