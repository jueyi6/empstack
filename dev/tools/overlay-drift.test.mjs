import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { driftReport } from "./overlay-drift.mjs";
import { withContexts } from "./overlay-table.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");
const request = (version, text) => ({
  system: [{ type: "text", text: `x-anthropic-billing-header: cc_version=${version}; cc_entrypoint=cli; cch=0;` }, { type: "text", text }],
});

test("the release check says what the table takes off this Claude Code's request, and warns under the sidebar's threshold", async () => {
  const long = "x".repeat(4000);
  const reviewed = request("2.1.347.1", `keep\n${long}\nkeep`);
  const table = await withContexts({ patches: [{ at: "system", lines: [hash(long)], to: "short" }] }, [reviewed]);
  assert.deepEqual(table.captured, ["cli 2.1.347"], "the table names the requests it was reviewed on");
  assert.deepEqual(await driftReport(table, reviewed), ["system prompt overlay: cli 2.1.347 loses 999 tokens to the table (reviewed on cli 2.1.347)"]);
  const moved = await driftReport(table, request("2.1.350.1", `new\n${long}\nkeep`));
  assert.equal(moved[0], "system prompt overlay: cli 2.1.350 loses 0 tokens to the table (reviewed on cli 2.1.347)");
  assert.match(moved[1], /^WARNING: under 500 tokens, so the sidebar warns too\. Capture this Claude Code's requests and redraft: node dev\/tools\/overlay-table\.mjs --stale/);
});
