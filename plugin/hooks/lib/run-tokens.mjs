// A `claude -p` run's tokens, as a subagent's: its latest request's input, cache reads and writes, and output. That last assistant line is near the
// end of its transcript, so a tail is read and not the whole file.
const TAIL = 512 * 1024;

export function lastRequestTokens(text) {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"usage"')) continue;
    let line;
    try {
      line = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const usage = line?.type === "assistant" && !line.isSidechain && line.message?.model !== "<synthetic>" ? line.message?.usage : undefined;
    if (!usage) continue;
    return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"].reduce((n, key) => n + (Number(usage[key]) || 0), 0);
  }
}

// Claude Code names a projects folder after the folder a session runs in, every character but a letter or digit made a dash.
export const projectFolder = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

// The transcript of session `id`: in the folder of `cwd`, the session's own, else, with `scan`, in any projects folder, newest first, for a run that
// changed folder first.
export async function runTranscript(io, projects, cwd, id, scan) {
  const own = `${projects}/${projectFolder(cwd)}/${id}.jsonl`;
  if (await io.exists(own)) return own;
  if (!scan) return;
  for (const { name } of (await io.list(projects)).sort((a, b) => b.mtime - a.mtime)) {
    const path = `${projects}/${name}/${id}.jsonl`;
    if (await io.exists(path)) return path;
  }
}

export async function transcriptTokens(io, path) {
  const text = await io.tail(path, TAIL);
  return text === undefined ? undefined : lastRequestTokens(text);
}

const HEAD = 64 * 1024;
// A transcript is written once the child has its prompt, and a clock a little behind is no reason to miss it.
const SLACK = 5000;

// The first user line of a transcript's head: its prompt and when it was written.
function firstPrompt(text) {
  for (const line of text.split("\n")) {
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
}

// The session id of the transcript a run wrote when the command did not name its session: of the files that changed since the run began, the earliest whose first
// user line starts with the run's prompt and that no other run holds. `heads` keeps what each file's first lines said; `scan` looks in every projects folder, for a run that changed folder.
export async function findRunTranscript(io, projects, cwd, run, { taken, heads, scan }) {
  if (!run.prompt) return;
  const folders = [projectFolder(cwd)];
  if (scan) for (const { name, mtime } of await io.list(projects)) if (mtime >= run.start - SLACK && !folders.includes(name)) folders.push(name);
  let best;
  for (const folder of folders) {
    for (const { name, mtime } of await io.list(`${projects}/${folder}`)) {
      const id = name.endsWith(".jsonl") ? name.slice(0, -".jsonl".length) : undefined;
      if (id === undefined || mtime < run.start - SLACK || taken.has(id)) continue;
      const path = `${projects}/${folder}/${name}`;
      let head = heads.get(path);
      if (head === undefined) {
        const text = await io.head(path, HEAD);
        head = text === undefined ? undefined : firstPrompt(text);
        if (head !== undefined) heads.set(path, head);
      }
      if (head !== undefined && head.at >= run.start - SLACK && head.prompt.startsWith(run.prompt) && (best === undefined || head.at < best.at)) best = { id, at: head.at };
    }
  }
  return best?.id;
}
