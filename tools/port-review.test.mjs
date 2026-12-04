import { test } from "node:test";
import assert from "node:assert/strict";
import { clip, entryPoint, vendorHits } from "./port-review.mjs";

test("vendorHits counts vendor words on added lines only", () => {
  const diff = "--- a/x\n+++ b/x\n-Codex was here\n+Run it in Codex or codex.\n+Copilot too\n context gemini";
  assert.equal(vendorHits(diff), "codex x2, copilot");
  assert.equal(vendorHits("+Claude only"), "");
});

test("clip drops file headers and caps the lines", () => {
  const diff = "diff --git a/x b/x\nindex 1..2\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n";
  assert.equal(clip(diff, Infinity), "@@ -1 +1 @@\n-a\n+b");
  assert.equal(clip(diff, 1), "@@ -1 +1 @@\n... 2 more line(s); --full shows them");
});

test("entryPoint says how the model reaches a file", () => {
  const reach = { listed: ["empstack", "help"], manual: ["setup"], namedBy: (s) => (s === "grill" ? ["empstack/playbooks/interview.md"] : []) };
  assert.equal(entryPoint("skills/help/SKILL.md", reach), "LISTED");
  assert.equal(entryPoint("skills/setup/SKILL.md", reach), "MANUAL");
  assert.equal(entryPoint("skills/grill/SKILL.md", reach), "named by empstack/playbooks/interview.md");
  assert.equal(entryPoint("skills/lost/SKILL.md", reach), "NONE: nothing starts it");
  assert.equal(entryPoint("skills/empstack/playbooks/eval.md", reach), "playbook (entry skill routes)");
  assert.equal(entryPoint("te/lib/x.py", reach), "hook (te)");
});
