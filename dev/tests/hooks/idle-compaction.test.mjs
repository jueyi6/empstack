// The adaptive idle compaction is empstack's own prompt: the finish checks still count from the person's request after it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRelayed } from "../../../plugin/hooks/lib/lines.mjs";
import { turnStart } from "../../../plugin/hooks/lib/prompt.mjs";
import { readDoc } from "../../../plugin/hooks/lib/session.mjs";
import { testIo } from "./run.mjs";

const WAKE = "empstack adaptive idle compaction: no input for 55 minutes.";

test("the adaptive idle compaction, bare or as the plugin's message, is no request of the person's", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-wake-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const io = testIo({ CLAUDE_PLUGIN_DATA: dir, EMPSTACK_STATE_DIR: dir });
  const start = (prompt_id, prompt) => turnStart({ session_id: "S1", prompt_id, prompt }, io);
  await start("p1", "fix the bug");
  for (const [id, text] of [["p2", WAKE], ["p3", `The empstack plugin sent a message: ${WAKE}`]]) {
    assert.ok(isRelayed(text), text);
    await start(id, text);
    assert.deepEqual(await readDoc({ session_id: "S1" }, io, "cycle"), { id, request: "p1" });
  }
});
