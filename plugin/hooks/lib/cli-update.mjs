// The desktop app runs a Claude Code of its own and sets DISABLE_AUTOUPDATER for what its sessions start, so the `claude`
// on the PATH, which `claude -p` runs, ages for a person who opens no terminal session. `claude update` works under that variable.
export const DAY_MS = 24 * 60 * 60 * 1000;
const isSet = (value) => value !== undefined && !/^(|0|false|no|off)$/i.test(String(value).trim());

// Whether this session should start `claude update`: in the app, once a day, for a native install whose own updater the
// person left on. `config` is ~/.claude.json; `last` is when an update last started.
export function isDue({ entrypoint, config, settingsEnv, env, last, now }) {
  if (entrypoint !== "claude-desktop" || config?.installMethod !== "native") return false;
  if (config.autoUpdates === false && !config.autoUpdatesProtectedForNative) return false;
  if (["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"].some((name) => isSet(settingsEnv?.[name]))) return false;
  if (["DISABLE_UPDATES", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"].some((name) => isSet(env[name]))) return false;
  return last === undefined || now - last >= DAY_MS;
}
