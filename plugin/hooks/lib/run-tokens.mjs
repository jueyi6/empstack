import { PROMPT_CHARS } from "./child-runs.mjs";

// A `claude -p` run's tokens, as a subagent's: its latest request's input, cache reads and writes, and output. That last assistant line is near the
// end of its transcript, so a tail is read and not the whole file.
const TAIL = 512 * 1024;

// `isSubagent`: the text is a subagent's own transcript, every line of it marked a side conversation.
export function lastRequestTokens(text, isSubagent = false) {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    let line;
    try {
      line = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const usage = line?.type === "assistant" && (isSubagent || !line.isSidechain) && line.message?.model !== "<synthetic>" ? line.message?.usage : undefined;
    if (!usage) continue;
    return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((n, key) => n + (Number(usage[key]) || 0), 0);
  }
}

// Claude Code names a projects folder after the folder a session runs in, every character but a letter or digit made a dash.
export const projectFolder = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

// Those of `paths` that are there and changed since `since`. Claude Code's listing gives a folder the time 0, so each is asked for its own.
async function changedSince(io, paths, since) {
  const all = await Promise.all(paths.map(async (path) => ({ path, at: await io.mtime(path) })));
  return all.filter(({ at }) => at !== undefined && at >= since);
}

// The transcript of session `id`: in the folder of `cwd`, the session's own, else, with `scan`, in any projects folder, newest first, for a run that
// changed folder first.
export async function runTranscript(io, projects, cwd, id, scan) {
  const own = `${projects}/${projectFolder(cwd)}/${id}.jsonl`;
  if (await io.exists(own)) return own;
  if (!scan) return;
  const paths = (await io.list(projects)).map(({ name }) => `${projects}/${name}/${id}.jsonl`);
  return (await changedSince(io, paths, 0)).sort((a, b) => b.at - a.at)[0]?.path;
}

export async function transcriptTokens(io, path, isSubagent) {
  const text = await io.tail(path, TAIL);
  return text === undefined ? undefined : lastRequestTokens(text, isSubagent);
}

export const HEAD = 64 * 1024;
// A transcript is written once the child has its prompt, and a clock a little behind is no reason to miss it.
const SLACK = 5000;

// What a transcript's head says of a session some session's shell started: that session, its first prompt and when it was written. Undefined until the prompt is there.
export function startedBy(text) {
  const first = firstPrompt(text);
  if (first === undefined) return;
  const line = text.split("\n").find((line) => line.includes('"derived-from"'));
  let parents = [];
  try {
    parents = JSON.parse(line).sessions.map(({ id }) => id);
  } catch {}
  return { ...first, parents, model: /"model":"(claude-[^"]+)"/.exec(text)?.[1] };
}

// The first user line of a transcript's head: its prompt and when it was written. Of a prompt longer than the head, `isCut`, the start is there,
// and the time is that of the line before.
function firstPrompt(text) {
  const lines = text.split("\n");
  const [, cut] = /^\{(?!.*?"isSidechain":true).*?"type":"user",(?:"timestamp":"[^"]*",)?"message":\{"role":"user","content":(?:\[\{"type":"text","text":)?"([^"\\]*(?:\\.[^"\\]*)*)/.exec(lines.at(-1)) ?? [];
  for (const line of lines) {
    if (!line.includes('"user"')) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.type !== "user" || row.isSidechain) continue;
    const content = row.message?.content;
    const prompt = typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => (typeof b?.text === "string" ? b.text : "")).join("\n") : undefined;
    const at = Date.parse(row.timestamp);
    if (prompt !== undefined && !Number.isNaN(at)) return { prompt: prompt.trim(), at };
  }
  if (cut === undefined) return;
  let prompt;
  // Its end may be half an escape.
  for (let off = 0; prompt === undefined && off < 6; off++)
    try {
      prompt = JSON.parse(`"${cut.slice(0, cut.length - off)}"`).replace(/\uFFFD+$/, "").trim();
    } catch {}
  if (prompt === undefined) return;
  const at = Date.parse(text.match(/"timestamp":"[^"]+"/g)?.at(-1).slice('"timestamp":"'.length, -1));
  if (prompt.length >= PROMPT_CHARS && !Number.isNaN(at)) return { prompt, at, isCut: true };
}

// The session id of the transcript a run wrote when the command did not name its session: of the files that changed since the run began, the earliest whose first
// user line starts with the run's prompt and that no other run holds. `heads` keeps what each file's first lines said; `scan` looks in every projects folder, for a run that changed folder.
export async function findRunTranscript(io, projects, cwd, run, { taken, heads, scan }) {
  if (!run.prompt) return;
  const folders = [`${projects}/${projectFolder(cwd)}`];
  if (scan) {
    const others = (await io.list(projects)).map(({ name }) => `${projects}/${name}`).filter((folder) => folder !== folders[0]);
    folders.push(...(await changedSince(io, others, run.start - SLACK)).map(({ path }) => path));
  }
  let best;
  for (const folder of folders) {
    for (const { name, mtime } of await io.list(folder)) {
      const id = name.endsWith(".jsonl") ? name.slice(0, -".jsonl".length) : undefined;
      if (id === undefined || mtime < run.start - SLACK || taken.has(id)) continue;
      const path = `${folder}/${name}`;
      let head = heads.get(path);
      if (head === undefined) {
        const text = await io.head(path, HEAD);
        head = text === undefined ? undefined : firstPrompt(text);
        if (head !== undefined) heads.set(path, head);
      }
      if (head !== undefined && head.at >= run.start - SLACK && head.prompt.startsWith(head.isCut ? run.prompt.slice(0, head.prompt.length) : run.prompt) && (best === undefined || head.at < best.at)) best = { id, at: head.at };
    }
  }
  return best?.id;
}
