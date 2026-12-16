import { test } from "node:test";
import assert from "node:assert/strict";
import { listedPlugin, missingFiles } from "./install-smoke.mjs";

test("missingFiles names tracked files the install left out", () => {
  assert.deepEqual(missingFiles(["a.md", "hooks/module.tsx", "te/x.py"], ["a.md", "te/x.py", "node_modules/y.js"]), ["hooks/module.tsx"]);
  assert.deepEqual(missingFiles(["a.md"], ["a.md"]), []);
});

test("listedPlugin finds the plugin by id in claude plugin list --json", () => {
  const json = JSON.stringify([{ id: "other@x", enabled: true }, { id: "empstack@empstack", version: "1.2.3", enabled: true }]);
  assert.equal(listedPlugin(json, "empstack@empstack").version, "1.2.3");
  assert.equal(listedPlugin(json, "missing@x"), undefined);
  assert.equal(listedPlugin("not json", "empstack@empstack"), undefined);
});
