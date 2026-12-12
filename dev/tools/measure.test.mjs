import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimate, hookCommands, hookContext, modelReads, parseSet, pluginRoot, root, signed, table } from "./measure.mjs";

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
