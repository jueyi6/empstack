export const SUMMARY_SHAPE = `Write this summary as a handoff to an engineer who continues the work with nothing but your text. Use these seven sections, in this order, each under its own heading. Write "none" under a section that has nothing, rather than dropping it.

1. Goal: what the user wants, in the user's terms, and what finished looks like.
2. Constraints and preferences: rules the user set or confirmed, approaches they ruled out, and how they want replies written.
3. Progress, as three lists:
   - Done: only work that a tool result in the conversation shows finished, such as a passing test, a command that succeeded or a file that was written. Name that result.
   - In progress: work that was started but that no tool result shows finished.
   - Blocked: what stopped, with the exact error.
4. Key decisions: each decision, its reason, and who made it (the user, or the assistant on its own).
5. Next steps, in order. Work that was said but not begun goes here, marked "announced, not started".
6. Critical context: facts the next step depends on that the files do not show, such as IDs, versions, environment quirks and approaches already tried that failed.
7. Relevant files: each path, its role in one line, and whether it was changed.

Copy file paths, commands, identifiers and error messages character for character. A plan, a promise or a claim of success that no tool result backs is not Done. Of what an earlier summary holds, leave out finished work whose result is in files or commits, superseded plans and repeated tool details.`;

export function withShape(instructions) {
  if (instructions?.endsWith(SUMMARY_SHAPE)) return instructions;
  return [instructions, SUMMARY_SHAPE].filter(Boolean).join("\n\n");
}
