// What empstack keeps across a compaction: the skills to load again, and a digest of every summary.
import { agentKey } from "./identity.mjs";
import { compactedDoc, segment } from "./layout.mjs";
import { readLines } from "./lines.mjs";
import { parent } from "./paths.mjs";
import { readDoc, saveDoc } from "./session.mjs";
import { boundaryIndexes, skillLine, skillsUsed } from "./transcript.mjs";

const COMPACTIONS_KEPT_IDLE = 3;

// The folder takes the name of the transcript's project folder, so a digest and
// its transcript share a name even when the session ran inside a worktree.
// A digest too big to read whole goes on in `<session>.2.md`, `<session>.3.md`, ...
export function digestPath({ transcript_path, session_id }, stateRoot, part = 1) {
  const project = parent(String(transcript_path ?? "")).split(/[\\/]/).at(-1);
  return [stateRoot, "digests", segment(project), `${segment(session_id ?? "")}${part > 1 ? `.${part}` : ""}.md`].join("/");
}

const skillsFolder = (io) => `${io.pluginRoot.replace(/\\/g, "/")}/skills`;

function empstackFile(used, skills) {
  if (used.startsWith("empstack:")) return `${used.slice("empstack:".length)}/SKILL.md`;
  if (used.slice(0, skills.length + 1).toLowerCase() !== `${skills}/`.toLowerCase()) return undefined;
  const file = used.slice(skills.length + 1);
  return /^(?:[^/]+\/SKILL|empstack\/playbooks\/[^/]+)\.md$/.test(file) ? file : undefined;
}

// Without the skills the Skill tool loaded, however long ago: Claude Code puts their text back after every compaction.
function recentFiles(lines, skills) {
  const filesOf = (used) => used.map((one) => empstackFile(one, skills)).filter(Boolean);
  const carried = new Set(filesOf(skillsUsed(lines).filter((used) => used.startsWith("empstack:"))));
  const boundaries = boundaryIndexes(lines);
  const since = boundaries.length >= COMPACTIONS_KEPT_IDLE ? boundaries[boundaries.length - COMPACTIONS_KEPT_IDLE] : -1;
  return [...new Set(filesOf(skillsUsed(lines, since)))].filter((file) => !carried.has(file));
}

const label = (file) => {
  const skill = /^([^/]+)\/SKILL\.md$/.exec(file)?.[1];
  return skill ? `empstack:${skill}` : `${file.slice(file.lastIndexOf("/") + 1, -".md".length)} playbook`;
};

// Gives nothing back: Claude Code shows a PreCompact hook's output in the /compact row, and SUMMARY_SHAPE goes in through module.tsx.
export async function preCompact(input, io) {
  await saveDoc(input, io, compactedDoc(agentKey(input)), { at: Date.now() });
  const lines = await readLines(input.transcript_path, io, skillLine);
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

// A session and its subagents write one digest, each summary after the last. The engine reads 4 MiB of a file whole at most, so a part that holds this much is full.
const PART_BYTES = 3 * 1024 * 1024;
let appended = Promise.resolve();
async function append(input, text, io) {
  const root = await io.stateRoot();
  let part = 1;
  while (await io.exists(digestPath(input, root, part + 1))) part++;
  let file = digestPath(input, root, part);
  let before = await io.head(file, PART_BYTES);
  if (before === undefined && (await io.exists(file))) throw new Error(`${file} cannot be read, so it is left as it is`);
  if (before !== undefined && new TextEncoder().encode(before).length >= PART_BYTES) [file, before] = [digestPath(input, root, part + 1), undefined];
  await io.replace(file, `${before ?? ""}${text}`);
}

export async function postCompact(input, io) {
  if (!input.compact_summary) return;
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(input.compact_summary)?.[1] ?? input.compact_summary;
  const done = appended.then(() => append(input, `## ${input.trigger} compaction\n\n${summary.trim()}\n\n`, io));
  appended = done.catch(() => undefined);
  await done;
}
