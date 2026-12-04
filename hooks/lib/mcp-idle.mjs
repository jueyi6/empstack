// The `mcp idle` rewrite of a Claude desktop app config: route stdio MCP servers through mcp-proxy/proxy.mjs, or put them back.

export const CONFIG_FILE = "claude_desktop_config.json";
export const BACKUP_SUFFIX = ".empstack-backup";

// Node flags the proxy runs with: an idle proxy holds about 2 MB less private
// memory with them (15.0 MB plain, 13.2 MB with these; Windows 11, Node 24).
// No old-space cap: a base64 screenshot is one message of several MB, and the
// proxy holds it whole while it relays it. A change here rewrites every wrapped
// entry at the next session start.
export const NODE_FLAGS = ["--lite-mode", "--max-semi-space-size=1"];

// Marks an entry whose args were [], since a wrapped entry always has args.
const EMPTY_ARGS = "--empty-args";
const VALUE_OPTIONS = new Set(["--idle-minutes", "--name"]);

/** "60m", "90", "1.5h" → { minutes }; "off" → { off: true }; anything else → null. */
export function parseMcpIdle(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "off") return { off: true };
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|h)?$/.exec(v);
  const minutes = m ? Number(m[1]) * (m[2] === "h" ? 60 : 1) : 0;
  return minutes > 0 ? { minutes } : null;
}

export const mcpIdleName = (setting) =>
  setting.off ? "off" : setting.minutes >= 120 && setting.minutes % 60 === 0 ? `${setting.minutes / 60}h` : `${setting.minutes}m`;

export const parseKeep = (value) =>
  String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStdio = (entry) =>
  isObject(entry) &&
  typeof entry.command === "string" &&
  (entry.args === undefined || Array.isArray(entry.args)) &&
  (!entry.type || entry.type === "stdio");
// empstack installs the proxy at <config dir>/empstack/mcp-proxy/proxy.mjs. Another
// path counts only with empstack's own --idle-minutes before the `--`, so someone
// else's mcp-proxy/proxy.mjs is a server like any other.
const isProxyFile = (arg) => typeof arg === "string" && /(^|[\\/])mcp-proxy[\\/]proxy\.mjs$/.test(arg);
const isEmpstackPath = (arg) => /(^|[\\/])empstack[\\/]mcp-proxy[\\/]proxy\.mjs$/.test(arg);

function readAfter(args, at) {
  let empty = false;
  let idle = false;
  for (let i = at + 1; i < args.length; i += VALUE_OPTIONS.has(args[i]) ? 2 : 1) {
    if (args[i] === EMPTY_ARGS) empty = true;
    if (args[i] === "--idle-minutes") idle = true;
    if (args[i] === "--") return i + 1 < args.length ? { command: args[i + 1], args: args.slice(i + 2), empty, idle } : null;
  }
  return null;
}

function readWrapped(args) {
  if (!Array.isArray(args)) return null;
  for (let at = 0; at < args.length; at++) {
    if (!isProxyFile(args[at])) continue;
    const real = readAfter(args, at);
    if (real && (real.idle || isEmpstackPath(args[at]))) return real;
  }
  return null;
}

export const isWrapped = (entry) => readWrapped(entry?.args) !== null;

const slashed = (path) => String(path ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// A node that can be gone after a reboot or once its shell ends: fnm's per-shell
// links, anything under a temp folder, and the .bin folders npm and pnpm add for one run.
export function isTemporaryNode(path, tempDirs = []) {
  const p = slashed(path).toLowerCase();
  if (/\/(fnm_multishells|node_modules\/\.bin|node-gyp-bin)\//.test(p)) return true;
  if (/^\/tmp\/|^\/var\/folders\/|^\/private\/var\/folders\/|\/appdata\/local\/temp\//.test(p)) return true;
  return tempDirs.some((dir) => dir && p.startsWith(`${slashed(dir).toLowerCase()}/`));
}

/** The first node that is not temporary, else the first; undefined for none. */
export const pickNode = (found, tempDirs = []) => found.find((path) => !isTemporaryNode(path, tempDirs)) ?? found[0];

/** Where to look for node, in order: each PATH folder, then fnm's default alias when FNM_DIR is set. */
export function nodeCandidates({ path = "", isWindows, fnmDir }) {
  const sep = isWindows ? "\\" : "/";
  const dirs = path.split(isWindows ? ";" : ":").filter(Boolean);
  if (fnmDir) dirs.push(isWindows ? `${fnmDir}\\aliases\\default` : `${fnmDir}/aliases/default/bin`);
  return [...new Set(dirs.map((dir) => `${dir.replace(/[\\/]+$/, "")}${sep}${isWindows ? "node.exe" : "node"}`))];
}

/** The node each empstack-wrapped entry runs with, for the caller to check which still exist. */
export function wrappedNodes(text) {
  const servers = parseConfig(text)?.mcpServers;
  if (!isObject(servers)) return [];
  return [...new Set(Object.values(servers).filter((entry) => isStdio(entry) && isWrapped(entry)).map((entry) => entry.command))];
}

// Swapped in place to keep key order; `args` undefined drops the key, and an entry with none gets it right after `command`.
function withCommand(entry, command, args) {
  const out = {};
  for (const [key, value] of Object.entries(entry)) {
    if (key === "command") {
      out.command = command;
      if (!("args" in entry) && args) out.args = args;
    } else if (key === "args") {
      if (args) out.args = args;
    } else out[key] = value;
  }
  return out;
}

export function unwrap(entry) {
  const real = readWrapped(entry?.args);
  if (!real) return entry;
  return withCommand(entry, real.command, real.args.length || real.empty ? real.args : undefined);
}

export function wrap(name, entry, { minutes, proxyPath, node }) {
  const real = unwrap(entry);
  const empty = real.args?.length === 0 ? [EMPTY_ARGS] : [];
  const proxyArgs = [...NODE_FLAGS, proxyPath, "--idle-minutes", String(minutes), "--name", name, ...empty, "--"];
  return withCommand(real, node, [...proxyArgs, real.command, ...(real.args ?? [])]);
}

// `config` as JSON in `original`'s style: its byte order mark, line endings, indent and final newline.
export function format(config, original) {
  const indent = /\n([ \t]+)"/.exec(original)?.[1] ?? "  ";
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const bom = original.charCodeAt(0) === 0xfeff ? original[0] : "";
  const tail = /\r?\n$/.test(original) ? eol : "";
  return bom + JSON.stringify(config, null, indent).replace(/\n/g, eol) + tail;
}

export function parseConfig(text) {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return undefined;
  }
}

/**
 * `liveNodes`: the wrapped entries' nodes (see wrappedNodes) that still exist. A
 * wrapped entry keeps such a node unless it is temporary and `node` is not, so
 * sessions whose PATH finds another node do not rewrite the config back and forth.
 */
export function planMcpIdle(text, value, { proxyPath, node, keep = [], liveNodes = [], tempDirs = [] }) {
  const setting = typeof value === "string" ? parseMcpIdle(value) : value;
  if (!setting) return undefined;
  const config = parseConfig(text);
  if (!isObject(config) || !isObject(config.mcpServers)) return undefined;
  const keepSet = new Set(keep);
  const live = new Set(liveNodes);
  const isKept = (path) => live.has(path) && (!isTemporaryNode(path, tempDirs) || isTemporaryNode(node, tempDirs));
  const servers = {};
  const wrapped = [];
  const unwrapped = [];
  for (const [name, entry] of Object.entries(config.mcpServers)) {
    servers[name] = entry;
    if (!isStdio(entry)) continue;
    const runWith = isWrapped(entry) && isKept(entry.command) ? entry.command : node;
    const next =
      setting.off || keepSet.has(name) ? unwrap(entry) : wrap(name, entry, { minutes: setting.minutes, proxyPath, node: runWith });
    if (JSON.stringify(next) === JSON.stringify(entry)) continue;
    servers[name] = next;
    (isWrapped(next) ? wrapped : unwrapped).push(name);
  }
  if (!wrapped.length && !unwrapped.length) return undefined;
  return { text: format({ ...config, mcpServers: servers }, text), wrapped, unwrapped };
}

export const applyMcpIdle = (text, value, opts) => planMcpIdle(text, value, opts)?.text;

/** Where the desktop app may keep its config: `fixed` paths, and `scans` folders whose entries matching `match` hold it under `parts`. */
export function desktopConfigPlaces({ env = {}, platform, home }) {
  if (/^(darwin|mac)/.test(platform)) return { fixed: [[home, "Library", "Application Support", "Claude", CONFIG_FILE]], scans: [] };
  if (/^win/.test(platform)) {
    const roaming = env.APPDATA || [home, "AppData", "Roaming"];
    const local = env.LOCALAPPDATA || [home, "AppData", "Local"];
    // The packaged app keeps its data in %LOCALAPPDATA%\Claude-Data\claude_<package id>\ and
    // leaves only a .user-data-left marker in %APPDATA%\Claude. Older packaged builds wrote
    // through the MSIX virtual folder under Packages\Claude_<id>\.
    return {
      fixed: [[roaming, "Claude", CONFIG_FILE].flat()],
      scans: [
        { dir: [local, "Claude-Data"].flat(), match: /^claude_/i, parts: [CONFIG_FILE] },
        { dir: [local, "Packages"].flat(), match: /^Claude_/i, parts: ["LocalCache", "Roaming", "Claude", CONFIG_FILE] },
      ],
    };
  }
  return { fixed: [[env.XDG_CONFIG_HOME || [home, ".config"], "Claude", CONFIG_FILE].flat()], scans: [] };
}

/** Every desktop config that is there; `join`, `list` and `isFile` may be sync or async. */
export async function findDesktopConfigs({ env, platform, home, join, list, isFile }) {
  const { fixed, scans } = desktopConfigPlaces({ env, platform, home });
  const candidates = [...fixed.map((parts) => join(...parts))];
  for (const { dir, match, parts } of scans) {
    for (const name of await list(join(...dir))) if (match.test(name)) candidates.push(join(...dir, name, ...parts));
  }
  const unique = [...new Set(candidates)];
  const there = await Promise.all(unique.map((path) => isFile(path)));
  return unique.filter((_, i) => there[i]);
}

export const proxyParts = (configDir) => [configDir, "empstack", "mcp-proxy", "proxy.mjs"];

/** Folders whose files may not outlive a reboot, from TEMP, TMP and TMPDIR. */
export const tempDirsOf = (env = {}) => [env.TEMP, env.TMP, env.TMPDIR].filter(Boolean);

export function restartNote(changed, setting) {
  const names = changed.flatMap((c) => [...c.wrapped, ...c.unwrapped]);
  if (!names.length) return "";
  const did = setting.off ? "put back" : "routed through its MCP idle proxy";
  return `empstack ${did} these Claude desktop app MCP servers at session start: ${names.join(", ")}. Tell the person once, in one line, to restart the Claude desktop app to apply it.`;
}
