#!/usr/bin/env node
// What each tool's schema costs per request, and what hooks/defer-tools.ts
// saves. Runs one-turn headless sessions with no user settings, plugins or
// MCP servers: one bare, one with hooks/defer-tools.ts as the only plugin,
// and one per tool with only that tool deferred. Rerun it after a Claude Code
// update and keep DEFER and its comments in hooks/defer-tools.ts current.
//   node tools/tool-cost.mjs
// Needs a signed-in claude CLI. About 30 sessions at $0.07 each with sonnet.
// Only the CLI's tools are measured; the desktop app's are not reachable here.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defers } from "../hooks/defer-tools.ts";
import { claude, MODEL, root } from "./routing/lib.mjs";

const plugins = mkdtempSync(join(tmpdir(), "empstack-tool-cost-"));
// A plugin whose only part is a hooks module, written by `write(dir)`.
const plugin = (name, write) => {
  const dir = join(plugins, name);
  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
  mkdirSync(join(dir, "hooks"));
  writeFileSync(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: `tool-cost-${name.toLowerCase()}`, version: "0.0.0" }));
  writeFileSync(join(dir, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.ts"] }));
  write(join(dir, "hooks", "register.ts"));
  return dir;
};
const deferOnly = (tool) => (file) =>
  writeFileSync(file, `export const register = on => {\n  on('tool.describe', { tool: [${JSON.stringify(tool)}] }, async ($, e, next) => ({ ...(await next(e)), isDeferred: true }))\n}\n`);

async function session(pluginDir) {
  const { out, err } = await claude(
    ["--model", MODEL, "--setting-sources", "project,local", "--strict-mcp-config", "--no-session-persistence", "--max-turns", "1",
      "--output-format", "stream-json", "--verbose", ...(pluginDir ? ["--plugin-dir", pluginDir] : [])],
    "Reply with the single word OK.",
  );
  let tools;
  let result;
  for (const line of out.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (event.type === "system" && event.subtype === "init") tools = event.tools;
      if (event.type === "result") result = event;
    } catch {}
  }
  if (!result?.usage) throw new Error(`claude gave no result: ${err.slice(0, 300)}`);
  const u = result.usage;
  return { tokens: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens, tools, cost: result.total_cost_usd ?? 0 };
}

// Runs fn over items, at most `width` at a time.
async function pool(items, width, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

try {
  const bare = await session();
  const tools = bare.tools.filter((t) => t !== "ToolSearch");
  const [withDefer, each] = await Promise.all([
    session(plugin("defer-tools", (file) => copyFileSync(join(root, "hooks", "defer-tools.ts"), file))),
    pool(tools, 8, async (tool) => ({ tool, ...(await session(plugin(tool, deferOnly(tool)))) })),
  ]);
  const cost = [bare, withDefer, ...each].reduce((n, s) => n + s.cost, 0);
  // Two runs of one prompt differ by a few tokens, so a smaller saving means
  // Claude Code already defers the tool.
  const saved = each.map((s) => ({ tool: s.tool, saved: bare.tokens - s.tokens })).sort((a, b) => b.saved - a.saved);
  const rows = (keep) => saved.filter(keep).map((s) => `  ${s.tool.padEnd(24)} ${s.saved.toLocaleString("en-US").padStart(7)}`);
  const version = execFileSync("claude", ["--version"], { encoding: "utf8" }).trim();
  console.log(`${version}, ${MODEL}. Bare session: ${bare.tokens.toLocaleString("en-US")} prompt tokens, ${bare.tools.length} tools.`);
  console.log(`hooks/defer-tools.ts saves ${(bare.tokens - withDefer.tokens).toLocaleString("en-US")} tokens per request.`);
  console.log(["Deferred by hooks/defer-tools.ts, tokens each saves:", ...rows((s) => defers(s.tool))].join("\n"));
  console.log(["Loaded in full, tokens each would save if deferred:", ...rows((s) => !defers(s.tool) && s.saved >= 20)].join("\n"));
  console.log(`Already deferred by Claude Code: ${saved.filter((s) => !defers(s.tool) && s.saved < 20).map((s) => s.tool).join(", ")}`);
  console.log(`${each.length + 2} sessions, $${cost.toFixed(2)}`);
} finally {
  rmSync(plugins, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
