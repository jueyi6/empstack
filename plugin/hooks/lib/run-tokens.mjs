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
