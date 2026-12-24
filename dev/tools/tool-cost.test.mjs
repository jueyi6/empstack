import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeClaude } from "../tests/fake-claude.mjs";

const tool = join(dirname(fileURLToPath(import.meta.url)), "tool-cost.mjs");

test("tool-cost.mjs given any argument prints what it does and starts no paid session", () => {
  // A PATH with node and no claude: a session it tried to start would fail.
  const env = { ...process.env, PATH: dirname(process.execPath), Path: undefined };
  for (const [arg, code] of [["--help", 0], ["-h", 0], ["--run", 2]]) {
    const run = spawnSync(process.execPath, [tool, arg], { encoding: "utf8", env });
    assert.equal(run.status, code, run.stdout + run.stderr);
    assert.match(run.stdout, /^What each tool's schema costs per request/);
    assert.match(run.stdout, /About 30 sessions at \$0\.07 each/);
  }
});

// 30,000 tokens, 4,000 less for each tool the loaded plugin defers. Like Claude Code, a session goes on
// without a module that cannot load, and only `plugin validate` says so.
const standIn = `
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const argv = process.argv.slice(2);
if (argv[0] === "--version") { console.log("0.0.0"); process.exit(); }
const validate = argv[0] === "plugin";
const dir = validate ? argv[2] : argv[argv.indexOf("--plugin-dir") + 1];
const deferred = new Set();
if (validate || argv.includes("--plugin-dir")) try {
  if (process.env.FAKE_BROKEN) throw new Error("cannot import ./lib/gone.mjs");
  for (const module of JSON.parse(readFileSync(join(dir, "hooks", "hooks.json"), "utf8")).modules) {
    const { register } = await import(pathToFileURL(join(dir, "hooks", module)).href);
    const seen = [];
    register((event, { tool }, handler) => seen.push([tool, handler]));
    for (const [tool, handler] of seen)
      if ((await handler({}, {}, async () => ({}))).isDeferred) for (const name of tool) deferred.add(name);
  }
} catch (e) {
  if (validate) { console.log(e.message); process.exit(1); }
}
if (validate) process.exit();
const tools = ["ToolSearch", "Artifact", "Workflow", "Read"];
const tokens = 30000 - 4000 * tools.filter((t) => deferred.has(t)).length;
console.log(JSON.stringify({ type: "system", subtype: "init", tools }));
console.log(JSON.stringify({ type: "result", usage: { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, total_cost_usd: 0 }));
`;
const measure = (vars) => spawnSync(process.execPath, [tool], { encoding: "utf8", env: { ...fakeClaude(standIn), ...vars } });

test("tool-cost.mjs measures plugin/hooks/tools.ts with what it imports", () => {
  const run = measure();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /tools\.ts saves 8,000 tokens per request/);
});

test("tool-cost.mjs stops with the reason when its copy of tools.ts cannot load", () => {
  const run = measure({ FAKE_BROKEN: "1" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /does not load.*cannot import \.\/lib\/gone\.mjs/s);
  assert.doesNotMatch(run.stdout, /saves/);
});
