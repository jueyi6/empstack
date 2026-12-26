// A started run's record (lib/child-runs.mjs) and its clean-up (lib/entry.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parentDir, parseRecord, recordFile, recordText, recordsDir } from "../../../plugin/hooks/lib/child-runs.mjs";
import { prune } from "../../../plugin/hooks/lib/entry.mjs";
import { nodeIo } from "./node-io.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const slashed = (path) => path.replace(/\\/g, "/");

test("a child writes into the folder its parent named, never its own, under a name its session id cannot leave", () => {
  assert.equal(slashed(recordsDir("/data", "p1")), "/data/children/p1");
  assert.equal(slashed(recordFile("/data/children/p1", "../c1")), "/data/children/p1/___c1.json");
  assert.equal(parentDir("/data/children/p1", "c1"), "/data/children/p1");
  assert.equal(parentDir("C:\\data\\children\\p1", "c1"), "C:\\data\\children\\p1");
  for (const inherited of [undefined, "", "/data/children/c1", "C:\\data\\children\\c1", "/data/children/"]) assert.equal(parentDir(inherited, "c1"), undefined, String(inherited));
});

test("a record keeps the first 200 characters of the prompt and reads back; one half written or without a session or start is none", () => {
  const record = { session: "c1", transcript: "/p/c1.jsonl", cwd: "/repo", model: "claude-haiku-4-5", prompt: `  ${"y".repeat(250)}`, start: 5 };
  assert.deepEqual(parseRecord(recordText(record)), { ...record, prompt: "y".repeat(200), end: undefined });
  assert.equal(parseRecord(recordText({ ...record, end: 9 })).end, 9);
  for (const text of [recordText(record).slice(0, 40), "{}", JSON.stringify({ session: "c1" }), JSON.stringify({ start: 5 }), "null"]) assert.equal(parseRecord(text), undefined, text);
});

test("session start removes child records as old as a session's notes, but not its own: a session opened again shows them", async () => {
  const root = mkdtempSync(join(tmpdir(), "empstack-children-"));
  const folder = (parent, days) => {
    const dir = join(root, "children", parent);
    const old = new Date(Date.now() - days * DAY_MS);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "c.json"), "{}");
    utimesSync(join(dir, "c.json"), old, old);
    utimesSync(dir, old, old);
    return dir;
  };
  const dirs = [folder("gone", 31), folder("kept", 29), folder("mine", 31)];
  await prune("mine", nodeIo({ EMPSTACK_STATE_DIR: root }));
  assert.deepEqual(dirs.map((dir) => existsSync(dir)), [false, true, true]);
});
