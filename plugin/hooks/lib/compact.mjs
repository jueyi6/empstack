// What empstack keeps across a compaction: the skills to load again, and a digest of every summary.
import { agentKey } from "./identity.mjs";
import { compactedDoc, segment } from "./layout.mjs";
import { parseJsonl, TAIL_BYTES } from "./lines.mjs";
import { parent } from "./paths.mjs";
import { readDoc, saveDoc } from "./session.mjs";
import { boundaryIndexes, skillLine, skillsUsed } from "./transcript.mjs";

const COMPACTIONS_KEPT_IDLE = 3;

// The folder takes the name of the transcript's project folder, so a digest and
// its transcript share a name even when the session ran inside a worktree.
export function digestPath({ transcript_path, session_id }, stateRoot) {
  const project = parent(String(transcript_path ?? "")).split(/[\\/]/).at(-1);
  return [stateRoot, "digests", segment(project), `${segment(session_id ?? "")}.md`].join("/");
}

const skillsFolder = (io) => `${io.pluginRoot.replace(/\\/g, "/")}/skills`;

function empstackFile(used, skills) {
  if (used.startsWith("empstack:")) return `${used.slice("empstack:".length)}/SKILL.md`;
  if (used.slice(0, skills.length + 1).toLowerCase() !== `${skills}/`.toLowerCase()) return undefined;
  const file = used.slice(skills.length + 1);
  return /^(?:[^/]+\/SKILL|empstack\/playbooks\/[^/]+)\.md$/.test(file) ? file : undefined;
}

function recentFiles(lines, skills) {
  const boundaries = boundaryIndexes(lines);
  const since = boundaries.length >= COMPACTIONS_KEPT_IDLE ? boundaries[boundaries.length - COMPACTIONS_KEPT_IDLE] : -1;
  return [...new Set(skillsUsed(lines, since).map((used) => empstackFile(used, skills)).filter(Boolean))];
}

const label = (file) => {
  const skill = /^([^/]+)\/SKILL\.md$/.exec(file)?.[1];
  return skill ? `empstack:${skill}` : `${file.slice(file.lastIndexOf("/") + 1, -".md".length)} playbook`;
};

// Gives nothing back: Claude Code shows a PreCompact hook's output in the /compact row, and SUMMARY_SHAPE goes in through module.tsx.
export async function preCompact(input, io) {
  await saveDoc(input, io, compactedDoc(agentKey(input)), { at: Date.now() });
  const lines = parseJsonl((await io.tail(input.transcript_path, TAIL_BYTES)) ?? "", skillLine);
  await saveDoc(input, io, "compact", { files: recentFiles(lines, skillsFolder(io)) });
}

export async function afterCompaction(input, io) {
  if (input.source !== "compact") return;
  const files = (await readDoc(input, io, "compact"))?.files ?? [];
  const notes = ["Actual tool results outrank plans or claims in the summary. Where the two disagree, trust the tool result."];
  if (files.length)
    notes.push(["empstack skills and playbooks used before this compaction. Their text is no longer in context: reload before relying on them by reading each file again.", ...files.map((file) => `- ${label(file)}: ${skillsFolder(io)}/${file}`)].join("\n"));
  notes.push(`The full pre-compact record is in ${input.transcript_path}. This is not an instruction to repeat those calls.`);
  return { context: notes.join("\n\n") };
}

// A session and its subagents write one digest, each summary after the last.
let appended = Promise.resolve();
async function append(file, text, io) {
  const before = await io.read(file);
  if (before === undefined && (await io.exists(file))) throw new Error(`${file} cannot be read, so it is left as it is`);
  await io.write(file, `${before ?? ""}${text}`);
}

export async function postCompact(input, io) {
  if (!input.compact_summary) return;
  const file = digestPath(input, await io.stateRoot());
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(input.compact_summary)?.[1] ?? input.compact_summary;
  const done = appended.then(() => append(file, `## ${input.trigger} compaction\n\n${summary.trim()}\n\n`, io));
  appended = done.catch(() => undefined);
  await done;
}
