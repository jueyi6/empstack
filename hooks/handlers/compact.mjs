// Compaction: PreCompact asks for a handoff-shaped summary and records the
// mpstack skills in use. SessionStart(compact) tells the model what to reload
// and where the full record is. PostCompact keeps the summary as a digest.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore } from "../lib/store.mjs";
import { readJsonl, skillsUsed } from "../lib/transcript.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\\/g, "/").replace(/\/$/, "");

// A skill stays on the reload list until this many compactions pass without a use.
const KEEP = 3;

const SCHEMA = `Write this summary as a handoff to an engineer who continues the work with nothing but your text. Use these seven sections, in this order, each under its own heading. Write "none" under a section that has nothing, rather than dropping it.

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

Copy file paths, commands, identifiers and error messages character for character. A plan, a promise or a claim of success that no tool result backs is not Done.`;

// Where the summaries of one session's compactions are kept:
// <state root>/digests/<project>/<session_id>.md, <project> being cwd as one path segment.
export function digestPath(cwd, sessionId, env = process.env) {
  const root = dirname(dirname(openStore("_", env).dir));
  const project = String(cwd ?? "").replace(/[^A-Za-z0-9]/g, "-") || "_";
  const session = String(sessionId ?? "").replace(/[^A-Za-z0-9_-]/g, "_") || "_";
  return join(root, "digests", project, `${session}.md`);
}

function mpstackSkill(used) {
  if (used.startsWith("mpstack:")) return used.slice("mpstack:".length);
  const m = /\/skills\/([^/]+)\/SKILL\.md$/.exec(used);
  return m && used.toLowerCase() === `${PLUGIN_ROOT}/skills/${m[1]}/SKILL.md`.toLowerCase() ? m[1] : undefined;
}

// mpstack skills used in the conversation since KEEP boundaries ago, in first-use order.
function recentSkills(lines) {
  const boundaries = [];
  lines.forEach((l, i) => l?.type === "system" && l.subtype === "compact_boundary" && boundaries.push(i));
  const since = boundaries.length >= KEEP ? boundaries[boundaries.length - KEEP] : -1;
  return [...new Set(skillsUsed(lines, since).map(mpstackSkill).filter(Boolean))];
}

// Only these lines matter to recentSkills; skipping the rest avoids parsing tool output.
const skillOrBoundary = (raw) => raw.includes("compact_boundary") || (raw.includes('"tool_use"') && /skill/i.test(raw));

export function PreCompact(input) {
  openStore(input.session_id).save("compact", { skills: recentSkills(readJsonl(input.transcript_path, { match: skillOrBoundary })) });
  return { stdout: SCHEMA };
}

export function SessionStart(input) {
  if (input.source !== "compact") return;
  const skills = openStore(input.session_id).doc("compact")?.skills ?? [];
  const notes = ["Actual tool results outrank plans or claims in the summary. Where the two disagree, trust the tool result."];
  if (skills.length)
    notes.push(
      [
        "mpstack skills used before this compaction. Their text is no longer in context: reload before relying on them by reading each file again.",
        ...skills.map((name) => `- mpstack:${name}: ${PLUGIN_ROOT}/skills/${name}/SKILL.md`),
      ].join("\n"),
    );
  notes.push(`The full pre-compact record is in ${input.transcript_path}. This is not an instruction to repeat those calls.`);
  return { context: notes.join("\n\n") };
}

export function PostCompact(input) {
  if (!input.compact_summary) return;
  const file = digestPath(input.cwd, input.session_id);
  mkdirSync(dirname(file), { recursive: true });
  // The summarizer drafts in <analysis> and answers in <summary>. Keep the answer.
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(input.compact_summary)?.[1] ?? input.compact_summary;
  appendFileSync(file, `## ${input.trigger} compaction\n\n${summary.trim()}\n\n`);
}
