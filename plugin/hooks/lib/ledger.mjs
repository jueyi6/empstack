// Which of empstack's texts a session was shown and which the model followed, one jsonl file per session in the state
// folder. It is read off the session's own transcripts after the answer, so a turn waits for none of it. Only a
// maintainer's report (dev/tools/cue-report.mjs) reads it, so it is kept only where that person made the folder.
import { standingTools, tracker } from "./cues.mjs";
import { segment } from "./layout.mjs";
import { json } from "./lines.mjs";
import { under } from "./paths.mjs";
import { PREFIX, savedPath } from "./tool-output-fold.mjs";

export const FOLDER = "ledger";
// A longer stretch is read from its end. Two of 5,258 local session transcripts were longer.
const READ_MAX = 64 * 1024 * 1024;
// A stub's own words and the first line it quotes, beside the path.
const STUB_CHARS = 340;

const sessions = new Map();
let version;
const versionOf = async (io) => (version ??= json(await io.read(under(io.pluginRoot, ".claude-plugin", "plugin.json")))?.version);

// Where a session keeps its subagents' transcripts and saved outputs.
export const agentOf = (name) => /^agent-(.+)\.jsonl$/.exec(name)?.[1];
export const folderOf = (transcript) => String(transcript).replace(/\.jsonl$/, "");
// A saved output's tool_use id and its stub's tokens; undefined for another file.
export function stubOf(folder, name) {
  if (!name.startsWith(PREFIX) || !name.endsWith(".txt")) return;
  const id = name.slice(PREFIX.length, -".txt".length);
  return [id, Math.round((STUB_CHARS + savedPath(`${folder}/tool-results`, id).length) / 4)];
}

// False for a file that cannot be read now; it is read from the same byte next time.
async function feed(session, who, path, io) {
  const found = await io.readFrom(path, session.ends.get(path) ?? 0, READ_MAX);
  if (!found) return false;
  session.ends.set(path, found.end);
  for (const raw of found.lines) session.tracker.read(who, raw);
  return true;
}

// A process that comes to the session later reads the transcript from its start and writes the same rows again. What the
// transcript lacks, the tools there were, it takes from the rows before.
async function begin(file, io) {
  const before = ((await io.read(file)) ?? "").split("\n").map(json).filter(Boolean);
  const stubs = new Map();
  const session = { tracker: tracker({ stubs }), stubs, ends: new Map(), mtimes: new Map() };
  session.tracker.stand(standingTools(before));
  return session;
}

async function update(input, io) {
  const id = segment(input.session_id);
  const file = under(await io.stateRoot(), FOLDER, `${id}.jsonl`);
  if (!sessions.has(id)) sessions.set(id, await begin(file, io));
  const session = sessions.get(id);
  const folder = folderOf(input.transcript_path);
  // The engine lists no tools once the session is over.
  const tools = await Promise.resolve(io.toolNames?.()).catch(() => undefined);
  session.tracker.stand(tools ?? []);
  for (const { name } of await io.list(`${folder}/tool-results`)) {
    const stub = stubOf(folder, name);
    if (stub) session.stubs.set(...stub);
  }
  await feed(session, "main", input.transcript_path, io);
  for (const { name, mtime } of await io.list(`${folder}/subagents`)) {
    const who = agentOf(name);
    if (!who || session.mtimes.get(name) === mtime) continue;
    if (await feed(session, who, `${folder}/subagents/${name}`, io)) session.mtimes.set(name, mtime);
  }
  const rows = session.tracker.rows();
  if (!rows.some(({ k }) => k === "shown")) return;
  await io.replace(file, [{ ...session.tracker.head, v: await versionOf(io) }, ...rows].map((row) => `${JSON.stringify(row)}\n`).join(""));
}

export async function ledger(input, io) {
  if (!input.session_id || !input.transcript_path) return;
  await io.later(async () => {
    if (!(await io.exists(under(await io.stateRoot(), FOLDER)))) return;
    await update(input, io);
    if (input.hook_event_name === "SessionEnd") sessions.delete(segment(input.session_id));
  });
}
