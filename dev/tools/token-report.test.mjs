import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTEXT_TOOL_DESCRIPTION } from "../../plugin/hooks/lib/compaction.mjs";
import { root } from "./measure.mjs";
import { alwaysOnTexts, landed, measuredEnv, rowKey } from "./token-report.mjs";

test("a row is saved and compared under its name without the count", () => {
  assert.equal(rowKey("skill listing (6 LISTED)"), "skill listing");
  assert.equal(rowKey("agent descriptions (2)"), "agent descriptions");
  assert.equal(rowKey("session-start note"), "session-start note");
});

test("an upstream file's row names where its ledger block landed and sums those files' change", () => {
  const ours = new Map([["skills/a/SKILL.md", 12], ["skills/b/SKILL.md", -5]]);
  assert.deepEqual(landed({ decision: "apply", destinations: ["skills/a/SKILL.md", "skills/b/SKILL.md", "te/x.py"] }, ours), { where: "skills/a/SKILL.md, skills/b/SKILL.md, te/x.py", d: 7 });
  assert.deepEqual(landed({ decision: "do not take", reason: "pstack wins", destinations: [] }, ours), { where: "not taken: pstack wins", d: null });
  assert.deepEqual(landed(undefined, ours), { where: "no ledger block", d: null });
});

test("the always-on text counts the adaptive-autocompact tool's description, which every session loads by default", async () => {
  const rows = new Map(await alwaysOnTexts(root));
  assert.equal(rows.get("adaptive-autocompact tool"), CONTEXT_TOOL_DESCRIPTION);
  assert.ok(CONTEXT_TOOL_DESCRIPTION.length > 0);
});

test("the session-start hooks are measured with TokenEconomizer off, so none starts in the machine's temp folder", () => {
  const scratch = mkdtempSync(join(tmpdir(), "empstack-measured-"));
  try {
    const before = process.env.TE_DISABLE;
    delete process.env.TE_DISABLE;
    try {
      assert.equal(measuredEnv(join(root, "plugin"), scratch).TE_DISABLE, "1");
    } finally {
      if (before !== undefined) process.env.TE_DISABLE = before;
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
