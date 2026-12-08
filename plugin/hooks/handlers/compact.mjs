import { appendFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentKey } from "../lib/identity.mjs";
import { compactedDoc, segment } from "../lib/layout.mjs";
import { openStore, stateRoot } from "../lib/store.mjs";
import { boundaryIndexes, readJsonl, skillLine, skillsUsed } from "../lib/transcript.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\\/g, "/").replace(/\/$/, "");

const COMPACTIONS_KEPT_IDLE = 3;

// The folder takes the name of the transcript's project folder, so a digest and
// its transcript share a name even when the session ran inside a worktree.
export function digestPath({ transcript_path, session_id }, env = process.env) {
  const project = basename(dirname(String(transcript_path ?? "")));
  return join(stateRoot(env), "digests", segment(project), `${segment(session_id ?? "")}.md`);
}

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

// Prints nothing: Claude Code shows a PreCompact hook's output in the /compact row; SUMMARY_SHAPE goes through the hooks module.
export function PreCompact(input) {
  const store = openStore(input.session_id);
  store.save(compactedDoc(agentKey(input)), { at: Date.now() });
  store.save("compact", { files: recentFiles(readJsonl(input.transcript_path, { match: skillLine })) });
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
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(input.compact_summary)?.[1] ?? input.compact_summary;
  appendFileSync(file, `## ${input.trigger} compaction\n\n${summary.trim()}\n\n`);
}
