#!/usr/bin/env node
// Apply the idle proxy to Claude desktop configs by hand, the same way the switch does.
//   node wrap.mjs [--idle 60m | --idle off | --undo] [--keep a,b] [--dry-run] [--node <path>] [config.json ...]
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { claudeDir } from "../hooks/lib/home.mjs";
import { proxyParts } from "../hooks/lib/mcp-idle.mjs";
import { desktopConfigPaths, findNode, parseKeep, parseMcpIdle, planMcpIdle, syncMcpIdle, tempDirsOf, wrappedNodes } from "./lib.mjs";

const USAGE = "usage: node wrap.mjs [--idle 60m|off] [--undo] [--keep a,b] [--dry-run] [--node <path>] [config.json ...]";

function parseArgs(argv) {
  const opts = { idle: "60m", keep: [], dryRun: false, node: undefined, paths: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--idle") opts.idle = argv[++i];
    else if (a === "--undo") opts.idle = "off";
    else if (a === "--keep") opts.keep = parseKeep(argv[++i]);
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--node") opts.node = argv[++i];
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}\n${USAGE}`);
    else opts.paths.push(a);
  }
  if (!parseMcpIdle(opts.idle)) throw new Error(`--idle takes a time such as 60m or 2h, or off\n${USAGE}`);
  return opts;
}

const servers = (text) => JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).mcpServers;

// The env values are tokens and keys; the dry run shows their names only, since an agent running it puts the output in its context.
const hideEnv = (entry) =>
  entry?.env && typeof entry.env === "object" ? { ...entry, env: Object.fromEntries(Object.keys(entry.env).map((k) => [k, "<hidden>"])) } : entry;

function diff(beforeText, afterText) {
  const before = servers(beforeText);
  const after = servers(afterText);
  const out = [];
  for (const name of Object.keys(after)) {
    const a = JSON.stringify(hideEnv(before[name]), null, 2);
    const b = JSON.stringify(hideEnv(after[name]), null, 2);
    if (a === b) continue;
    out.push(`@@ mcpServers.${name}`, ...a.split("\n").map((l) => `- ${l}`), ...b.split("\n").map((l) => `+ ${l}`));
  }
  return out.join("\n");
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const paths = opts.paths.length ? opts.paths : desktopConfigPaths();
  if (!paths.length) return console.log("No Claude desktop config found.");

  if (opts.dryRun) {
    const proxyPath = join(...proxyParts(claudeDir()));
    const node = opts.node ?? findNode() ?? "node";
    for (const path of paths) {
      const text = readFileSync(path, "utf8");
      const liveNodes = wrappedNodes(text).filter(existsSync);
      const plan = planMcpIdle(text, opts.idle, { proxyPath, node, keep: opts.keep, liveNodes, tempDirs: tempDirsOf(process.env) });
      console.log(`${path}: ${plan ? `would wrap ${plan.wrapped.join(", ") || "none"}, unwrap ${plan.unwrapped.join(", ") || "none"}` : "no change"}`);
      if (plan) console.log(diff(text, plan.text));
    }
    return console.log("Dry run, nothing written.");
  }

  const { changed, failed } = syncMcpIdle({ value: opts.idle, keep: opts.keep, node: opts.node, paths });
  for (const c of changed) {
    console.log(`${c.path}: wrapped ${c.wrapped.join(", ") || "none"}, unwrapped ${c.unwrapped.join(", ") || "none"}`);
  }
  for (const f of failed) console.log(`${f.path}: left alone (${f.reason})`);
  if (!changed.length && !failed.length) console.log("Nothing to change.");
  if (changed.length) console.log("Restart the Claude desktop app to apply. The file as it was first is kept as <config>.empstack-backup.");
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
