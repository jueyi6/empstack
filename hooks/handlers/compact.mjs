import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, segment, stateRoot } from "../lib/store.mjs";
import { boundaryIndexes, readJsonl, skillLine, skillsUsed } from "../lib/transcript.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\\/g, "/").replace(/\/$/, "");

const COMPACTIONS_KEPT_IDLE = 3;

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

// The folder takes the name of the transcript's project folder, so a digest and
// its transcript share a name even when the session ran inside a worktree.
export function digestPath({ transcript_path, session_id }, env = process.env) {
  const project = basename(dirname(String(transcript_path ?? "")));
  return join(stateRoot(env), "digests", segment(project), `${segment(session_id ?? "")}.md`);
}

// The file a Skill call or a Read loaded, relative to this plugin's skills
// folder: a skill's SKILL.md or an empstack playbook. Undefined for any other file.
function empstackFile(used) {
  if (used.startsWith("empstack:")) return `${used.slice("empstack:".length)}/SKILL.md`;
  const prefix = `${PLUGIN_ROOT}/skills/`;
  if (used.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return undefined;
  const file = used.slice(prefix.length);
  return /^(?:[^/]+\/SKILL|empstack\/playbooks\/[^/]+)\.md$/.test(file) ? file : undefined;
}

function recentFiles(lines) {
  const boundaries = boundaryIndexes(lines);
  const since = boundaries.length >= COMPACTIONS_KEPT_IDLE ? boundaries[boundaries.length - COMPACTIONS_KEPT_IDLE] : -1;
  return [...new Set(skillsUsed(lines, since).map(empstackFile).filter(Boolean))];
}

const label = (file) => {
  const skill = /^([^/]+)\/SKILL\.md$/.exec(file)?.[1];
  return skill ? `empstack:${skill}` : `${basename(file, ".md")} playbook`;
};

export function PreCompact(input) {
  openStore(input.session_id).save("compact", { files: recentFiles(readJsonl(input.transcript_path, { match: skillLine })) });
  return { context: SCHEMA };
}

export function SessionStart(input) {
  if (input.source !== "compact") return;
  const files = openStore(input.session_id).doc("compact")?.files ?? [];
  const notes = ["Actual tool results outrank plans or claims in the summary. Where the two disagree, trust the tool result."];
  if (files.length)
    notes.push(["empstack skills and playbooks used before this compaction. Their text is no longer in context: reload before relying on them by reading each file again.", ...files.map((file) => `- ${label(file)}: ${PLUGIN_ROOT}/skills/${file}`)].join("\n"));
  notes.push(`The full pre-compact record is in ${input.transcript_path}. This is not an instruction to repeat those calls.`);
  return { context: notes.join("\n\n") };
}

export function PostCompact(input) {
  if (!input.compact_summary) return;
  const file = digestPath(input);
  mkdirSync(dirname(file), { recursive: true });
  // The summarizer drafts in <analysis> and answers in <summary>.
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(input.compact_summary)?.[1] ?? input.compact_summary;
  appendFileSync(file, `## ${input.trigger} compaction\n\n${summary.trim()}\n\n`);
}
