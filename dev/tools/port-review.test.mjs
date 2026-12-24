import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clip, entryPoint, findEntry, latestLedger, promptTokens, readLedger, vendorHits } from "./port-review.mjs";

const KEYS = ["pstack", "matt", "tokeneconomizer"];
const LEDGER = `# Update 2026-12-06

Scratch notes above the first block are ignored.

## pstack harness/pstack/claude-code/skills/poteto-mode/SKILL.md
Note: The entry skill now asks for the plan before the first edit,
and says why.
Decision: apply adapted
Destination: \`skills/empstack/SKILL.md\`, skills/empstack/playbooks/feature.md#Build
Reason: Claude Code has no plan tool, so the plan is a message.

## matt skills/engineering/to-spec/SKILL.md, skills/engineering/to-tickets/SKILL.md
- **Note:** Specs now carry acceptance criteria.
- **Decision:** do not take (pstack wins)

## tokeneconomizer: plugin/scripts/te-hook
Note: A new hook event.
Decision: apply
Destination: -

## nobody x.md
Decision: maybe
`;

test("readLedger reads each block's fields, joins wrapped lines and strips backticks and anchors", () => {
  const [a, b] = readLedger(LEDGER, KEYS);
  assert.deepEqual(a, {
    key: "pstack",
    upstream: ["harness/pstack/claude-code/skills/poteto-mode/SKILL.md"],
    note: "The entry skill now asks for the plan before the first edit, and says why.",
    decision: "apply adapted",
    destinations: ["skills/empstack/SKILL.md", "skills/empstack/playbooks/feature.md"],
    reason: "Claude Code has no plan tool, so the plan is a message.",
    problems: [],
  });
  assert.deepEqual([b.key, b.upstream, b.decision, b.reason, b.destinations, b.problems], [
    "matt",
    ["skills/engineering/to-spec/SKILL.md", "skills/engineering/to-tickets/SKILL.md"],
    "do not take",
    "pstack wins",
    [],
    [],
  ]);
});

test("readLedger names what a block is missing", () => {
  const [, , c, d] = readLedger(LEDGER, KEYS);
  assert.deepEqual(c.problems, ["apply needs a Destination"]);
  assert.deepEqual(d.problems, [
    `"nobody" is not an upstream in UPSTREAM.json (pstack, matt, tokeneconomizer)`,
    "no Note",
    `Decision "maybe" is not one of: apply, apply adapted, do not take`,
  ]);
  assert.deepEqual(readLedger("## matt skills/x/SKILL.md\nNote: n\nDecision: do not take\n", KEYS)[0].problems, ["do not take needs a Reason"]);
});

test("findEntry matches an upstream file by its full path or a tail of it", () => {
  const entries = readLedger(LEDGER, KEYS);
  assert.equal(findEntry(entries, "pstack", "harness/pstack/claude-code/skills/poteto-mode/SKILL.md"), entries[0]);
  assert.equal(findEntry(entries, "matt", "skills/engineering/to-tickets/SKILL.md"), entries[1]);
  assert.equal(findEntry(entries, "tokeneconomizer", "plugin/scripts/te-hook"), entries[2]);
  assert.equal(findEntry(entries, "pstack", "harness/pstack/claude-code/skills/poteto-help/SKILL.md"), undefined);
  assert.equal(findEntry(entries, "matt", "harness/pstack/claude-code/skills/poteto-mode/SKILL.md"), undefined);
});

test("latestLedger takes the last dated .md in the folder, and null when there is none", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack ledger-"));
  try {
    assert.equal(latestLedger(join(dir, "missing")), null);
    mkdirSync(join(dir, "update"));
    assert.equal(latestLedger(join(dir, "update")), null);
    for (const f of ["2026-11-30.md", "2026-12-06.md", "2026-12-07.txt"]) writeFileSync(join(dir, "update", f), "");
    assert.equal(latestLedger(join(dir, "update")), join(dir, "update", "2026-12-06.md"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
  assert.equal(entryPoint("plugin/skills/help/SKILL.md", reach), "LISTED");
  assert.equal(entryPoint("plugin/skills/setup/SKILL.md", reach), "MANUAL");
  assert.equal(entryPoint("plugin/skills/grill/SKILL.md", reach), "named by empstack/playbooks/interview.md");
  assert.equal(entryPoint("plugin/skills/lost/SKILL.md", reach), "NONE: nothing starts it");
  assert.equal(entryPoint("plugin/skills/empstack/playbooks/eval.md", reach), "playbook (entry skill routes)");
  assert.equal(entryPoint("plugin/te/lib/x.py", reach), "hook (te)");
});

test("the token sum counts a file once, however many blocks name it, and no code", () => {
  const entry = "plugin/skills/empstack/SKILL.md";
  assert.equal(promptTokens([[entry, 120], ["plugin/hooks/guard.mjs", 900], [entry, 120], ["plugin/agents/slim.md", -20]]), 100);
});
