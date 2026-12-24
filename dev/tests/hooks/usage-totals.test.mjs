import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { costOf, refresh } from "../../../plugin/hooks/lib/usage-totals.mjs";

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
    ledger: join(dir, "state", "usage-totals.json"),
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
  w.put("-work-app/week.jsonl", call({ input: M, at: NOW - 10 * DAY }));
  w.put("-work-app/old.jsonl", call({ input: M, at: NOW - 60 * DAY, id: "msg_old00000000000000" }));
  const calls = ({ periods }) => ["7", "30", "all"].map((key) => periods[key].calls);
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
  w.drop("-work-app/old.jsonl");
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
  // A fork made later copies the old message, whose id the ledger no longer keeps.
  w.put("-work-app/fork.jsonl", call({ input: M, at: NOW - 60 * DAY, id: "msg_old00000000000000" }));
  assert.deepEqual(calls(await w.read()), [1, 2, 3]);
});

test("a ledger that cannot be read is built again", async (t) => {
  const w = world(t);
  w.put("-work-app/s1.jsonl", call());
  await w.read();
  writeFileSync(w.ledger, "{ cut");
  assert.equal((await w.read()).periods["30"].calls, 1);
  assert.equal(JSON.parse(readFileSync(w.ledger, "utf8")).version, 2);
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
  w.keep("s1.1", step(main), step(sub, { isSidechain: true }));
  assert.equal((await w.read()).periods.all.calls, 2);
  w.put("-work-app/s1.jsonl", { ...main, message: { ...main.message, usage: { ...line(main), output_tokens: 1 } } });
  w.put("-work-app/s1/subagents/agent-a.jsonl", sub);
  assert.equal((await w.read()).periods.all.calls, 2);
  // The same numbers in another session are another call.
  w.put("-work-app/s2.jsonl", { ...main, message: { ...main.message, id: "msg_other000000000000" } });
  assert.equal((await w.read()).periods.all.calls, 3);
});

test("a copy goes once it is old, and what it held stays counted", async (t) => {
  const w = world(t);
  w.keep("s1.1", step(call({ input: 10 })));
  await w.read();
  assert.equal(readdirSync(w.kept).length, 1);
  assert.deepEqual([(await w.read(Date.now() + 3 * DAY)).periods.all.calls, readdirSync(w.kept).length], [1, 0]);
});

test("the program prints the totals of the folders it is given, as JSON", (t) => {
  const { put, ledger } = world(t);
  put("a/s.jsonl", call({ at: Date.now(), out: M }));
  const [state, projects] = [dirname(ledger), join(dirname(ledger), "..", "projects")];
  const { stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("../../../plugin/hooks/usage-totals.mjs", import.meta.url)), state, projects], { encoding: "utf8" });
  assert.equal(stderr, "");
  assert.deepEqual([JSON.parse(stdout).periods.all.calls, JSON.parse(stdout).periods.all.cost], [1, 20]);
});
