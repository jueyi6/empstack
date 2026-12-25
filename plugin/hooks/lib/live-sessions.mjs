// The sessions of this computer that run now, from the file Claude Code keeps for each: `sessions/<pid>.json` in its config folder.
import { under } from "./paths.mjs";

export const HAND_OFF = "mcp__ccd_session__hand_off_to_session";

// The session a start_session or hand-off call says it started; a card the person has yet to press names none.
export function startedSession(answer) {
  const text = JSON.stringify(answer?.result ?? answer?.text ?? "");
  const id = /session_id: (local_[\w-]+)/.exec(text)?.[1];
  return id === undefined ? undefined : { id, title: /session \\+"(.+?)\\+"/.exec(text)?.[1] ?? "" };
}

// `files` keeps what each file said until it changes. Undefined where there is no such folder.
export async function runningSessions(io, configDir, files) {
  if (!configDir) return;
  const dir = under(configDir, "sessions");
  const listed = (await io.list(dir)).filter(({ name }) => /^\d+\.json$/.test(name));
  if (listed.length === 0) return;
  for (const name of files.keys()) if (!listed.some((file) => file.name === name)) files.delete(name);
  const sessions = [];
  for (const { name, mtime } of listed) {
    let file = files.get(name);
    if (file?.at !== mtime) {
      file = { at: mtime, text: (await io.read(under(dir, name))) ?? "" };
      files.set(name, file);
    }
    try {
      const { sessionId, cwd, startedAt, hostSessionId, status } = JSON.parse(file.text);
      if (typeof sessionId === "string") sessions.push({ session: sessionId, cwd, start: startedAt, host: hostSessionId, isBusy: status === "busy" });
    } catch {
      // Half written; the next read has it.
      files.delete(name);
    }
  }
  return sessions;
}
