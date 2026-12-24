import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryProblems, filesUnder, listedPlugin, trackedPluginFiles, typeProblems } from "./install-smoke.mjs";

const want = { id: "empstack@empstack", version: "1.2.3" };
const good = { enabled: true, version: "1.2.3", installPath: "/x" };

test("entryProblems passes an enabled install at the version with every tracked file", () => {
  assert.deepEqual(entryProblems(good, { ...want, tracked: ["a.md"], files: ["a.md", "node_modules/y.js"] }), []);
});

test("entryProblems names each way an install falls short", () => {
  const p = (entry, tracked = ["a.md", "hooks/module.tsx"], files = ["a.md"]) => entryProblems(entry, { ...want, tracked, files }).join("\n");
  assert.match(p(undefined), /does not show empstack@empstack/);
  assert.match(p({ ...good, enabled: false }), /not enabled/);
  assert.match(p({ ...good, version: "1.2.2" }), /installed at 1\.2\.2, plugin\.json says 1\.2\.3/);
  assert.match(p({ ...good, installPath: undefined }, ["a.md"], undefined), /no installPath/);
  assert.match(p(good, []), /git ls-files plugin listed nothing/);
  assert.match(p(good), /1 tracked file\(s\) missing[\s\S]*hooks\/module\.tsx/);
});

test("trackedPluginFiles reads ls-files -z output, Hangul and spaces as they are", () => {
  assert.deepEqual(trackedPluginFiles("plugin/a.md\0plugin/스킬 폴더/b.md\0"), ["a.md", "스킬 폴더/b.md"]);
  assert.deepEqual(trackedPluginFiles(""), []);
});

test("filesUnder lists nested files with forward slashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "install-smoke-test-"));
  try {
    mkdirSync(join(dir, "hooks", "lib"), { recursive: true });
    writeFileSync(join(dir, "a.md"), "");
    writeFileSync(join(dir, "hooks", "lib", "b.mjs"), "");
    assert.deepEqual(filesUnder(dir).sort(), ["a.md", "hooks/lib/b.mjs"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("entryProblems names an installPath it could not read", () => {
  const files = filesUnder(join(tmpdir(), "install-smoke-no-such-dir"));
  assert.match(entryProblems(good, { ...want, tracked: ["a.md"], files }).join("\n"), /could not read the installed copy at \/x: ENOENT/);
});

test("listedPlugin finds the plugin by id in claude plugin list --json", () => {
  const json = JSON.stringify([{ id: "other@x", enabled: true }, { id: "empstack@empstack", version: "1.2.3", enabled: true }]);
  assert.equal(listedPlugin(json, "empstack@empstack").version, "1.2.3");
  assert.equal(listedPlugin(json, "missing@x"), undefined);
  assert.equal(listedPlugin("not json", "empstack@empstack"), undefined);
});

test("a call Claude Code's declarations do not have is a problem though validate exits 0, a known error is not", () => {
  const stdout = [
    "Validating hooks: /x/hooks/install-check.ts",
    "  ❯ line 18, column 56: error TS2339: Property 'currentFolder' does not exist on type 'Session'.",
    "Validating hooks: /x/hooks/io.ts",
    "  ❯ line 67, column 33: error TS2304: Cannot find name 'setTimeout'.",
  ].join("\n");
  assert.deepEqual(typeProblems({ status: 0, stdout, stderr: "" }, ["io.ts TS2304 Cannot find name 'setTimeout'."]), [
    "plugin/hooks/install-check.ts:18 TS2339 Property 'currentFolder' does not exist on type 'Session'. (not in dev/types/engine-known-errors.txt)",
  ]);
  assert.match(typeProblems({ status: 0, stdout: "Validation passed", stderr: "" }, [])[0], /checked no hooks/);
});
