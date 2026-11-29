import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../lib/store.mjs";

const fresh = () => mkdtempSync(join(tmpdir(), "empstack-store-"));

test("state root: EMPSTACK_STATE_DIR, then CLAUDE_PLUGIN_DATA, then the temp dir", () => {
  assert.equal(openStore("s", { EMPSTACK_STATE_DIR: "/a", CLAUDE_PLUGIN_DATA: "/b" }).dir, join("/a", "sessions", "s"));
  assert.equal(openStore("s", { CLAUDE_PLUGIN_DATA: "/b" }).dir, join("/b", "sessions", "s"));
  assert.equal(openStore("s", {}).dir, join(tmpdir(), "empstack", "sessions", "s"));
});

test("a session id cannot leave the sessions folder", () => {
  const root = fresh();
  assert.equal(openStore("../../etc", { EMPSTACK_STATE_DIR: root }).dir, join(root, "sessions", "______etc"));
});

test("facts: each id keeps its own value and kinds and keys stay apart", () => {
  const s = openStore("s1", { EMPSTACK_STATE_DIR: fresh() });
  s.fact("fail", "main", "toolu_1", { sig: "a" });
  s.fact("fail", "main", "toolu_2", { sig: "b" });
  s.fact("fail", "agent1", "toolu_3", { sig: "c" });
  s.fact("ok", "main", "toolu_4", { at: 1 });
  assert.deepEqual(s.facts("fail", "main"), [{ sig: "a" }, { sig: "b" }]);
  assert.deepEqual(s.facts("fail", "agent1"), [{ sig: "c" }]);
  assert.deepEqual(s.facts("ok", "main"), [{ at: 1 }]);
  assert.deepEqual(s.facts("ok", "nobody"), []);
});

test("facts: sessions stay apart", () => {
  const env = { EMPSTACK_STATE_DIR: fresh() };
  openStore("s1", env).fact("fail", "main", "t", { sig: "a" });
  assert.deepEqual(openStore("s2", env).facts("fail", "main"), []);
});

test("doc and save round-trip, and a missing doc is undefined", () => {
  const s = openStore("s1", { EMPSTACK_STATE_DIR: fresh() });
  assert.equal(s.doc("cycle"), undefined);
  s.save("cycle", { n: 1 });
  s.save("cycle", { n: 2 });
  assert.deepEqual(s.doc("cycle"), { n: 2 });
});
