import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../lib/store.mjs";
import { events, runGuard } from "./run.mjs";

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

test("session start removes session folders untouched for 30 days, but not its own", () => {
  const env = { EMPSTACK_STATE_DIR: fresh() };
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const recent = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000);
  const session = (id, mtime) => {
    const s = openStore(id, env);
    s.save("cycle", { id });
    s.fact("read", "k", "t1", { id });
    utimesSync(s.dir, mtime, mtime);
    return s.dir;
  };
  const gone = session("gone", old);
  const kept = session("kept", recent);
  const own = session(events.SessionStart.session_id, old);
  assert.equal(runGuard(events.SessionStart, env).code, 0);
  assert.deepEqual([existsSync(gone), existsSync(kept), existsSync(own)], [false, true, true]);
});

// The hooks of parallel tool calls save the same doc at once. On Windows a
// rename onto a file another process is renaming onto fails with EPERM.
test("parallel saves of one doc all land and leave no temp file", async () => {
  const root = fresh();
  const saver = `import { openStore } from ${JSON.stringify(new URL("../lib/store.mjs", import.meta.url).href)};
for (let i = 0; i < 25; i++) openStore("s1").save("ok-main", { at: i });`;
  const errors = await Promise.all(
    Array.from({ length: 16 }, () =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", saver], { env: { ...process.env, EMPSTACK_STATE_DIR: root } });
        let stderr = "";
        child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
        child.on("close", (code) => resolve(code ? stderr.split("\n").find((l) => /Error/.test(l)) : undefined));
      }),
    ),
  );
  assert.deepEqual(errors.filter(Boolean), []);
  assert.deepEqual(readdirSync(join(root, "sessions", "s1")), ["ok-main.json"]);
});
