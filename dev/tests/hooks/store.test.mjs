import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, pruneState } from "../../../plugin/hooks/lib/store.mjs";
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

test("session start removes session folders untouched for 30 days, but not its own, nor one whose file was written over since", () => {
  const env = { EMPSTACK_STATE_DIR: fresh() };
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const recent = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000);
  const session = (id, mtime, written = mtime) => {
    const s = openStore(id, env);
    s.save("cycle", { id });
    s.fact("read", "k", "t1", { id });
    utimesSync(join(s.dir, "cycle.json"), written, written);
    for (const name of readdirSync(s.dir)) if (name !== "cycle.json") utimesSync(join(s.dir, name), mtime, mtime);
    utimesSync(s.dir, mtime, mtime);
    return s.dir;
  };
  const gone = session("gone", old);
  const kept = session("kept", recent);
  const writtenOver = session("written-over", old, recent);
  const own = session(events.SessionStart.session_id, old);
  assert.equal(runGuard(events.SessionStart, env).code, 0);
  assert.deepEqual([gone, kept, writtenOver, own].map((dir) => existsSync(dir)), [false, true, true, true]);
});

// The hooks of parallel tool calls save the same doc at once. On Windows a
// rename onto a file another process is renaming onto fails with EPERM. Every
// save returns, and the doc ends as the last save of some writer: a save that
// gave way to another one did so only after that one landed.
test("parallel saves of one doc all land and leave no temp file", async () => {
  const root = fresh();
  const saver = `import { openStore } from ${JSON.stringify(new URL("../../../plugin/hooks/lib/store.mjs", import.meta.url).href)};
for (let i = 0; i < 50; i++) openStore("s1").save("ok-main", { at: i });`;
  const errors = await Promise.all(
    Array.from({ length: 32 }, () =>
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
  assert.deepEqual(openStore("s1", { EMPSTACK_STATE_DIR: root }).doc("ok-main"), { at: 49 });
});

test("digests untouched for 30 days go, and so does a project left with none", () => {
  const root = fresh();
  const env = { EMPSTACK_STATE_DIR: root };
  const now = Date.now();
  const digest = (project, name, daysOld) => {
    const dir = join(root, "digests", project);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, name);
    writeFileSync(file, "## auto compaction\n\nsummary\n\n");
    const t = (now - daysOld * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(file, t, t);
    return file;
  };
  digest("old", "a.md", 40);
  digest("mixed", "stale.md", 31);
  digest("mixed", "fresh.md", 2);
  pruneState("s1", env, now);
  assert.deepEqual(readdirSync(join(root, "digests")), ["mixed"]);
  assert.deepEqual(readdirSync(join(root, "digests", "mixed")), ["fresh.md"]);
  // Within a day of that run, it does not look again.
  digest("later", "b.md", 40);
  pruneState("s1", env, now + 60 * 60 * 1000);
  assert.ok(existsSync(join(root, "digests", "later", "b.md")));
  pruneState("s1", env, now + 25 * 60 * 60 * 1000);
  assert.ok(!existsSync(join(root, "digests", "later")));
  pruneState("s1", { EMPSTACK_STATE_DIR: join(root, "none") }, now);
});
