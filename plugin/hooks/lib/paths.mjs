// Where empstack's files are. The command hooks pass Node's home and temporary folders;
// the hooks module, which has no Node, passes homeOf and tempOf of its environment.

// Paths of either kind, whatever machine this runs on.
export const isAbsolute = (path) => /^([A-Za-z]:)?[\\/]/.test(path);
// A path as a model writes it, whole: from the home folder, as Git Bash spells a drive (/c/x), or from the working folder.
export function wholePath(path, { cwd, home, isWindows }) {
  if (home && /^~(?=[\\/]|$)/.test(path)) return home + path.slice(1);
  const drive = isWindows && /^\/([a-z])(?=\/|$)/i.exec(path);
  if (drive) return `${drive[1].toUpperCase()}:${path.slice(2) || "/"}`;
  return isAbsolute(path) ? path : `${cwd}/${path}`;
}
export const folded = (path) => String(path ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
// Whether path lies under dir, slashes and case folded.
export const within = (dir, path) => Boolean(dir) && folded(path).startsWith(`${folded(dir)}/`);
export const inside = (dir, name) => (/[\\/]$/.test(dir) ? `${dir}${name}` : `${dir}/${name}`);

export function parent(dir) {
  const path = /^([A-Za-z]:)?[\\/]+$/.test(dir) ? dir : dir.replace(/[\\/]+$/, "");
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (at < 0) return dir;
  const head = path.slice(0, at);
  return head === "" || /^[A-Za-z]:$/.test(head) ? path.slice(0, at + 1) : head;
}

export const under = (base, ...parts) => [base, ...parts].join(base.includes("\\") ? "\\" : "/");

// os.homedir() and os.tmpdir() of an environment.
export const homeOf = (env, isWindows) => (isWindows ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || undefined;
export function tempOf(env, isWindows) {
  const path = isWindows ? env.TEMP || env.TMP || `${env.SystemRoot || env.windir}\\temp` : env.TMPDIR || env.TMP || env.TEMP || "/tmp";
  const slash = isWindows ? "\\" : "/";
  return path.length > 1 && path.endsWith(slash) && !path.endsWith(`:${slash}`) ? path.slice(0, -1) : path;
}

export const claudeDir = (env, home) => env.CLAUDE_CONFIG_DIR || (home && under(home, ".claude"));
const inClaudeDir = (env, home, ...parts) => {
  const dir = claudeDir(env, home);
  return dir && under(dir, ...parts);
};
export const switchesFile = (env, home) => env.EMPSTACK_SWITCHES_FILE || inClaudeDir(env, home, "empstack", "switches.md");
export const overlayRulesFile = (env, home) => env.EMPSTACK_OVERLAY_FILE || inClaudeDir(env, home, "empstack", "prompt-overlay.md");
export const secretsFile = (env, home) => env.EMPSTACK_SECRETS_FILE || inClaudeDir(env, home, "empstack", "secret-masking.txt");
export const languageFile = (env, home) => env.EMPSTACK_LANGUAGE_FILE || inClaudeDir(env, home, "empstack", "language.json");

// TokenEconomizer's state folder, as its paths.py finds it.
export const teHome = (env, home) => env.TOKENECONOMIZER_HOME || (home && under(home, ".tokeneconomizer"));
// TE_DISABLE and TE_SIDECALL as TokenEconomizer reads them.
export const isSet = (value) => ["1", "true", "yes", "on"].includes(String(value ?? "").trim().toLowerCase());
// Its state folder, undefined while it is off.
export const activeTeHome = (env, home) => (isSet(env.TE_DISABLE) || isSet(env.TE_SIDECALL) ? undefined : teHome(env, home));

export const stateRoot = (env, temp) => env.EMPSTACK_STATE_DIR || env.CLAUDE_PLUGIN_DATA || under(temp, "empstack");
