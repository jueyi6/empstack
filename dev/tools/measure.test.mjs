import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeClaude } from "../tests/fake-claude.mjs";
import "../tests/temp.mjs";
import { count, estimate, hookCommands, hookContext, modelReads, parseSet, root, signed, table } from "./measure.mjs";

test("parseSet reads the names of a Set literal, comments dropped and identifiers looked up", () => {
  const src = 'const LISTED = new Set([ENTRY, "help", \'recall\']);\nconst MANUAL = new Set([\n  // why\n  "setup", "te-config",\n]);';
  assert.deepEqual(parseSet(src, "LISTED", { ENTRY: "empstack" }), ["empstack", "help", "recall"]);
  assert.deepEqual(parseSet(src, "MANUAL"), ["setup", "te-config"]);
  assert.deepEqual(parseSet(src, "OTHER"), []);
});

test("parseSet finds the entry skill and the manual skills in dev/tools/check.mjs", () => {
  const check = readFileSync(join(root, "dev", "tools", "check.mjs"), "utf8");
  assert.ok(parseSet(check, "LISTED", { ENTRY: "empstack" }).includes("empstack"));
  assert.ok(parseSet(check, "MANUAL").includes("setup"));
});

test("hookCommands names each command hook by the script it runs", () => {
  const plugin = mkdtempSync(join(tmpdir(), "empstack-measure-"));
  const command = (text) => ({ hooks: [{ type: "command", command: text }] });
  mkdirSync(join(plugin, "hooks"));
  writeFileSync(join(plugin, "hooks", "hooks.json"), JSON.stringify({ hooks: { Stop: [command('node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"')], SessionEnd: [command('"${CLAUDE_PLUGIN_ROOT}/te/scripts/te-hook" --host claude')] } }));
  assert.deepEqual(hookCommands(plugin).map(({ event, label }) => [event, label]), [["Stop", "guard"], ["SessionEnd", "te-hook"]]);
});

test("hookContext takes additionalContext from a hook's last line, else empty", () => {
  assert.equal(hookContext('{"hookSpecificOutput":{"additionalContext":"hi"}}\n'), "hi");
  assert.equal(hookContext("{}"), "");
  assert.equal(hookContext("not json"), "");
});

test("table pads columns and right-aligns all but the first", () => {
  assert.equal(table(["a", "n"], [["long", "1"], ["x", "100"]]), "a       n\nlong    1\nx     100");
});

test("signed, estimate and modelReads", () => {
  assert.deepEqual([signed(1234), signed(-5), signed(0), signed(null)], ["+1,234", "-5", "0", "-"]);
  assert.equal(estimate("abcdefgh"), 2);
  assert.deepEqual(["plugin/skills/x/SKILL.md", "plugin/agents/a.md", "plugin/te/lib/x.py", "plugin/hooks/guard.mjs"].map(modelReads), [true, true, false, false]);
});

test("a tool run through a symlink or a Windows junction to its folder still runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-link-"));
  try {
    mkdirSync(join(dir, "real"));
    writeFileSync(join(dir, "real", "tool.mjs"), `import { isMain } from ${JSON.stringify(pathToFileURL(join(root, "dev", "tools", "measure.mjs")).href)};\nif (isMain(import.meta.url)) console.log("ran");\n`);
    symlinkSync(join(dir, "real"), join(dir, "link"), "junction");
    const run = (path) => spawnSync(process.execPath, [path], { encoding: "utf8" }).stdout.trim();
    assert.equal(run(join(dir, "real", "tool.mjs")), "ran");
    assert.equal(run(join(dir, "link", "tool.mjs")), "ran");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// An option that is not a whole number used to reach Number(), and NaN runs counted as no regression.
test("a tool refuses a count option that is not a whole number of 1 or more, before it does any work", () => {
  const cases = [
    ["hook-bench.mjs", ["--runs", "abc"], "runs"],
    ["engine-bench.mjs", ["--sessions", "abc"], "sessions"],
    ["hook-bench.mjs", ["--runs", "0"], "runs"],
    ["fold-recovery.mjs", ["--days", "abc"], "days"],
    ["shadow-replay.mjs", ["points", "--out", "none.json", "--count", "abc"], "count"],
    ["shadow-replay.mjs", ["run", "--points", "none.json", "--out", "none.jsonl", "--parallel", "abc"], "parallel"],
    ["task-bench.mjs", ["run", "--conc", "abc"], "conc"],
    ["bench-reach.mjs", ["--runs", "abc"], "runs"],
    ["bench-reach.mjs", ["--files", "1.5"], "files"],
    ["token-report.mjs", ["--top", "many"], "top"],
    ["port-review.mjs", ["--lines", "x"], "lines"],
    ["routing/smoke.mjs", ["--runs", "abc"], "runs"],
    ["routing/invoke.mjs", ["--runs", "abc"], "runs"],
    ["routing/descriptions.mjs", ["--runs", "abc"], "runs"],
    ["routing/entry.mjs", ["--runs", "abc"], "runs"],
  ];
  // A tool that took the option would start sessions with whatever claude it finds.
  const env = fakeClaude("process.exit(1);");
  for (const [script, args, name] of cases) {
    const run = spawnSync(process.execPath, [join(root, "dev", "tools", script), ...args], { env, encoding: "utf8", timeout: 30_000 });
    assert.equal(run.status, 2, `${script} ${args.join(" ")}: ${run.stdout}${run.stderr}`);
    assert.match(run.stderr, new RegExp(`^--${name} takes a whole number of 1 or more, got "${args.at(-1)}"$`, "m"), `${script} ${args.join(" ")}`);
  }
});

test("engine-bench takes no warm-up session, and refuses a --warmup in letters", () => {
  const run = spawnSync(process.execPath, [join(root, "dev", "tools", "engine-bench.mjs"), "--warmup", "abc"], { env: fakeClaude("process.exit(1);"), encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /^--warmup takes a whole number of 0 or more, got "abc"$/m);
  assert.equal(count("warmup", "0", 0), 0);
});

test("the instructions a session gets: the personal ones below the home folder, none with --clean or outside it", async () => {
  const { instructions } = await import("./measure.mjs");
  const top = mkdtempSync(join(tmpdir(), "empstack-home-"));
  const work = join(top, "work");
  const at = (clean, dir, env = {}) => [instructions(clean, dir, { env, home: top }), env.CLAUDE_CODE_DISABLE_CLAUDE_MDS];
  try {
    mkdirSync(work);
    assert.deepEqual(at(false, work), ["none", undefined], "a home folder without any");
    mkdirSync(join(top, ".claude"));
    writeFileSync(join(top, ".claude", "CLAUDE.md"), "x");
    assert.deepEqual(at(false, work), ["personal", undefined]);
    assert.deepEqual(at(true, work), ["none", "1"]);
    assert.deepEqual(at(false, work, { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" }), ["none", "1"], "set by the person");
    assert.deepEqual(at(false, dirname(top)), ["none", undefined]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
