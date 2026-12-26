// The desktop app runs a Claude Code of its own and sets DISABLE_AUTOUPDATER for what its sessions start, so the `claude`
// on the PATH, which `claude -p` runs, ages for a person who opens no terminal session. `claude update` works under that variable.
export const DAY_MS = 24 * 60 * 60 * 1000;
const isSet = (value) => value !== undefined && !/^(|0|false|no|off)$/i.test(String(value).trim());

// The session's own Claude Code version, which it puts in AI_AGENT: `claude-code_2-1-354_harness`.
export const engineIn = (agent) => /^claude-code_(\d+)-(\d+)-(\d+)/.exec(agent ?? "")?.slice(1).join(".");

const isNewer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;

// Whether sessions here start `claude update`: in the app, for a native install whose own updater the person left on. `config` is ~/.claude.json.
export function isUpdated({ entrypoint, config, settingsEnv, env }) {
  if (entrypoint !== "claude-desktop" || config?.installMethod !== "native") return false;
  if (config.autoUpdates === false && !config.autoUpdatesProtectedForNative) return false;
  if (["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"].some((name) => isSet(settingsEnv?.[name]))) return false;
  return !["DISABLE_UPDATES", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"].some((name) => isSet(env[name]));
}

// Whether it is time for one: once a day, and as soon as the app has a newer Claude Code than at the last try. `last` is when an update last
// started, and `tried` the app's version (`engine`) then.
export function isDue({ last, now, engine, tried }) {
  if (engine && (!tried || isNewer(engine, tried))) return true;
  return last === undefined || now - last >= DAY_MS;
}

// The last line an update that failed wrote; undefined for one that worked or still runs. The log ends with `exit <code>`.
export function failureIn(log) {
  const lines = (log ?? "").replace(/\u001b\[[\d;]*m/g, "").split("\n").map((line) => line.trim()).filter(Boolean);
  const end = lines.pop();
  if (!/^exit \d+$/.test(end ?? "") || end === "exit 0") return undefined;
  return (lines.pop() ?? end).slice(0, 200);
}
