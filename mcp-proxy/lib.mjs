// Node side of the `mcp idle` switch: finds the desktop configs and writes them, for wrap.mjs.
// The rewrite itself is hooks/lib/mcp-idle.mjs.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKUP_SUFFIX, desktopConfigPlaces, parseConfig, parseMcpIdle, planMcpIdle, proxyParts } from "../hooks/lib/mcp-idle.mjs";

export { NODE_FLAGS, applyMcpIdle, isWrapped, parseKeep, parseMcpIdle, planMcpIdle, unwrap, wrap } from "../hooks/lib/mcp-idle.mjs";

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

export function findNode(env = process.env, platform = process.platform) {
  if (/^node(\.exe)?$/i.test(basename(process.execPath))) return process.execPath;
  const names = platform === "win32" ? ["node.exe"] : ["node"];
  for (const dir of (env.PATH || env.Path || "").split(delimiter).filter(Boolean)) {
    for (const n of names) if (isFile(join(dir, n))) return join(dir, n);
  }
  return null;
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

  const proxyPath = join(...proxyParts(env.CLAUDE_CONFIG_DIR || join(home, ".claude")));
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
    const plan = planMcpIdle(text, setting, { proxyPath, node: nodePath, keep });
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
