// A session's state (lib/session.mjs) and its clean-up (lib/entry.mjs), on real files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prune } from "../../../plugin/hooks/lib/entry.mjs";
import { claim, facts, hasFacts, readDoc, saveDoc, saveFact } from "../../../plugin/hooks/lib/session.mjs";
import { nodeIo, stateRoot } from "./node-io.mjs";
import { events, runGuard } from "./run.mjs";

const fresh = () => mkdtempSync(join(tmpdir(), "empstack-state-"));
const on = (root) => nodeIo({ EMPSTACK_STATE_DIR: root });
const S1 = { session_id: "s1" };
const DAY_MS = 24 * 60 * 60 * 1000;

test("state root: EMPSTACK_STATE_DIR, then CLAUDE_PLUGIN_DATA, then the temp dir", () => {
  assert.equal(stateRoot({ EMPSTACK_STATE_DIR: "/a", CLAUDE_PLUGIN_DATA: "/b" }), "/a");
  assert.equal(stateRoot({ CLAUDE_PLUGIN_DATA: "/b" }), "/b");
  assert.equal(stateRoot({}).replace(/\\/g, "/"), join(tmpdir(), "empstack").replace(/\\/g, "/"));
});

test("a session id cannot leave the sessions folder", async () => {
  const root = fresh();
  await saveDoc({ session_id: "../../etc" }, on(root), "cycle", {});
  assert.deepEqual([readdirSync(root), readdirSync(join(root, "sessions"))], [["sessions"], ["______etc"]]);
});

test("facts: each id keeps its own value and kinds, keys and sessions stay apart", async () => {
  const io = on(fresh());
  await saveFact(S1, io, "fail", "main", "toolu_1", { sig: "a" });
  await saveFact(S1, io, "fail", "main", "toolu_2", { sig: "b" });
  await saveFact(S1, io, "fail", "agent1", "toolu_3", { sig: "c" });
  await saveFact(S1, io, "ok", "main", "toolu_4", { at: 1 });
  assert.deepEqual(await facts(S1, io, "fail", "main"), [{ sig: "a" }, { sig: "b" }]);
  assert.deepEqual(await facts(S1, io, "fail", "agent1"), [{ sig: "c" }]);
  assert.deepEqual(await facts(S1, io, "ok", "main"), [{ at: 1 }]);
  assert.deepEqual(await facts(S1, io, "ok", "nobody"), []);
  assert.deepEqual(await facts({ session_id: "s2" }, io, "fail", "main"), []);
  assert.deepEqual([await hasFacts(S1, io, "fail"), await hasFacts(S1, io, "read")], [true, false]);
});

test("a document round-trips, a missing one is undefined, and a claim holds once per session", async () => {
  const io = on(fresh());
  assert.equal(await readDoc(S1, io, "cycle"), undefined);
  await saveDoc(S1, io, "cycle", { n: 1 });
  await saveDoc(S1, io, "cycle", { n: 2 });
  assert.deepEqual(await readDoc(S1, io, "cycle"), { n: 2 });
  assert.deepEqual([await claim(S1, io, "note", "a"), await claim(S1, io, "note", "a"), await claim({ session_id: "s2" }, io, "note", "a")], [true, false, true]);
});

test("session start removes session folders untouched for 30 days, but not its own, nor one whose file was written over since", async () => {
  const root = fresh();
  const [old, recent] = [31, 29].map((days) => new Date(Date.now() - days * DAY_MS));
  const session = async (session_id, mtime, written = mtime) => {
    const dir = join(root, "sessions", session_id);
    await saveDoc({ session_id }, on(root), "cycle", {});
    await saveFact({ session_id }, on(root), "read", "k", "t1", {});
    for (const name of readdirSync(dir)) utimesSync(join(dir, name), ...Array(2).fill(name === "cycle.json" ? written : mtime));
    utimesSync(dir, mtime, mtime);
    return dir;
  };
  const dirs = [await session("gone", old), await session("kept", recent), await session("written-over", old, recent), await session(events.SessionStart.session_id, old)];
  assert.equal(runGuard(events.SessionStart, { EMPSTACK_STATE_DIR: root }).code, 0);
  assert.deepEqual(dirs.map((dir) => existsSync(dir)), [false, true, true, true]);
});

test("digests untouched for 30 days go, and so does a project left with none", async () => {
  const root = fresh();
  const io = on(root);
  const now = Date.now();
  const digest = (project, name, daysOld) => {
    const dir = join(root, "digests", project);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, name);
    writeFileSync(file, "## auto compaction\n\nsummary\n\n");
    const t = (now - daysOld * DAY_MS) / 1000;
    utimesSync(file, t, t);
  };
  digest("old", "a.md", 40);
  digest("mixed", "stale.md", 31);
  digest("mixed", "fresh.md", 2);
  await prune("s1", io, now);
  assert.deepEqual(readdirSync(join(root, "digests")), ["mixed"]);
  assert.deepEqual(readdirSync(join(root, "digests", "mixed")), ["fresh.md"]);
  // Within a day of that run, it does not look again.
  digest("later", "b.md", 40);
  await prune("s1", io, now + DAY_MS / 24);
  assert.ok(existsSync(join(root, "digests", "later", "b.md")));
  await prune("s1", io, now + (25 * DAY_MS) / 24);
  assert.ok(!existsSync(join(root, "digests", "later")));
});

const aged = (root, project, name, days, now) => {
  const dir = join(root, "digests", project);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, "## auto compaction\n\nsummary\n\n");
  const t = (now - days * DAY_MS) / 1000;
  utimesSync(file, t, t);
  return file;
};

test("the digest of the session that starts stays, however old, as does its project's folder", async () => {
  const root = fresh();
  const now = Date.now();
  const [mine, other] = [aged(root, "p", "s1.md", 45, now), aged(root, "p", "s2.md", 45, now)];
  await prune("s1", on(root), now);
  assert.deepEqual([existsSync(mine), existsSync(other)], [true, false]);
});

test("the days Claude Code keeps transcripts keep the digests as long, and under 30 days change nothing", async () => {
  const [now, io] = [Date.now(), (root, days) => ({ ...on(root), keptDays: async () => days })];
  for (const [days, expected] of [[90, [true, false]], [7, [false, false]], [undefined, [false, false]]]) {
    const root = fresh();
    const files = [aged(root, "p", "kept.md", 45, now), aged(root, "p", "gone.md", 100, now)];
    await prune("s0", io(root, days), now);
    assert.deepEqual(files.map((file) => existsSync(file)), expected, `kept for ${days} days`);
  }
});

test("a clean-up marker dated in the future, from a clock that went back, does not stop the clean-up", async () => {
  const root = fresh();
  const now = Date.now();
  const old = aged(root, "p", "a.md", 40, now);
  writeFileSync(join(root, "pruned"), "");
  utimesSync(join(root, "pruned"), (now + 10 * DAY_MS) / 1000, (now + 10 * DAY_MS) / 1000);
  await prune("s0", on(root), now);
  assert.equal(existsSync(old), false);
});

test("whether a session has a kind of fact is waited for once, and one saved later still shows, by this process or another", async () => {
  let isThere = false;
  let go = () => {};
  let until;
  const io = { stateRoot: async () => "/s", exists: async () => (await until, isThere), write: async () => undefined };
  const input = { session_id: "has-facts" };
  assert.equal(await hasFacts(input, io, "fail"), false);
  until = new Promise((done) => (go = done));
  assert.equal(await hasFacts(input, io, "fail"), false, "answers while the disk is asked again");
  isThere = true;
  go();
  await new Promise(setImmediate);
  until = new Promise(() => {});
  assert.equal(await hasFacts(input, io, "fail"), true, "another process saved one");
  await saveFact(input, io, "read", "k", "1", {});
  assert.equal(await hasFacts(input, io, "read"), true, "this one did");
});
