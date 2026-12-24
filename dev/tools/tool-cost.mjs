#!/usr/bin/env node
// What each tool's schema costs per request, and what plugin/hooks/tools.ts
// saves. Runs one-turn headless sessions with no user settings, plugins or
// MCP servers: one bare, one with plugin/hooks/tools.ts as the only plugin,
// and one per tool with only that tool deferred. Rerun it after a Claude Code
// update and keep DEFER and its comments in plugin/hooks/tools.ts current.
//   node dev/tools/tool-cost.mjs
// Needs a signed-in claude CLI. About 30 sessions at $0.07 each with sonnet.
// Only the CLI's tools are measured; the desktop app's are not reachable here.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defers } from "../../plugin/hooks/tools.ts";
import { claude, claudeSync, MODEL, pluginRoot } from "./routing/lib.mjs";

// The run costs money, so any argument, --help included, gets the header instead.
if (process.argv.length > 2) {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split(/\r?\n/).slice(1);
  console.log(lines.slice(0, lines.findIndex((line) => !line.startsWith("//"))).map((line) => line.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(["--help", "-h"].includes(process.argv[2]) ? 0 : 2);
}

const plugins = mkdtempSync(join(tmpdir(), "empstack-tool-cost-"));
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

// Claude Code runs a session without a plugin's module that cannot load, so ask first whether it can.
function loadable(dir) {
  const run = claudeSync(["plugin", "validate", dir], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`the copy of plugin/hooks/tools.ts does not load: ${run.error?.message ?? run.stdout + run.stderr}`);
  return dir;
}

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
  // The whole folder, since tools.ts imports from lib/.
  const defer = loadable(
    plugin("defer-tools", (file) => {
      cpSync(join(pluginRoot, "hooks"), join(file, ".."), { recursive: true });
      writeFileSync(join(file, "..", "hooks.json"), JSON.stringify({ modules: ["./tools.ts"] }));
    }),
  );
  const bare = await session();
  const tools = bare.tools.filter((t) => t !== "ToolSearch");
  const [withDefer, each] = await Promise.all([
    session(defer),
    pool(tools, 8, async (tool) => ({ tool, ...(await session(plugin(tool, deferOnly(tool)))) })),
  ]);
  const cost = [bare, withDefer, ...each].reduce((n, s) => n + s.cost, 0);
  // Two runs of one prompt differ by a few tokens, so a smaller saving means
  // Claude Code already defers the tool.
  const saved = each.map((s) => ({ tool: s.tool, saved: bare.tokens - s.tokens })).sort((a, b) => b.saved - a.saved);
  const rows = (keep) => saved.filter(keep).map((s) => `  ${s.tool.padEnd(24)} ${s.saved.toLocaleString("en-US").padStart(7)}`);
  const version = claudeSync(["--version"], { encoding: "utf8" }).stdout.trim();
  console.log(`${version}, ${MODEL}. Bare session: ${bare.tokens.toLocaleString("en-US")} prompt tokens, ${bare.tools.length} tools.`);
  console.log(`plugin/hooks/tools.ts saves ${(bare.tokens - withDefer.tokens).toLocaleString("en-US")} tokens per request.`);
  console.log(["Deferred by plugin/hooks/tools.ts, tokens each saves:", ...rows((s) => defers(s.tool))].join("\n"));
  console.log(["Loaded in full, tokens each would save if deferred:", ...rows((s) => !defers(s.tool) && s.saved >= 20)].join("\n"));
  console.log(`Already deferred by Claude Code: ${saved.filter((s) => !defers(s.tool) && s.saved < 20).map((s) => s.tool).join(", ")}`);
  console.log(`${each.length + 2} sessions, $${cost.toFixed(2)}`);
} finally {
  rmSync(plugins, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
