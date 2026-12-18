// Which of empstack's texts a session was shown and which the model followed, one jsonl file per session in the state
// folder. It is read off the session's own transcripts after the answer, so a turn waits for none of it.
import { matters, tracker } from "./cues.mjs";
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

// A file that cannot be read now is read from the same byte next time.
async function feed(session, who, path, io) {
  const found = await io.readFrom(path, session.ends.get(path) ?? 0, READ_MAX);
  if (!found) return;
  session.ends.set(path, found.end);
  for (const raw of found.lines) {
    const line = matters(raw) ? json(raw) : undefined;
    if (!line) continue;
    session.entry ??= line.entrypoint;
    session.cwd ??= line.cwd;
    if (who === "main") session.model = line.message?.model ?? session.model;
    session.tracker.feed(who, line);
  }
}

// A process that comes to the session later reads the transcript from its start and writes the same rows again.
async function update(input, io) {
  const id = segment(input.session_id);
  if (!sessions.has(id)) sessions.set(id, { tracker: tracker(), ends: new Map(), mtimes: new Map(), folds: new Set() });
  const session = sessions.get(id);
  const folder = String(input.transcript_path).replace(/\.jsonl$/, "");
  // The engine lists no tools once the session is over.
  const tools = await Promise.resolve(io.toolNames?.()).catch(() => undefined);
  session.tracker.stand(tools ?? []);
  for (const { name, mtime } of await io.list(`${folder}/tool-results`)) {
    if (!name.startsWith(PREFIX) || session.folds.has(name)) continue;
    session.folds.add(name);
    const call = name.slice(PREFIX.length, -".txt".length);
    session.tracker.folded(call, Math.round((STUB_CHARS + savedPath(`${folder}/tool-results`, call).length) / 4), mtime);
  }
  await feed(session, "main", input.transcript_path, io);
  for (const { name, mtime } of await io.list(`${folder}/subagents`)) {
    const who = /^agent-(.+)\.jsonl$/.exec(name)?.[1];
    if (!who || session.mtimes.get(name) === mtime) continue;
    session.mtimes.set(name, mtime);
    await feed(session, who, `${folder}/subagents/${name}`, io);
  }
  const rows = session.tracker.rows();
  if (!rows.some(({ k }) => k === "shown")) return;
  const head = { k: "session", v: await versionOf(io), entry: session.entry, model: session.model, cwd: session.cwd };
  await io.write(under(await io.stateRoot(), FOLDER, `${id}.jsonl`), [head, ...rows].map((row) => `${JSON.stringify(row)}\n`).join(""));
}

export async function ledger(input, io) {
  if (!input.session_id || !input.transcript_path) return;
  await io.later(async () => {
    await update(input, io);
    if (input.hook_event_name === "SessionEnd") sessions.delete(segment(input.session_id));
  });
}
