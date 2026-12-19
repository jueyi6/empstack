import { test } from "node:test";
import assert from "node:assert/strict";
import { compare, eventDeltas, eventRows, ownTimes, parseDebug, parseTranscript, sample, toolGaps } from "./engine-bench.mjs";

const at = (time) => `2026-12-13T04:45:${time}Z`;
const settled = (time, plugin, event, ms) => `${at(time)} [DEBUG] hooks module ${plugin} ${event} settled in ${ms}ms (worker hop, next() included)`;

// Lines as Claude Code 2.1.346 writes them, one Read call with agents-md's tool.call nested in empstack's.
const DEBUG = [
  `${at("02.912")} [DEBUG] MDM settings load completed in 0ms`,
  `${at("03.390")} [DEBUG] engine.create: no plugin-provided interfaces; $ built for empstack,cc-plugin-agents-md`,
  settled("03.938", "empstack@inline", "classic.SessionStart", "215.7"),
  `${at("04.387")} [DEBUG] attribution header x-anthropic-billing-header: cc_version=2.1.346.6d6; cc_entrypoint=sdk-cli;`,
  `${at("04.394")} [DEBUG] [API REQUEST] /v1/messages x-client-request-id=1 source=sdk`,
  `continued text of a multi-line entry`,
  settled("04.324", "cc-plugin-agents-md@builtin", "prompt.submit", "97.3"),
  settled("04.366", "empstack@inline", "prompt.submit", "149.9"),
  `${at("07.090")} [INFO] [Stall] tool_dispatch_start tool=Read toolUseId=toolu_A permissionDecisionMs=74`,
  `${at("07.133")} [INFO] [Stall] tool_dispatch_end tool=Read toolUseId=toolu_A outcome=ok durationMs=44`,
  settled("07.178", "empstack@inline", "classic.PostToolUse", "43.7"),
  settled("07.180", "cc-plugin-agents-md@builtin", "tool.call", "168.3"),
  settled("07.181", "empstack@inline", "tool.call", "273.2"),
  `${at("07.251")} [DEBUG] [API REQUEST] /v1/messages/threads/{id}/messages x-client-request-id=2 source=sdk`,
  `${at("10.093")} [DEBUG] [engine] turn 1 end (turns=4 stop=end_turn)`,
  settled("10.471", "empstack@inline", "classic.SessionEnd", "247.7"),
].join("\n");

const entry = (time, type, content) => JSON.stringify({ type, timestamp: at(time), message: { content } });
const TRANSCRIPT = [
  JSON.stringify({ type: "session-owner" }),
  entry("04.215", "user", "Make exactly these three tool calls"),
  entry("06.686", "assistant", [{ type: "thinking" }]),
  entry("06.902", "assistant", [{ type: "tool_use", id: "toolu_A", name: "Read" }]),
  entry("07.179", "user", [{ type: "tool_result", tool_use_id: "toolu_A" }]),
  entry("09.998", "assistant", [{ type: "text", text: "done" }]),
  "not json",
].join("\n");

test("the debug log gives each module's settled time, the dispatch of each call and the session's marks", () => {
  const log = parseDebug(DEBUG);
  assert.equal(log.version, "2.1.346");
  assert.equal(log.modules.length, 7);
  assert.deepEqual(log.modules[0], { plugin: "empstack@inline", event: "classic.SessionStart", ms: 215.7, end: Date.parse(at("03.938")) });
  assert.deepEqual(log.dispatch.toolu_A, { tool: "Read", start: Date.parse(at("07.090")), permission: 74, end: Date.parse(at("07.133")), duration: 44 });
  assert.equal(log.first, Date.parse(at("02.912")));
  assert.equal(log.engine, Date.parse(at("03.390")));
  assert.equal(log.firstRequest, Date.parse(at("04.394")), "the first request, not a later one");
  assert.equal(log.turnEnd, Date.parse(at("10.093")));
  assert.equal(log.last, Date.parse(at("10.471")));
});

test("the transcript gives each call's tool_use and tool_result times and the last reply's", () => {
  const t = parseTranscript(TRANSCRIPT);
  assert.deepEqual(t.calls, { toolu_A: { used: Date.parse(at("06.902")), result: Date.parse(at("07.179")) } });
  assert.equal(t.reply, Date.parse(at("09.998")));
});

test("empstack's own time leaves out another module's run nested in it, and tool.call altogether", () => {
  const own = ownTimes(parseDebug(DEBUG).modules);
  assert.deepEqual(
    own.map((e) => [e.event, Math.round(e.ms * 10) / 10]),
    [["classic.SessionStart", 215.7], ["prompt.submit", 52.6], ["classic.PostToolUse", 43.7], ["classic.SessionEnd", 247.7]],
  );
});

test("only the outermost nested run counts, given to the tightest of overlapping runs", () => {
  const m = (plugin, ms, end) => ({ plugin, event: "prompt.submit", ms, end });
  const own = ownTimes([m("x@b", 50, 1080), m("y@b", 20, 1070), m("empstack@e", 100, 1100), m("empstack@e", 70, 1095)]);
  assert.deepEqual(own.map((e) => e.ms), [100, 20]);
});

test("a session's tool call splits into before, permission, tool and after; outside marks span load, start, stop and end", () => {
  const s = sample(DEBUG, TRANSCRIPT);
  assert.equal(s.empstackLines, 5);
  assert.deepEqual(s.tools, [{ name: "Read", before: 188, permission: 74, tool: 44, after: 46 }]);
  assert.deepEqual(s.outside, { load: 478, start: 1004, stop: 95, end: 378 });
});

test("a call with no transcript entry is not timed", () => {
  assert.deepEqual(sample(DEBUG, "").tools, []);
});

test("a tool's second call has rows of its own", () => {
  const call = { tool: "Bash", start: 10, end: 20, permission: 1, duration: 10 };
  const gaps = toolGaps({ dispatch: { a: call, b: call } }, { calls: { a: { used: 5, result: 25 }, b: { used: 5, result: 22 } } });
  assert.deepEqual(gaps.map(({ name, after }) => [name, after]), [["Bash", 5], ["Bash-again", 2]]);
});

test("rows give per-session counts and sums, and with less without medians", () => {
  const one = (pre, post, events) => ({ events, tools: [{ name: "Bash", before: pre, permission: 1, tool: 100, after: post }], outside: { load: 300, start: 600, stop: 10, end: 80 } });
  const describe = (n) => Array.from({ length: n }, () => ({ event: "tool.describe", ms: 10 }));
  const rows = eventRows([one(0, 0, describe(2)), one(0, 0, describe(4))]);
  assert.deepEqual(rows, [{ event: "tool.describe", when: "start", perSession: 2, median: 10, p90: 10, total: 20 }]);
  const { tools, outside } = compare([one(10, 2, []), one(12, 4, [])], [one(40, 30, []), one(50, 50, [])]);
  const bash = Object.fromEntries(tools.filter((r) => r.name.startsWith("Bash ")).map((r) => [r.name, r.delta]));
  assert.deepEqual(bash, { "Bash before": 30, "Bash permission": 0, "Bash tool": 0, "Bash after": 28 });
  assert.deepEqual(tools.find((r) => r.name === "Read before"), { name: "Read before", n: [0, 0], without: undefined, with: undefined, delta: undefined });
  assert.deepEqual(outside.map((r) => r.delta), [0, 0, 0, 0]);
});

test("with a base, each event's medians and session totals sit side by side with head less base", () => {
  const at = (ms) => ({ events: [{ event: "classic.Stop", ms }], tools: [], outside: {} });
  const rows = eventDeltas([at(60), at(70)], [at(30), at(40), { events: [], tools: [], outside: {} }]);
  assert.deepEqual(rows, [{ event: "classic.Stop", when: "prompt", base: { median: 60, total: 60 }, head: { median: 30, total: 30 }, delta: -30 }]);
});
