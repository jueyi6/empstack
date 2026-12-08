// Node side of the `mcp idle` switch: finds the desktop configs and writes them, for wrap.mjs.
// The rewrite itself is hooks/lib/mcp-idle.mjs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BACKUP_SUFFIX,
  desktopConfigPlaces,
  isTemporaryNode,
  nodeCandidates,
  parseConfig,
  parseMcpIdle,
  pickNode,
  planMcpIdle,
  proxyParts,
  tempDirsOf,
  wrappedNodes,
} from "../hooks/lib/mcp-idle.mjs";
import { claudeDir } from "../hooks/lib/paths.mjs";

export { NODE_FLAGS, applyMcpIdle, isWrapped, parseKeep, parseMcpIdle, planMcpIdle, tempDirsOf, unwrap, wrap, wrappedNodes } from "../hooks/lib/mcp-idle.mjs";

export const PROXY_SOURCE = fileURLToPath(new URL("./proxy.mjs", import.meta.url));

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
const list = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

export function desktopConfigPaths({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  const { fixed, scans } = desktopConfigPlaces({ env, platform, home });
  const found = fixed.map((parts) => join(...parts));
  for (const { dir, match, parts } of scans) {
    for (const name of list(join(...dir))) if (match.test(name)) found.push(join(...dir, name, ...parts));
  }
  return [...new Set(found)].filter(isFile);
}

// The node running this, then each on PATH: the first that is not temporary, else
// the file a temporary one (fnm's per-shell link) points to, else that one.
export function findNode(env = process.env, platform = process.platform) {
  const isWindows = platform === "win32";
  const tempDirs = tempDirsOf(env);
  const running = /^node(\.exe)?$/i.test(basename(process.execPath)) ? [process.execPath] : [];
  const onPath = nodeCandidates({ path: env.PATH || env.Path || "", isWindows, fnmDir: env.FNM_DIR });
  const node = pickNode([...new Set([...running, ...onPath])].filter(isFile), tempDirs);
  if (node === undefined) return null;
  if (!isTemporaryNode(node, tempDirs)) return node;
  try {
    const real = realpathSync(node);
    return isTemporaryNode(real, tempDirs) ? node : real;
  } catch {
    return node;
  }
}

/**
 * Writes only what changes, atomically, after a one-time `<config>.empstack-backup`; installs proxy.mjs outside the versioned plugin folder.
 * An unparseable config is reported and left alone.
 * @returns {{ changed: {path: string, wrapped: string[], unwrapped: string[]}[], failed: {path: string, reason: string}[] }}
 */
export function syncMcpIdle({ value, keep = [], env = process.env, platform = process.platform, home = homedir(), node, paths } = {}) {
  const result = { changed: [], failed: [] };
  const setting = parseMcpIdle(value);
  if (!setting) return result;
  const targets = paths ?? desktopConfigPaths({ env, platform, home });
  if (!targets.length) return result;

  const proxyPath = join(...proxyParts(claudeDir(env, home)));
  const proxyDir = join(proxyPath, "..");
  const nodePath = setting.off ? "" : (node ?? findNode(env, platform));
  if (!setting.off) {
    if (!nodePath) {
      for (const path of targets) result.failed.push({ path, reason: "no node on PATH to run the proxy" });
      return result;
    }
    const source = readFileSync(PROXY_SOURCE);
    if (!existsSync(proxyPath) || !readFileSync(proxyPath).equals(source)) {
      mkdirSync(proxyDir, { recursive: true });
      writeFileSync(proxyPath, source);
    }
  }

  for (const path of targets) {
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch (err) {
      result.failed.push({ path, reason: err.code ?? err.message });
      continue;
    }
    const liveNodes = setting.off ? [] : wrappedNodes(text).filter(isFile);
    const plan = planMcpIdle(text, setting, { proxyPath, node: nodePath, keep, liveNodes, tempDirs: tempDirsOf(env) });
    if (!plan) {
      if (parseConfig(text) === undefined) result.failed.push({ path, reason: "does not parse as JSON" });
      continue;
    }
    try {
      if (!existsSync(path + BACKUP_SUFFIX)) copyFileSync(path, path + BACKUP_SUFFIX);
      const tmp = `${path}.${process.pid}.tmp`;
      writeFileSync(tmp, plan.text);
      renameSync(tmp, path);
      result.changed.push({ path, wrapped: plan.wrapped, unwrapped: plan.unwrapped });
    } catch (err) {
      result.failed.push({ path, reason: err.code ?? err.message });
    }
  }
  return result;
}
