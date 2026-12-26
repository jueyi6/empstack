import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRICES, costOf, refresh } from "../../../plugin/hooks/lib/usage-totals.mjs";

const NOW = new Date(2026, 11, 21, 12).getTime();
const DAY = 864e5;
const M = 1e6;

function world(t) {
  const dir = mkdtempSync(join(tmpdir(), "usage-totals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (path) => join(dir, "projects", path);
  return {
    put(path, ...lines) {
      mkdirSync(dirname(file(path)), { recursive: true });
      appendFileSync(file(path), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    },
    raw: (path, text) => appendFileSync(file(path), text),
    drop: (path) => rmSync(file(path)),
    ledger: join(dir, "state", "usage-totals-4.json"),
    // Where versions 2 and 3 kept theirs.
    older: join(dir, "state", "usage-totals.json"),
    kept: join(dir, "state", "usage-kept"),
    keep(name, ...steps) {
      const kept = join(dir, "state", "usage-kept");
      mkdirSync(kept, { recursive: true });
      appendFileSync(join(kept, `${name}.jsonl`), steps.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    },
    read: (now = NOW, exists = (path) => path === "/work/app/.git") => refresh({ projects: join(dir, "projects"), state: join(dir, "state"), temp: "/tmp", home: "/home/me", now, exists }),
  };
}

let ids = 0;
const call = ({ id = `msg_${String(++ids).padStart(20, "0")}`, model = "claude-opus-5-5", at = NOW - 3600e3, cwd = "/work/app", entrypoint = "claude-desktop", input = 0, write = 0, hour = 0, read = 0, out = 0, ...more } = {}) => ({
  type: "assistant",
  timestamp: new Date(at).toISOString(),
  cwd,
  entrypoint,
  message: { id, model, usage: { input_tokens: input, cache_creation_input_tokens: write + hour, cache_creation: { ephemeral_5m_input_tokens: write, ephemeral_1h_input_tokens: hour }, cache_read_input_tokens: read, output_tokens: out } },
  ...more,
});

test("a call is priced by its model's list price, each cache kind at its own", () => {
  const usage = { input_tokens: M, cache_creation_input_tokens: 2 * M, cache_creation: { ephemeral_5m_input_tokens: M, ephemeral_1h_input_tokens: M }, cache_read_input_tokens: M, output_tokens: M };
  assert.equal(costOf("claude-opus-5-5", usage), 4 + 5 + 8 + 0.2 + 20);
  assert.equal(costOf("claude-opus-5-6", usage), costOf("claude-opus-5-5", usage));
  assert.equal(costOf("claude-sonnet-5-6", usage), 2 + 2.5 + 4 + 0.1 + 10);
  assert.equal(costOf("claude-fable-5-2", { ...usage, speed: "fast" }), 2 * (8 + 10 + 16 + 0.2 + 40));
  assert.equal(costOf("claude-haiku-4-5-20251001", { input_tokens: M }), 1);
  // Haiku 5.5 costs five times as much once the prompt passes 100,000 tokens.
  assert.equal(costOf("claude-haiku-5-5", { input_tokens: 100_000 }), 0.01);
  assert.equal(costOf("claude-haiku-5-5", { input_tokens: 200_000 }).toFixed(4), "0.1000");
  assert.equal(costOf("gemini-helium", usage), undefined);
});

test("a Claude version the price list does not name has no price, and another spelling of one it names has that price", () => {
  const usage = { input_tokens: M };
  for (const model of ["claude-opus-5-7", "claude-sonnet-5-7", "claude-sonnet-4-9", "claude-opus-4-9", "claude-fable-5-3", "claude-haiku-5-6", "claude-opus-6"]) assert.equal(costOf(model, usage), undefined, model);
  assert.deepEqual(["claude-opus-5-6-20261101", "claude-opus-5-6[1m]", "claude-opus-5", "claude-opus-4-20250514", "claude-sonnet-4-6"].map((model) => costOf(model, usage).toFixed(2)), ["4.00", "4.00", "5.00", "15.00", "3.00"]);
});

test("totals split by who ran, model and project, with the share of the prompt read from the cache", async (t) => {
  const w = world(t);
  w.put("-work-app/s1.jsonl", { type: "user" }, call({ hour: 100_000, cwd: "/work/app/deep/folder" }), call({ read: 300_000 }));
  w.put("-work-app/s1/subagents/agent-a.jsonl", call({ model: "claude-sonnet-5-5", cwd: "/work/app/.claude/worktrees/x", input: 50_000, read: 50_000 }));
  w.put("-tmp-probe/s2.jsonl", call({ entrypoint: "sdk-cli", cwd: "/tmp/probe", model: "claude-haiku-5-5", input: 100_000 }));
  w.put("-work-other/s3.jsonl", call({ model: "gemini-helium", cwd: "/work/other", input: 7 }), call({ model: "<synthetic>", cwd: "/work/other" }));
  const { periods, days } = await w.read();
  const month = periods["30"];
  const round = (rows) => rows.map(({ key, calls, hit }) => [key, calls, Math.round(100 * hit)]);
  assert.deepEqual(round(month.who), [["sessions", 3, 75], ["subagents", 1, 50], ["runs", 1, 0]]);
  assert.deepEqual(round(month.models), [["claude-opus-5-5", 2, 75], ["claude-sonnet-5-5", 1, 50], ["claude-haiku-5-5", 1, 0]]);
  assert.deepEqual(round(month.projects), [["/work/app", 3, 70], ["temp", 1, 0], ["/work/other", 1, 0]]);
  assert.deepEqual(month.unpriced, [{ key: "gemini-helium", calls: 1, tokens: 7 }]);
  assert.equal(month.calls, 5);
  assert.equal(month.cost.toFixed(3), (0.8 + 0.06 + 0.1 + 0.005 + 0.01).toFixed(3));
  // What the 350k tokens read from the cache would have cost as plain input, less what they did cost.
  assert.equal(month.saved.toFixed(4), (300_000 * 3.8e-6 + 50_000 * 1.9e-6).toFixed(4));
  assert.deepEqual(days.map(([day, cost]) => [day, cost.toFixed(3)]), [["2026-12-21", "0.975"]]);
});

test("a cache rebuilt mid-session counts as broken, a session's first write does not", async (t) => {
  const w = world(t);
  w.put("-work-app/s1.jsonl", call({ hour: 200_000 }), call({ read: 200_000, hour: 1000 }), call({ hour: 201_000, read: 10_000 }));
  const { broken } = (await w.read()).periods["30"];
  assert.deepEqual([broken.count, broken.cost.toFixed(3)], [1, (201_000 * 8e-6).toFixed(3)]);
});

test("a second read takes only what was added, and no message twice", async (t) => {
  const w = world(t);
  const first = call({ id: "msg_first000000000000", input: 1000, out: 5 });
  w.put("-work-app/s1.jsonl", first);
  w.raw("-work-app/s1.jsonl", JSON.stringify(call({ id: "msg_half0000000000000", input: 10 })).slice(0, 40));
  assert.equal((await w.read()).periods["30"].calls, 1);
  // The rest of the cut line, the same message again with its final output, and a fork that copied it.
  const whole = JSON.stringify(call({ id: "msg_half0000000000000", input: 10 }));
  w.raw("-work-app/s1.jsonl", `${whole.slice(40)}\n`);
  w.put("-work-app/s1.jsonl", { ...first, message: { ...first.message, usage: { ...first.message.usage, output_tokens: 1_000_005 } } });
  w.put("-work-app/fork.jsonl", first);
  const { calls, cost } = (await w.read()).periods["30"];
  assert.equal(calls, 2);
  assert.equal(cost.toFixed(4), (1010 * 4e-6 + 1_000_005 * 20e-6).toFixed(4));
});

test("periods end at their day, and totals outlive the transcripts they came from", async (t) => {
  const w = world(t);
  w.put("-work-app/new.jsonl", call({ input: M }));
  w.put("-work-app/week.jsonl", call({ input: M, at: NOW - 7 * DAY }));
  w.put("-work-app/old.jsonl", call({ input: M, at: NOW - 60 * DAY, id: "msg_old00000000000000" }));
  const calls = ({ periods }) => ["7", "30", "all"].map((key) => periods[key].calls);
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
  w.drop("-work-app/old.jsonl");
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
  // A fork made later copies the old message, whose id the ledger no longer keeps.
  w.put("-work-app/fork.jsonl", call({ input: M, at: NOW - 60 * DAY, id: "msg_old00000000000000" }));
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
});

test("a broken line, a transcript rewritten shorter and a line past 4 MB cost no other call its count", async (t) => {
  const w = world(t);
  const calls = async () => (await w.read()).periods["30"].calls;
  w.put("-work-app/s1.jsonl", call({ input: 1 }));
  w.raw("-work-app/s1.jsonl", '{"usage": cut\n');
  w.put("-work-app/s1.jsonl", call({ input: 2 }), call({ input: 3 }));
  assert.equal(await calls(), 3);
  w.drop("-work-app/s1.jsonl");
  w.put("-work-app/s1.jsonl", call({ input: 4 }));
  assert.equal(await calls(), 4);
  w.put("-work-app/s2.jsonl", call({ input: 5 }), { ...call({ input: 6 }), pad: "x".repeat(5 * 1024 * 1024) }, call({ input: 7 }));
  assert.equal(await calls(), 7);
});

test("a ledger that cannot be read is built again", async (t) => {
  const w = world(t);
  w.put("-work-app/s1.jsonl", call());
  await w.read();
  writeFileSync(w.ledger, "{ cut");
  assert.equal((await w.read()).periods["30"].calls, 1);
  assert.equal(JSON.parse(readFileSync(w.ledger, "utf8")).version, 4);
});

test("no projects folder reads as no usage", async (t) => {
  assert.equal((await world(t).read()).periods.all.calls, 0);
});

test("a Windows folder outside any repository keeps its own name, whatever folder the script runs in", async (t) => {
  const w = world(t);
  w.put("C--game/s1.jsonl", call({ cwd: "c:\\Users\\me\\game" }));
  const { periods } = await w.read(NOW, (path) => path === "./.git");
  assert.deepEqual(periods.all.projects.map(({ key }) => key), ["C:/Users/me/game"]);
});

test("a folder outside a repository counts under the folder above it that was used too, but never under home or Documents", async (t) => {
  const w = world(t);
  for (const cwd of ["/home/me", "/home/me/Documents", "/home/me/Documents/game", "/home/me/Documents/game/play", "/home/me/Documents/game/play/round1", "/home/me/Documents/game/tool"]) w.put(`p${cwd.replaceAll("/", "-")}/s.jsonl`, call({ cwd, input: 1000 }));
  const { periods } = await w.read(NOW, (path) => path === "/home/me/Documents/game/tool/.git");
  const calls = Object.fromEntries(periods.all.projects.map(({ key, calls }) => [key, calls]));
  assert.deepEqual(calls, { "/home/me": 1, "/home/me/Documents": 1, "/home/me/Documents/game": 3, "/home/me/Documents/game/tool": 1 });
});

const line = (entry) => entry.message.usage;
const step = ({ message: { model, usage }, timestamp }, more = {}) => ({ timestamp, cwd: "/work/app", entrypoint: "claude-desktop", isSidechain: false, model, usage, ...more });

test("a kept copy counts what its deleted transcript held, its subagents too, and not what a count already took", async (t) => {
  const w = world(t);
  const [first, second, sub] = [call({ input: 10, read: 1 }), call({ input: 10, read: 2 }), call({ input: 10, read: 3 })];
  w.put("-work-app/s1.jsonl", first);
  w.keep("s1.1", step(first));
  assert.equal((await w.read()).periods.all.calls, 1);
  w.keep("s1.1", step(second), step(sub, { isSidechain: true }));
  w.drop("-work-app/s1.jsonl");
  const { who, calls } = (await w.read()).periods.all;
  assert.deepEqual([calls, who.map(({ key, calls }) => [key, calls])], [3, [["sessions", 2], ["subagents", 1]]]);
  assert.equal((await w.read()).periods.all.calls, 3);
});

test("a transcript line written after its copy was counted does not count again", async (t) => {
  const w = world(t);
  const [main, sub] = [call({ input: 10, read: 1, out: 9 }), call({ input: 10, read: 2 })];
  w.keep("s1.1", step(main), step(sub, { isSidechain: true, agent: "a" }));
  assert.equal((await w.read()).periods.all.calls, 2);
  w.put("-work-app/s1.jsonl", { ...main, message: { ...main.message, usage: { ...line(main), output_tokens: 1 } } });
  w.put("-work-app/s1/subagents/agent-a.jsonl", sub);
  assert.equal((await w.read()).periods.all.calls, 2);
  // The same numbers in another session are another call.
  w.put("-work-app/s2.jsonl", { ...main, message: { ...main.message, id: "msg_other000000000000" } });
  assert.equal((await w.read()).periods.all.calls, 3);
});

test("subagents sent the same instruction each count, also where one has only its transcript and another only its copy", async (t) => {
  const w = world(t);
  const [a, b] = [call({ input: 10, write: 1000, out: 5 }), call({ input: 10, write: 1000, out: 5 })];
  const calls = async () => (await w.read()).periods.all.calls;
  w.keep("s1.1", step(a, { isSidechain: true, agent: "a" }));
  assert.equal(await calls(), 1);
  w.put("-work-app/s1/subagents/agent-b.jsonl", b);
  assert.equal(await calls(), 2);
  w.put("-work-app/s1/subagents/agent-a.jsonl", a);
  w.keep("s1.1", step(b, { isSidechain: true, agent: "b" }));
  assert.equal(await calls(), 2);
  // A compaction's loop, whose transcript goes by another id.
  const compact = call({ input: 77 });
  w.put("-work-app/s1/subagents/agent-acompact-1f.jsonl", compact);
  w.keep("s1.1", step(compact, { isSidechain: true, agent: "c" }));
  assert.equal(await calls(), 3);
});

test("a call counted from its transcript while its turn goes on does not count again from the copy the turn's end writes", async (t) => {
  const w = world(t);
  const [first, sub] = [call({ input: 10 }), call({ input: 10 })];
  w.put("-work-app/s1.jsonl", first);
  w.put("-work-app/s1/subagents/agent-a.jsonl", sub);
  assert.equal((await w.read()).periods.all.calls, 2);
  w.keep("s1.1", step(first), step(sub, { isSidechain: true, agent: "a" }));
  assert.equal((await w.read()).periods.all.calls, 2);
  // The marks that told so go with the time a copy is kept.
  await w.read(Date.now() + 3 * DAY);
  await w.read(Date.now() + 3 * DAY);
  assert.deepEqual(JSON.parse(readFileSync(w.ledger, "utf8")).kept, {});
});

test("a copy goes once it is old, and what it held stays counted", async (t) => {
  const w = world(t);
  w.keep("s1.1", step(call({ input: 10 })));
  await w.read();
  assert.equal(readdirSync(w.kept).length, 1);
  assert.deepEqual([(await w.read(Date.now() + 3 * DAY)).periods.all.calls, readdirSync(w.kept).length], [1, 0]);
});

test("an old copy another session's count deleted meanwhile leaves this one its totals", async (t) => {
  const w = world(t);
  w.keep("s1.1", step(call({ input: 10 })));
  await w.read();
  w.put("-work-app/s2.jsonl", call({ input: 20, cwd: "/work/other" }));
  // Asked in the middle of the count, after the copies were listed.
  const deletes = (path) => {
    rmSync(join(w.kept, "s1.1.jsonl"), { force: true });
    return path === "/work/app/.git";
  };
  assert.equal((await w.read(Date.now() + 3 * DAY, deletes)).periods.all.calls, 2);
});

test("the program prints the totals of the folders it is given, as JSON", (t) => {
  const { put, ledger } = world(t);
  put("a/s.jsonl", call({ at: Date.now(), out: M }));
  const [state, projects] = [dirname(ledger), join(dirname(ledger), "..", "projects")];
  const { stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/usage-totals.mjs", import.meta.url)), state, projects], { encoding: "utf8" });
  assert.equal(stderr, "");
  assert.deepEqual([JSON.parse(stdout).periods.all.calls, JSON.parse(stdout).periods.all.cost], [1, 20]);
});

test("a price that changes reaches the days already counted, their transcripts gone too", async (t) => {
  const w = world(t);
  const haiku = "claude-haiku-5-5";
  w.put("-work-app/s1.jsonl", call({ input: M, at: NOW - 5 * DAY }), call({ hour: 200_000, read: 10_000, at: NOW - 5 * DAY }), call({ model: haiku, input: 200_000 }), call({ model: haiku, input: 50_000 }));
  const fast = call({ input: M });
  fast.message.usage.speed = "fast";
  w.put("-work-app/s2.jsonl", fast);
  const month = async () => (await w.read()).periods["30"];
  assert.equal((await month()).cost.toFixed(4), (4 + 1.6 + 0.002 + 0.1 + 0.005 + 8).toFixed(4));
  w.drop("-work-app/s1.jsonl");
  const was = ["claude-opus-5-5", haiku].map((model) => [model, PRICES.get(model)]);
  t.after(() => was.forEach(([model, price]) => PRICES.set(model, price)));
  PRICES.set("claude-opus-5-5", [8, 40, 0.05]);
  const { cost, broken } = await month();
  assert.equal(cost.toFixed(4), (8 + 3.2 + 0.004 + 0.1 + 0.005 + 16).toFixed(4));
  assert.deepEqual([broken.count, broken.cost.toFixed(2)], [1, "3.20"]);
  PRICES.delete(haiku);
  assert.deepEqual((await month()).unpriced, [{ key: haiku, calls: 2, tokens: 250_000 }]);
});

// What version 2 kept: per day and `project, model, who`, the calls, input, write, read, out, dollars, saved, broken and broken dollars.
test("a version 2 ledger is counted again from the transcripts still here, and keeps what it held of those gone", async (t) => {
  const w = world(t);
  const [here, gone] = ["2026-12-20", "2026-11-01"];
  const at = (day) => new Date(`${day}T12:00:00`).getTime();
  const first = call({ model: "claude-opus-5-6", input: M, at: at(here) });
  const left = call({ model: "claude-opus-5-6", input: M, at: at(gone), cwd: "/work/moved" });
  w.put("-work-app/s1.jsonl", first);
  w.put("-work-app/s2.jsonl", left);
  const end = (path) => readFileSync(join(dirname(dirname(w.older)), "projects", path)).length;
  const files = Object.fromEntries(["-work-app/s1.jsonl", "-work-app/s2.jsonl"].map((path) => [`${dirname(dirname(w.older)).replaceAll("\\", "/").replace(/^[a-z]:/, (drive) => drive.toUpperCase())}/projects/${path}`, { end: end(path), isStarted: true, project: "/work/app" }]));
  mkdirSync(dirname(w.older), { recursive: true });
  const old = {
    version: 2, floor: "2026-10-01", files, kept: { s1: { [`${M}.0.0`]: 1 } }, ids: { [first.message.id]: [0, here], [left.message.id]: [0, gone] },
    rows: {
      [here]: { "/work/app\nclaude-opus-5-6\nsessions": [1, M, 0, 0, 0, 5, 0, 0, 0] },
      [gone]: { "/work/app\nclaude-opus-5-6\nsessions": [3, 3 * M + 5, 0, 0, 0, 15, 0, 0, 0], "/work/app\ngemini-helium\nsessions": [1, 7, 0, 0, 0, 0, 0, 0, 0] },
    },
  };
  writeFileSync(w.older, JSON.stringify(old));
  // The copy of a call the old count took from its transcript.
  w.keep("s1.1", step(first));
  // Written since the old count, on the day that lost transcripts.
  w.put("-work-app/s2.jsonl", call({ model: "claude-opus-5-6", input: M, at: at(gone), cwd: "/work/moved" }));
  for (const _ of ["the change", "a run after it"]) {
    const { days, periods } = await w.read();
    assert.deepEqual(days, [[gone, 15 + 4], [here, 4]]);
    assert.deepEqual([periods.all.calls, periods.all.unpriced], [6, [{ key: "gemini-helium", calls: 1, tokens: 7 }]]);
  }
});

// `turn` was counted while it went on, and its copy again once it ended, as version 2 did for a session's first turn.
const twice = (w, version, day, calls, turn, more = {}) => {
  const [tier, count] = [version === 2 ? "" : "\nin dollars", calls.length + turn.length];
  const [input, out] = ["input_tokens", "output_tokens"].map((kind) => [...calls, ...turn].reduce((n, { message }) => n + message.usage[kind], 0));
  mkdirSync(dirname(w.older), { recursive: true });
  const ids = Object.fromEntries(calls.map(({ message }) => [message.id, [message.usage.output_tokens, day]]));
  writeFileSync(w.older, JSON.stringify({ version, floor: "2026-10-01", files: {}, kept: {}, ids, rows: { [day]: { [`/work/app\nclaude-opus-5-6\nsessions${tier}`]: [count, input, 0, 0, out, (input / M) * 5, 0, 0, 0] } }, ...more }));
};
const DAY_20 = "2026-12-20";
const opus = (input, more) => call({ model: "claude-opus-5-6", input, at: new Date(`${DAY_20}T12:00:00`).getTime() + input, ...more });
const allOf = async (w) => {
  const { calls, cost } = (await w.read()).periods.all;
  return [calls, cost.toFixed(4)];
};

for (const version of [2, 3])
  test(`a version ${version} ledger that counted a session's first turn twice gives way to the transcripts, at today's prices`, async (t) => {
    const w = world(t);
    const [one, two] = [[1, 2, 3], [40, 50, 60]].map((sizes) => sizes.map((n) => opus(M + n)));
    w.put("-work-app/s1.jsonl", ...one);
    w.put("-work-app/s2.jsonl", ...two);
    const right = [6, (((6 * M + 156) / M) * 4).toFixed(4)];
    // One session's turn, then those of two sessions at once.
    for (const turn of [one.slice(0, 2), [...one.slice(0, 2), two[0]]]) {
      twice(w, version, DAY_20, [...one, ...two], turn);
      rmSync(w.ledger, { force: true });
      assert.deepEqual([await allOf(w), await allOf(w)], [right, right]);
    }
    // Counted during its turn and then deleted: the update's own count reads its copy.
    twice(w, version, DAY_20, [...one, ...two], []);
    rmSync(w.ledger);
    w.drop("-work-app/s1.jsonl");
    w.keep("s1.1", ...one.map((entry) => step(entry)));
    assert.deepEqual(await allOf(w), right);
  });

test("a call known only from the copy of a deleted session stays counted, however small beside the day's others", async (t) => {
  for (const version of [2, 3]) {
    const w = world(t);
    const here = [1, 2, 3].map((n) => opus(M + n));
    w.put("-work-app/s1.jsonl", ...here);
    twice(w, version, DAY_20, here, [opus(77)]);
    assert.equal((await allOf(w))[0], 4);
  }
});

test("runs of the same prompt, one of them deleted, all stay counted: their prompts are the same size, not their replies", async (t) => {
  for (const version of [2, 3]) {
    const w = world(t);
    const runs = [11, 12, 13].map((out) => opus(M, { out }));
    runs.slice(1).forEach((run, i) => w.put(`-work-app/r${i}.jsonl`, run));
    twice(w, version, DAY_20, runs, []);
    assert.equal((await allOf(w))[0], 3);
  }
  // Their replies too: the ledger still names the message that is gone.
  const w = world(t);
  const same = [1, 2, 3].map(() => opus(M, { out: 4 }));
  w.put("-work-app/r.jsonl", ...same.slice(1));
  twice(w, 3, DAY_20, same, []);
  assert.equal((await allOf(w))[0], 3);
});

test("a call made while an older ledger is taken over is counted by the next count", async (t) => {
  const w = world(t);
  const kept = opus(M + 1);
  const others = Array.from({ length: 20 }, (_, i) => opus(i, { model: "claude-sonnet-5-6" }));
  w.put("-work-app/a.jsonl", kept);
  others.forEach((other, i) => w.put(`-work-app/m${i + 10}.jsonl`, other));
  w.put("-work-app/z.jsonl", opus(20, { model: "claude-sonnet-5-6", cwd: "/work/last" }));
  twice(w, 3, DAY_20, [kept], [opus(77)]);
  let isAdded = false;
  // Asked for the last transcript's folder, once the first one was read.
  await w.read(NOW, (path) => {
    if (path === "/work/last/.git" && !isAdded) w.put("-work-app/a.jsonl", opus(M + 2));
    isAdded ||= path === "/work/last/.git";
    return path === "/work/app/.git";
  });
  assert.ok(isAdded);
  assert.equal((await allOf(w))[0], 2 + 21 + 1);
});

test("a session still on an older empstack writes its own ledger, and the totals stay", async (t) => {
  const w = world(t);
  w.put("-work-app/s1.jsonl", opus(M));
  twice(w, 3, "2026-11-01", [opus(M), opus(M)], []);
  assert.equal((await allOf(w))[0], 3);
  // It knows no version but its own, so it starts over from what is on disk.
  writeFileSync(w.older, JSON.stringify({ version: 2, floor: "", files: {}, ids: {}, kept: {}, rows: {} }));
  assert.equal((await allOf(w))[0], 3);
});

test("calls of one session with the same token counts all count, once each from its transcripts and its copy", async (t) => {
  const w = world(t);
  const agents = ["a", "b", "c"].map((name) => [name, call({ input: 10, write: 1000, model: name === "c" ? "claude-sonnet-5-6" : "claude-opus-5-6" })]);
  for (const [name, sub] of agents) w.put(`-work-app/s1/subagents/agent-${name}.jsonl`, sub);
  w.keep("s1.1", ...agents.map(([, sub]) => step(sub, { isSidechain: true })));
  const models = async () => (await w.read()).periods.all.models.map(({ key, calls }) => [key, calls]).sort();
  assert.deepEqual(await models(), [["claude-opus-5-6", 2], ["claude-sonnet-5-6", 1]]);
  // Another one whose transcript is gone before a count, beside the ones counted.
  w.keep("s1.1", step(agents[0][1], { isSidechain: true }));
  assert.deepEqual(await models(), [["claude-opus-5-6", 3], ["claude-sonnet-5-6", 1]]);
  assert.deepEqual(await models(), [["claude-opus-5-6", 3], ["claude-sonnet-5-6", 1]]);
});
