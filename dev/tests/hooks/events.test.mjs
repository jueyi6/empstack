// The hooks module against the commands it replaces: the same steps in two labs must say the same and leave the same state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { release } from "../../../plugin/hooks/lib/te/events.mjs";
import { events, hooksJson, testIo, writeTranscript } from "./run.mjs";

const script = (path) => fileURLToPath(new URL(`../../../plugin/${path}`, import.meta.url));
const [te, teHook, guard] = ["te/scripts/te", "te/scripts/te-hook", "hooks/guard.mjs"].map(script);
const hasTe = spawnSync("sh", [te, "--help"]).status === 0;
const needsTe = { skip: !hasTe && "needs python 3.10+" };

function lab(config, vars) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "empstack-prompt-")));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(dir, "te"));
  writeFileSync(join(dir, "te", "config.json"), JSON.stringify(config));
  const env = {
    ...process.env, EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: join(dir, "te"), CLAUDE_CONFIG_DIR: join(dir, "claude"),
    EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"), EMPSTACK_LANGUAGE_FILE: join(dir, "language.json"), ...vars,
  };
  for (const name of ["TE_DISABLE", "TE_SIDECALL"]) if (!(name in vars)) delete env[name];
  return { dir, repo, env };
}

// { context, notice } of a command's answer.
function command(argv, input, env) {
  const r = spawnSync(argv[0], argv.slice(1), { input: JSON.stringify(input), env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const answer = r.stdout.trim() ? JSON.parse(r.stdout) : {};
  return { context: answer.hookSpecificOutput?.additionalContext, notice: answer.systemMessage };
}
const asGuard = [process.execPath, guard];
const asTe = ["sh", teHook, "--host", "claude"];

const SIDES = {
  commands: async (input, io, env) => {
    const isCall = input.hook_event_name.startsWith("PostToolUse");
    const answers = [isCall ? await postToolUse(input, io) : hooksJson.hooks[input.hook_event_name] || input.hook_event_name === "UserPromptSubmit" ? command(asGuard, input, env) : {}];
    return [...answers, command(asTe, input, env)];
  },
  module: handle,
};
const saying = (answers) => answers.flatMap(({ context, notice }) => [context && { context }, notice && { notice }].filter(Boolean));

// Every state file parsed, the lab's folder, repository key and clock values blanked, without what only one side keeps: the Python's event log, bytecode, locks,
// `held`, `boundary` and an envelope with no turn in it, the module's `log`, and what the session start's detached migration writes when it gets to it.
// The sides name a failure by different hashes of the same text.
const isClock = (v) => typeof v === "number" && ((v > 1.7e9 && v < 2e9) || (v > 1.7e12 && v < 2e12));
const ONE_SIDE = new Set(["held", "boundary", "log", "layout"]);
const plainValue = (key, value) => (ONE_SIDE.has(key) ? undefined : isClock(value) ? "<time>" : value);
function state({ dir }) {
  const out = {};
  const repos = join(dir, "te", "repos");
  const key = (existsSync(repos) ? readdirSync(repos) : []).find((name) => name.startsWith("repo"));
  const plain = (text) => [JSON.stringify(dir).slice(1, -1), dir, dir.replaceAll("\\", "/")].reduce((t, d) => t.replaceAll(d, "<lab>"), text).replaceAll(key ?? "\0", "<key>");
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = plain(relative(dir, path).replaceAll("\\", "/"));
      if (name === "te/locks" || name === "te/pycache") continue;
      if (entry.isDirectory()) walk(path);
      else if (!/\.(lock|log|migrating)$|^te-spawn-|^events\.jsonl$/.test(entry.name)) {
        const text = plain(readFileSync(path, "utf8"));
        const value = name.endsWith(".json") ? JSON.parse(text, plainValue) : text;
        if (entry.name !== "envelope.json" || value.resolved_turns.length) out[name] = value;
      }
    }
  };
  for (const part of ["te", "state"]) walk(join(dir, part));
  return out;
}

const bash = (n, { command = `echo ${n}`, stdout = `${n}` } = {}) => ({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout, stderr: "", interrupted: false }, tool_use_id: `t${n}` });
const failing = (n, command = "sed -i s/a/b/ src/a.py && pytest -q") => ({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command }, tool_response: undefined, error: "Exit code 1\nFAILED tests/test_a.py::test_b\nAssertionError: 1 != 2", tool_use_id: `t${n}` });

async function play(side, steps, config, vars) {
  const at = lab(config, vars);
  const base = { session_id: `s-${side}-${at.dir.slice(-6)}`, cwd: at.repo, transcript_path: join(at.dir, "t.jsonl") };
  let python = 0;
  const io = { ...testIo(at.env), report: (where, error) => assert.fail(`${where}: ${error}`) };
  io.te = { ...io.te, run: ((te) => (input) => (python++, te(input)))(io.te.run) };
  writeTranscript(base.transcript_path, []);
  const seen = [];
  let call = 0;
  const send = async (event, extra) => seen.push(saying(await SIDES[side]({ ...events[event], ...base, ...extra }, io, at.env)));
  const run = {
    start: () => {
      const input = { ...events.SessionStart, source: "startup", ...base };
      command(asGuard, input, at.env);
      command(asTe, input, at.env);
    },
    prompt: (extra) => send("UserPromptSubmit", extra),
    calls: async ({ n, fail, ...extra }) => {
      for (let i = 0; i < n; i++) await send("PostToolUse", { ...(fail ? failing(call++) : bash(call++)), ...extra });
    },
    stop: (extra) => send("Stop", { stop_hook_active: false, ...extra }),
    prune: ({ tools }) => assert.equal(spawnSync("sh", [te, "--cwd", at.repo, "toolprune", "apply", ...tools], { env: at.env }).status, 0),
    switches: ({ text }) => writeFileSync(at.env.EMPSTACK_SWITCHES_FILE, text),
    transcript: ({ lines }) => writeTranscript(base.transcript_path, lines),
    // Turns the repository ended well before, and Claude Code's side calls paused, so that no judge is asked.
    usual: ({ turns }) => {
      const repos = join(at.dir, "te", "repos");
      const snap = { edit_churn: 0, distinct_edit_files: 0, error_outputs: 0, stagnation: 0 };
      writeFileSync(join(repos, readdirSync(repos)[0], "claude", "envelope.json"), JSON.stringify({ level: "default", resolved_turns: turns, resolved_snaps: turns.map(() => snap) }));
      mkdirSync(join(at.dir, "te", "hosts", "claude"), { recursive: true });
      writeFileSync(join(at.dir, "te", "hosts", "claude", "sidecall.json"), JSON.stringify({ at: 1, reason: "signed out" }));
    },
  };
  for (const [name, args] of steps) await run[name](args);
  await release(base, io);
  const failures = [];
  const numbered = (name) => `failure ${failures.includes(name) ? failures.indexOf(name) : failures.push(name) - 1}`;
  const blank = (value) =>
    JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(at.dir).slice(1, -1), "<lab>").replaceAll(base.session_id, "<session>").replace(/(?<=err#|")[0-9a-f]{10}(?=\]|":)/g, numbered));
  return { seen: blank(seen), state: blank(state(at)), python };
}

const ENGLISH = [
  { type: "user", message: { role: "user", content: "고쳐 줘" } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "I fixed the parser so that it reads the last line as well, and I ran the whole test suite again after the change. ".repeat(4) }] } },
];
const p = (n, extra) => ["prompt", { prompt_id: `p${n}`, prompt: "Say hello in one word.", ...extra }];
const loop = [["start"], ["usual", { turns: [2, 2, 2, 2, 2, 2] }], p(1), ["calls", { prompt_id: "p1", n: 18, fail: true }], ["stop", { prompt_id: "p1" }]];
const said = (seen) => seen.flat().map(({ context, notice }) => context ?? notice).join("\n");
const SCENARIOS = {
  "a first prompt": { steps: [["start"], p(1)] },
  "two finished turns": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], ["stop", { prompt_id: "p1" }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a turn interrupted before any call": { steps: [["start"], p(1), p(2)] },
  "a turn interrupted with calls queued": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], p(2)] },
  "a session never started": { steps: [p(1), p(2)], python: 1 },
  "tools pruned mid-session": { steps: [["start"], p(1), ["stop", { prompt_id: "p1" }], ["prune", { tools: ["mcp__comfy-mcp__run_workflow", "CronCreate"] }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a skill, a changed switch and an English reply to a Korean prompt": {
    steps: [["switches", { text: "a: on\n" }], ["start"], p(1, { prompt: "/empstack:arena pick one" }), ["switches", { text: "subagent approval: on\n" }], ["transcript", { lines: ENGLISH }], p(2, { prompt: "이제 테스트도 돌려서 결과를 알려 줘" }), p(3, { prompt: "그리고 문서도 고쳐 줘 부탁해요" })],
  },
  "a turn a Stop hook sent back": {
    steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], ["stop", { prompt_id: "p1" }], ["calls", { prompt_id: "p1", n: 2 }], ["stop", { prompt_id: "p1", stop_hook_active: true }], p(2), ["calls", { prompt_id: "p2", n: 1 }], ["stop", { prompt_id: "p2" }]],
    check: ({ session, envelope }) => assert.deepEqual([session.turns.map((t) => [t.turn_key, t.tool_calls]), envelope.resolved_turns], [[["p1", 5], ["p2", 1]], [3, 1]]),
  },
  "a turn that ends on a failing test": {
    steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 1 }], ["calls", { prompt_id: "p1", n: 2, fail: true }], ["stop", { prompt_id: "p1" }]],
    check: ({ session, envelope }) => assert.deepEqual([session.turns[0].resolved_proxy, envelope], [false, undefined]),
  },
  "a call whose prompt never came, then a subagent's": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 1 }], ["calls", { prompt_id: "p2", n: 1 }], ["calls", { prompt_id: "p2", n: 1, agent_id: "a1" }], ["stop", { prompt_id: "p2" }]] },
  "a loop that a redirect does not end": { steps: loop, check: ({ seen }) => assert.match(said(seen), /nudged this turn \(cum-backstop\)[\s\S]*still looks stuck after a redirect \(cum-backstop, \d+ tool calls\)\. Press Esc/) },
  "a loop with nobody at the screen": { steps: loop, vars: { CLAUDE_CODE_SESSION_ATTENDED: "0" }, check: ({ seen }) => assert.match(said(seen), /Press Ctrl\+C to end the run\./) },
  "a loop in shadow mode": { steps: loop, config: { shadow: true }, check: ({ seen, session }) => assert.deepEqual([said(seen), session.nudges, session.aborts], ["", 1, 1]) },
  "calls with the loop guard off": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 2, fail: true }], ["stop", { prompt_id: "p1" }]], config: { loopguard: "off" } },
  "a task notification": { steps: [["start"], p(1), p(2, { prompt: "<task-notification>done</task-notification>" })] },
  "loopguard off by its old name": { steps: [["start"], p(1), p(2)], config: { spiral: "off" } },
  "loopguard off by the environment": { steps: [["start"], p(1), p(2)], vars: { TE_LOOPGUARD: "off" } },
  "TokenEconomizer off in its config": { steps: [["start"], p(1)], config: { enabled: false } },
  "TokenEconomizer off by the environment": { steps: [["start"], p(1)], vars: { TE_DISABLE: "1" } },
};

for (const [name, { steps, config = {}, vars = {}, python = 0, check }] of Object.entries(SCENARIOS))
  test(`the module matches the commands: ${name}`, needsTe, async () => {
    const settled = { history_import: "off", ...config };
    const attended = { CLAUDE_CODE_SESSION_ATTENDED: "1", ...vars };
    const old = await play("commands", steps, settled, attended);
    const now = await play("module", steps, settled, attended);
    assert.deepEqual(now.seen, old.seen);
    assert.deepEqual(now.state, old.state);
    assert.equal(now.python, python);
    const files = Object.entries(now.state);
    check?.({ seen: now.seen, session: files.find(([name]) => /claude\/sessions\/<session>\.json$/.test(name) && name.includes("repos"))?.[1], envelope: files.find(([name]) => name.endsWith("envelope.json"))?.[1] });
    if (name.startsWith("tools pruned")) assert.match(said(now.seen), /took these tools out of its list: CronCreate/);
    if (name.startsWith("a skill")) for (const part of [/Unattended runs/, /subagent approval/, /Answer in Korean now/]) assert.match(said(now.seen), part);
  });

// A lab whose session is pinned by hand, so no Python runs.
function pinned(usual) {
  const at = lab({}, {});
  const store = join(at.dir, "te", "repos", "repo-1", "claude");
  mkdirSync(join(at.dir, "te", "sessions", "claude"), { recursive: true });
  mkdirSync(store, { recursive: true });
  const pin = (sid) => writeFileSync(join(at.dir, "te", "sessions", "claude", `${sid}.json`), JSON.stringify({ root: at.repo, key: "repo-1", at: 1 }));
  const envelope = join(store, "envelope.json");
  if (usual) writeFileSync(envelope, JSON.stringify({ level: "default", resolved_turns: usual, resolved_snaps: [] }));
  const reports = [];
  const started = [];
  const io = { ...testIo(at.env), report: (where, error) => reports.push(`${where}: ${error}`) };
  io.te = { ...io.te, start: async (...args) => started.push(args) };
  const sender = (session_id) => {
    pin(session_id);
    const base = { session_id, cwd: at.repo, transcript_path: "", prompt_id: "p1" };
    return (event, extra) => handle({ ...events[event], ...base, ...extra }, io).then(saying);
  };
  const read = (...path) => JSON.parse(readFileSync(join(store, ...path), "utf8"));
  return { ...at, store, envelope, io, reports, started, sender, read };
}
let session = 0;
const newId = () => `s-pinned-${process.pid}-${session++}`;

test("a turn that looks stuck asks the judge in the background, and a later call finds the redirect it wrote", async () => {
  const { store, repo, env, started, sender, read } = pinned([40, 40, 40, 40, 40]);
  const id = newId();
  const send = sender(id);
  for (let n = 0; n < 30 && !started.length; n++) assert.deepEqual(await send("PostToolUse", failing(n)), []);
  const request = read("judge", `${id}.request.json`);
  assert.deepEqual(started.map(([args, cwd, log]) => [args, cwd, relative(store, log)]), [[["judge", "--session", id, "--job", request.id], repo, "judge.log"]]);
  assert.deepEqual([request.session_id, request.turn_key, request.segment, request.threshold], [id, "p1", 0, 0.7]);
  assert.match(request.digest, /pytest -q/);
  assert.equal(read("sessions", `${id}.json`).turn.judge_pending.id, request.id);
  if (hasTe) {
    const old = spawnSync("sh", [te, "judge", "--session", id, "--job", "an older one", "--host", "claude", "--cwd", repo], { env, encoding: "utf8" });
    assert.deepEqual([old.status, old.stderr, existsSync(join(store, "judge", `${id}.result.json`))], [0, "", false]);
  }
  writeFileSync(join(store, "judge", `${id}.result.json`), JSON.stringify({ id: "an older one", verdict: { stuck: true, confidence: 1 } }));
  assert.deepEqual(await send("PostToolUse", failing(50)), []);
  writeFileSync(join(store, "judge", `${id}.result.json`), JSON.stringify({ id: request.id, verdict: { stuck: true, confidence: 0.9, reason: "the same test", _nudge: "Read the parser first." } }));
  assert.deepEqual(await send("PostToolUse", failing(51)), [{ context: "Read the parser first." }, { notice: "TokenEconomizer nudged this turn (judge-stuck@0.90): the same failure kept recurring." }]);
  assert.deepEqual(read("sessions", `${id}.json`).log.map(({ kind, reason }) => [kind, reason]), [["nudge", "judge-stuck@0.90:the same test"]]);
});

test("a long turn's calls reach the disk 64 at a time", async () => {
  const { io, sender, read } = pinned();
  const id = newId();
  const send = sender(id);
  for (let n = 0; n < 70; n++) await send("PostToolUse", bash(n));
  assert.equal(read("sessions", `${id}.json`).turn.cum_turns, 64);
  await release({ session_id: id }, io);
  assert.equal(read("sessions", `${id}.json`).turn.cum_turns, 70);
});

test("a call goes by the settings its turn began with, and a change reaches the calls past 10 seconds on", async (t) => {
  const { dir, sender, read } = pinned();
  const id = newId();
  const send = sender(id);
  const counted = async (n) => (await send("PostToolUse", bash(n)), read("sessions", `${id}.json`).turn.cum_turns);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (let n = 0; n < 63; n++) await send("PostToolUse", bash(n));
  writeFileSync(join(dir, "te", "config.json"), JSON.stringify({ loopguard: "off" }));
  assert.equal(await counted(63), 64);
  t.mock.timers.tick(10_001);
  for (let n = 64; n < 70; n++) await send("PostToolUse", bash(n));
  await release({ session_id: id }, testIo());
  assert.equal(read("sessions", `${id}.json`).turn.cum_turns, 65);
});

test("turns that end at once in two sessions are both learned, past a claim another process left behind", async () => {
  const { envelope, reports, sender } = pinned([7]);
  writeFileSync(`${envelope}.claim`, "");
  const before = Date.now() / 1000 - 60;
  utimesSync(`${envelope}.claim`, before, before);
  const sends = [newId(), newId()].map(sender);
  await Promise.all(sends.map(async (send, i) => {
    for (let n = 0; n <= i; n++) await send("PostToolUse", bash(n));
    await send("Stop", { stop_hook_active: false });
  }));
  assert.deepEqual([JSON.parse(readFileSync(envelope, "utf8")).resolved_turns.sort(), existsSync(`${envelope}.claim`), reports], [[1, 2, 7], false, []]);
});

test("an envelope that cannot be read is left as it is", async () => {
  const { envelope, io, reports, sender } = pinned([7]);
  io.read = ((read) => async (path) => (path.endsWith("envelope.json") ? undefined : read(path)))(io.read);
  const send = sender(newId());
  await send("PostToolUse", bash(1));
  await send("Stop", { stop_hook_active: false });
  assert.deepEqual(JSON.parse(readFileSync(envelope, "utf8")).resolved_turns, [7]);
  assert.match(reports.join(), /Stop te: Error: .*envelope\.json could not be read/);
});
