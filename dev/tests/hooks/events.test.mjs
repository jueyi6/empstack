// The hooks module against the commands it replaced (guard.mjs and TokenEconomizer's te-hook): the same steps must say the same and leave the same state.
// fixtures/commands.json holds what the commands said and left, recorded at 738a0d7, the last commit that had them. After a change on purpose, EMPSTACK_RECORD=1 rewrites it from the module.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { release } from "../../../plugin/hooks/lib/te/events.mjs";
import { needsTe, te, teFailure } from "./python.mjs";
import { events, testIo, writeTranscript } from "./run.mjs";

const PLUGIN = fileURLToPath(new URL("../../../plugin", import.meta.url));
const RECORD = new URL("fixtures/commands.json", import.meta.url);
const recorded = JSON.parse(readFileSync(RECORD, "utf8"));
// TokenEconomizer writes these on Windows alone (paths.py's te.json launcher, winspawn.py's sweep
// marker), and the fixture was recorded there. Record it again on Windows.
const WINDOWS_ONLY = process.platform === "win32" ? [] : ["te/bin/te.json", "te/spawn-sweep"];
const onThisOs = (files) => Object.fromEntries(Object.entries(files).filter(([file]) => !WINDOWS_ONLY.includes(file)));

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

const saying = (answers) => answers.flatMap(({ context, notice }) => [context && { context }, notice && { notice }].filter(Boolean));
// However many answers say it.
const together = (answers) => Object.fromEntries([["context", "\n\n"], ["notice", "\n"]].map(([part, gap]) => [part, answers.map((answer) => answer[part]).filter(Boolean).join(gap)]));

// Every state file parsed, the lab's folder, repository key and clock values blanked, without locks, logs, bytecode, the launcher's text, and what only the module keeps: a document's `log`, and an index's `layout`,
// which the session start's detached migration writes when it gets to it. The commands named a failure by another hash of the same text.
const isClock = (v) => typeof v === "number" && ((v > 1.7e9 && v < 2e9) || (v > 1.7e12 && v < 2e12));
const MODULE_ONLY = new Set(["log", "layout"]);
const plainValue = (key, value) => (MODULE_ONLY.has(key) ? undefined : isClock(value) ? "<time>" : value);
function state({ dir }) {
  const out = {};
  const repos = join(dir, "te", "repos");
  const key = (existsSync(repos) ? readdirSync(repos) : []).find((name) => name.startsWith("repo"));
  const plain = (text) => [JSON.stringify(dir).slice(1, -1), dir, dir.replaceAll("\\", "/")].reduce((t, d) => t.replaceAll(d, "<lab>"), text).replaceAll(key ?? "\0", "<key>").replace(/\b20\d{6}-\d{6}\b/g, "<when>");
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = plain(relative(dir, path).replaceAll("\\", "/"));
      if (name === "te/locks" || name === "te/pycache") continue;
      if (entry.isDirectory()) walk(path);
      else if (name.startsWith("te/bin/")) out[name] = "<launcher>";
      // Gone between the listing and the read: a .tmp once its rename lands, and the file te makes to see whether it can write here.
      else if (!/\.(lock|log|migrating|tmp)$|^te-spawn-|^\.write-test-|^pruned$/.test(entry.name)) {
        const text = plain(readFileSync(path, "utf8"));
        const value = name.endsWith(".json") ? JSON.parse(text, plainValue) : name.endsWith(".jsonl") ? text.split("\n").filter(Boolean).map((line) => JSON.parse(line, plainValue)) : text;
        out[name] = value;
      }
    }
  };
  for (const part of ["te", "state"]) if (existsSync(join(dir, part))) walk(join(dir, part));
  return out;
}

const bash = (n, { command = `echo ${n}`, stdout = `${n}` } = {}) => ({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout, stderr: "", interrupted: false }, tool_use_id: `t${n}` });
const failing = (n, command = "sed -i s/a/b/ src/a.py && pytest -q") => ({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command }, tool_response: undefined, error: "Exit code 1\nFAILED tests/test_a.py::test_b\nAssertionError: 1 != 2", tool_use_id: `t${n}` });

async function play(steps, config, vars) {
  const at = lab(config, vars);
  const base = { session_id: `s-${at.dir.slice(-6)}`, cwd: at.repo, transcript_path: join(at.dir, "t.jsonl") };
  let python = 0;
  const io = { ...testIo(at.env), report: (where, error) => assert.fail(`${where}: ${error}`) };
  io.te = { ...io.te, run: ((run) => (...args) => (python++, run(...args)))(io.te.run) };
  writeTranscript(base.transcript_path, []);
  const seen = [];
  let call = 0;
  const send = async (event, extra) => seen.push(together(await handle({ ...events[event], ...base, ...extra }, io)));
  const run = {
    start: (extra) => send("SessionStart", extra),
    // What TokenEconomizer's earlier sessions left, each file by its path under the state folder.
    files: (files) => {
      const [key] = existsSync(join(at.dir, "te", "repos")) ? readdirSync(join(at.dir, "te", "repos")) : [];
      for (const [name, value] of Object.entries(files)) {
        const file = join(at.dir, "te", name.replace("<key>", key));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ ...(existsSync(file) && JSON.parse(readFileSync(file, "utf8"))), ...value }));
      }
    },
    clone: () => {
      writeFileSync(join(at.repo, ".git", "HEAD"), "ref: refs/heads/main\n");
      writeFileSync(join(at.repo, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/repo.git\n');
    },
    // The repository's state as another clone, in a folder of another name, left it to an earlier version.
    rekey: () => {
      const repos = join(at.dir, "te", "repos");
      const [key] = readdirSync(repos);
      renameSync(join(repos, key), join(repos, key.replace("repo-", "an-older-name-")));
      rmSync(join(at.dir, "te", "index.json"));
    },
    prompt: (extra) => send("UserPromptSubmit", extra),
    calls: async ({ n, fail, ...extra }) => {
      for (let i = 0; i < n; i++) await send("PostToolUse", { ...(fail ? failing(call++) : bash(call++)), ...extra });
    },
    stop: (extra) => send("Stop", { stop_hook_active: false, ...extra }),
    end: (extra) => send("SessionEnd", extra),
    prune: ({ tools }) => assert.equal(spawnSync("sh", [te, "--cwd", at.repo, "toolprune", "apply", ...tools], { env: at.env }).status, 0),
    switches: ({ text }) => writeFileSync(at.env.EMPSTACK_SWITCHES_FILE, text),
    transcript: ({ lines }) => writeTranscript(base.transcript_path, lines),
    // Turns the repository ended well before.
    usual: ({ turns }) => {
      const repos = join(at.dir, "te", "repos");
      const snap = { edit_churn: 0, distinct_edit_files: 0, error_outputs: 0, stagnation: 0 };
      writeFileSync(join(repos, readdirSync(repos)[0], "claude", "envelope.json"), JSON.stringify({ level: "default", resolved_turns: turns, resolved_snaps: turns.map(() => snap) }));
      mkdirSync(join(at.dir, "te", "hosts", "claude"), { recursive: true });
      writeFileSync(join(at.dir, "te", "hosts", "claude", "sidecall.json"), JSON.stringify({ at: 1, tried: Date.now() / 1000, reason: "signed out" }));
    },
  };
  for (const [name, args] of steps) await run[name](args);
  await release(base, io);
  const failures = [];
  const numbered = (name) => `failure ${failures.includes(name) ? failures.indexOf(name) : failures.push(name) - 1}`;
  const blank = (value) =>
    JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(at.dir).slice(1, -1), "<lab>").replaceAll(base.session_id, "<session>").replaceAll(JSON.stringify(PLUGIN).slice(1, -1), "<plugin>").replaceAll(PLUGIN.replaceAll("\\", "/"), "<plugin>").replace(/<lab>[^"]*/g, (path) => path.replaceAll("\\\\", "/")).replace(/(?<=err#|")[0-9a-f]{10}(?=\]|":)/g, numbered));
  return { seen: blank(seen), state: blank(state(at)), python };
}

const ENGLISH = [
  { type: "user", message: { role: "user", content: "고쳐 줘" } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "I fixed the parser so that it reads the last line as well, and I ran the whole test suite again after the change. ".repeat(4) }] } },
];
const p = (n, extra) => ["prompt", { prompt_id: `p${n}`, prompt: "Say hello in one word.", ...extra }];
const loop = [["start"], ["usual", { turns: [2, 2, 2, 2, 2, 2] }], p(1), ["calls", { prompt_id: "p1", n: 18, fail: true }], ["stop", { prompt_id: "p1" }]];
const said = (seen) => seen.flatMap(({ context, notice }) => [context, notice]).filter(Boolean).join("\n");
const FACTS = "Facts about this repository, learned from earlier sessions:\n- The tests run with `pytest -q`. 한글 𝄞\n- The build needs Node 20.\n";
const facts = ["files", { "repos/<key>/claude/injection.json": { masked: true, rendered: FACTS, rendered_ids: ["f1", "f2"] } }];
const SIGNED_OUT = ["files", { "hosts/claude/sidecall.json": { at: 1, tried: Date.now() / 1000, reason: "signed out" } }];
const TOOLS = ["CronCreate", "CronList", "mcp__srv__a", "mcp__srv__b", "mcp__srv__c"];
const map = ["files", { "repos/<key>/repomap.json": { map: "src/a.py:\n  def b(): ...\n" } }];
const again = (source, extra) => ["start", { source, ...extra }];
const inline = { TE_FOLD_SYNC: "1" };
const SCENARIOS = {
  "learned facts, given without a notice": { steps: [["start"], facts, again("clear"), again("resume"), again("compact")], config: { microskills: "envfacts" }, check: ({ seen, session }) => assert.deepEqual([seen.map(({ context, notice }) => [context.includes(FACTS), Boolean(notice)]), session.injected_ids], [[[false, false], [true, false], [false, false], [true, false]], ["f1", "f2"]]) },
  "learned facts in shadow mode": { steps: [["start"], facts, again("clear")], config: { microskills: "envfacts", shadow: true } },
  "tools pruned between sessions": { steps: [["prune", { tools: TOOLS }], ["start"], again("clear"), again("resume"), again("compact")], check: ({ seen }) => assert.deepEqual([/left out tools [^:]*: the tools of these MCP servers: srv \(3\)\./.test(said(seen)), seen.some(({ notice }) => notice)], [true, false]) },
  "a list of tools to prune that waits for a yes": { steps: [["start"], ["files", { "repos/<key>/claude/untool.json": { proposal: TOOLS } }], again("clear"), again("clear")], config: { toolprune: "propose" }, check: ({ seen }) => assert.equal(said(seen).match(/5 tool\(s\) went unused [^]*nothing changes until/g).length, 1) },
  "a list of tools to prune that could not be written": { steps: [["start"], ["files", { "repos/<key>/claude/untool.json": { proposal: TOOLS, auto_apply_refused: "the file is a link" } }], again("clear"), again("resume")], check: ({ seen }) => assert.match(said(seen), /could not be applied \(the file is a link\)/) },
  "side calls paused": { steps: [SIGNED_OUT, ["start"], again("clear")], config: { microskills: "distiller" }, check: ({ seen }) => assert.equal(said(seen).match(/so they are paused/g).length, 1) },
  "earlier state moved, and earlier sessions read without a notice": {
    steps: [["files", { "index.json": { migration: { sessions: 2, merged: 1 } } }], ["start"], ["files", { "repos/<key>/claude/history.json": { state: "done", imported: 3 } }], again("clear"), again("clear")],
    vars: inline,
    check: ({ seen }) => assert.deepEqual(seen.map(({ notice }) => /2 session\(s\) moved/.exec(notice)?.[0] ?? notice), ["2 session(s) moved", "", ""]),
  },
  "state still filed under an older key": { steps: [["clone"], ["start"], p(1), ["stop", { prompt_id: "p1" }], ["rekey"], again("startup", { session_id: "s-next" })], vars: inline, python: 1, check: ({ seen }) => assert.match(seen.at(-1).notice, /1 session\(s\) moved/) },
  "a map of the repository at the start": { steps: [["start"], map, again("clear"), again("resume")], config: { repomap: "start", repomap_python: "no-aider" }, vars: inline, check: ({ seen }) => assert.deepEqual([/# Repository map\n[^]*def b\(\)/.test(said(seen)), seen.some(({ notice }) => notice)], [true, false]) },
  "a map of the repository at the first prompt": { steps: [["start"], map, p(1), p(2)], config: { repomap: "on", repomap_python: "no-aider" }, vars: inline, python: 1, check: ({ seen }) => assert.equal(said(seen).match(/# Repository map/g).length, 1) },
  "a first prompt": { steps: [["start"], p(1)] },
  "two finished turns": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], ["stop", { prompt_id: "p1" }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a turn interrupted before any call": { steps: [["start"], p(1), p(2)] },
  "a turn interrupted with calls queued": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], p(2)] },
  "a session never started": { steps: [p(1), p(2)], more: ["te/repos/<key>/repo.json", "te/sessions/claude/.pruned", "te/spawn-sweep"] },
  "tools pruned mid-session, which keeps its list": { check: ({ seen, session }) => assert.deepEqual([/run_workflow|comfy-mcp/.test(said(seen)), session.pruned_seen], [false, []]), steps: [["start"], p(1), ["stop", { prompt_id: "p1" }], ["prune", { tools: ["mcp__comfy-mcp__run_workflow", "CronCreate"] }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a skill, a changed switch and an English reply to a Korean prompt": {
    check: ({ seen }) => [/unattended\.md/, /subagent approval/, /Answer in Korean now/].forEach((part) => assert.match(said(seen), part)),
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
  "a session that ends in the middle of a turn": {
    steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], ["stop", { prompt_id: "p1" }], p(2), ["calls", { prompt_id: "p2", n: 2 }], ["end"]],
    vars: inline,
    check: ({ session }) => assert.deepEqual([session.turns.map((t) => [t.tool_calls, t.resolved_proxy]), session.end_reason, session.folded], [[[3, true], [2, false]], "other", true]),
  },
  "a session that goes on after it ended": { steps: [["start"], p(1), ["stop", { prompt_id: "p1" }], ["end", { reason: "prompt_input_exit" }], again("resume"), p(2), ["calls", { prompt_id: "p2", n: 1 }], ["stop", { prompt_id: "p2" }], ["end"]], vars: inline },
  "a session that ends with the loop guard off": { steps: [["start"], p(1), ["end"]], config: { loopguard: "off" }, vars: inline },
  "an end alone, of a session with a transcript": { steps: [["end"]], vars: inline, more: ["te/repos/<key>/repo.json"] },
  "a call whose prompt never came, then a subagent's": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 1 }], ["calls", { prompt_id: "p2", n: 1 }], ["calls", { prompt_id: "p2", n: 1, agent_id: "a1" }], ["stop", { prompt_id: "p2" }]] },
  "a loop that a redirect does not end": { steps: loop, check: ({ seen }) => assert.match(said(seen), /nudged this turn \(cum-backstop\)[\s\S]*still looks stuck after a redirect \(cum-backstop, \d+ tool calls\)\. Press Esc/) },
  "a loop in shadow mode": { steps: loop, config: { shadow: true }, check: ({ seen, session }) => assert.deepEqual([said(seen.slice(1)), session.nudges, session.aborts], ["", 1, 1]) },
  "calls with the loop guard off": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 2, fail: true }], ["stop", { prompt_id: "p1" }]], config: { loopguard: "off" } },
  "a task notification": { steps: [["start"], p(1), p(2, { prompt: "<task-notification>done</task-notification>" })] },
  "TokenEconomizer off in its config": { steps: [["start"], p(1)], config: { enabled: false } },
  "TokenEconomizer off by the environment": { steps: [p(1)], vars: { TE_DISABLE: "1" } },
};

// `python`: the runs of it the module waits for. `more`: files the module alone writes.
for (const [name, { steps, config = {}, vars = {}, python = 0, more: allMore = [], check }] of Object.entries(SCENARIOS)) {
  const more = allMore.filter((file) => !WINDOWS_ONLY.includes(file));
  test(`the module matches the commands: ${name}`, needsTe, async () => {
    const now = await play(steps, { history_import: "off", ...config }, { CLAUDE_CODE_SESSION_ATTENDED: "1", ...vars });
    const state = Object.fromEntries(Object.entries(now.state).filter(([file]) => !more.includes(file)));
    if (process.env.EMPSTACK_RECORD) recorded[name] = { seen: now.seen, state };
    assert.deepEqual({ seen: now.seen, state }, { ...recorded[name], state: onThisOs(recorded[name].state) });
    assert.deepEqual([now.python, more.filter((file) => !(file in now.state))], [python, []]);
    const held = (pattern) => Object.entries(state).find(([file]) => pattern.test(file))?.[1];
    check?.({ seen: now.seen, session: held(/repos\/.*claude\/sessions\/<session>\.json$/), envelope: held(/envelope\.json$/) });
  });
}

after(() => {
  if (!process.env.EMPSTACK_RECORD) return;
  const lines = (value) => Object.entries(value).map(([key, part]) => `    ${JSON.stringify(key)}: ${JSON.stringify(part)}`).join(",\n");
  const all = Object.keys(SCENARIOS).map((name) => `${JSON.stringify(name)}: {\n  "seen": [\n${recorded[name].seen.map((said) => `    ${JSON.stringify(said)}`).join(",\n")}\n  ],\n  "state": {\n${lines(recorded[name].state)}\n  }\n}`);
  writeFileSync(RECORD, `{\n${all.join(",\n")}\n}\n`);
});

test("with TE_DISABLE=1 a session starts with empstack's own note alone, and nothing of TokenEconomizer's is written", async () => {
  const { seen, state } = await play([["start"]], {}, { TE_DISABLE: "1" });
  assert.match(seen[0].context, /^empstack is this user's engineering workflow: [^\n]*$/);
  assert.deepEqual(state, { "te/config.json": {} });
});

test("an end alone, of a session with no transcript, leaves nothing", async () => {
  const { seen, state } = await play([["end", { transcript_path: "/nowhere/t.jsonl" }]], {}, {});
  assert.deepEqual([seen, state], [[{ context: "", notice: "" }], { "te/config.json": {} }]);
});

test("a checkout under one Python calls no other is started for upkeep, after what it reads is written", needsTe, async () => {
  const at = lab({}, {});
  const started = [];
  const io = { ...testIo(at.env), report: (where, error) => assert.fail(`${where}: ${error}`) };
  io.te = { ...io.te, start: async (args, cwd, log) => started.push({ args, cwd, log, isSaved: existsSync(join(dirname(log), "sessions", "s-up.json")) }) };
  await handle({ ...events.SessionStart, session_id: "s-up", cwd: join(at.repo), transcript_path: "" }, io);
  await handle({ ...events.UserPromptSubmit, session_id: "s-up", cwd: at.repo, transcript_path: "" }, io);
  assert.deepEqual(started.map(({ args, cwd, log, isSaved }) => [args, cwd, log.split("/").at(-1), isSaved]), [[["upkeep", "--session", "s-up"], at.repo, "upkeep.log", true]]);
});

test("switched off, upkeep starts where an older version was the last to clean what is stored, and only there", async () => {
  for (const [version, starts] of [[undefined, 1], [1, 1], [2, 0]]) {
    const at = lab({ enabled: false }, {});
    mkdirSync(join(at.dir, "te", "repos"), { recursive: true });
    if (version) writeFileSync(join(at.dir, "te", "masked.json"), JSON.stringify({ version }));
    const started = [];
    const io = { ...testIo(at.env), report: (where, error) => assert.fail(`${where}: ${error}`) };
    io.te = { ...io.te, start: async (args) => started.push(args[0]) };
    await handle({ ...events.SessionStart, session_id: newId(), cwd: at.repo, transcript_path: "" }, io);
    assert.equal(started.length, starts, `version ${version}`);
  }
});

// A lab whose session is pinned by hand, so no Python runs.
function pinned(usual, config = {}) {
  const at = lab(config, {});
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

test("a judge that got no reply leaves an empty verdict, so the turn can ask again", async () => {
  const { store, io, reports, started, sender, read } = pinned([40, 40, 40, 40, 40]);
  io.complete = () => Promise.reject(new Error("api-error 529"));
  const id = newId();
  const send = sender(id);
  for (let n = 0; n < 30 && !reports.length; n++) assert.deepEqual(await send("PostToolUse", failing(n)), []);
  assert.match(reports.join(), /TokenEconomizer's judge: Error: api-error 529/);
  const { turn } = read("sessions", `${id}.json`);
  assert.deepEqual([read("judge", `${id}.result.json`).id, read("judge", `${id}.result.json`).verdict, started], [turn.judge_pending.id, null, []]);
  assert.deepEqual(await send("PostToolUse", failing(50)), []);
  await release({ session_id: id }, io);
  assert.notEqual(read("sessions", `${id}.json`).turn.judge_pending?.id, turn.judge_pending.id);
  assert.equal(existsSync(join(store, "judge", `${id}.request.json`)), false);
});

test("with an on-device model a turn that looks stuck starts `te judge` in the background, and a later call finds the redirect it wrote", async () => {
  const { store, repo, env, io, started, sender, read } = pinned([40, 40, 40, 40, 40], { local_model: "fm" });
  io.isMac = async () => true;
  const id = newId();
  const send = sender(id);
  for (let n = 0; n < 30 && !started.length; n++) assert.deepEqual(await send("PostToolUse", failing(n)), []);
  const request = read("judge", `${id}.request.json`);
  assert.deepEqual(started.map(([args, cwd, log]) => [args, cwd, relative(store, log)]), [[["judge", "--session", id, "--job", request.id], repo, "judge.log"]]);
  assert.deepEqual([request.session_id, request.turn_key, request.segment, request.threshold], [id, "p1", 0, 0.7]);
  assert.match(request.digest, /pytest -q/);
  assert.equal(read("sessions", `${id}.json`).turn.judge_pending.id, request.id);
  if (!teFailure) {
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

// The session's own document, not the pin of it.
const ofSession = (id, path) => path.replaceAll("\\", "/").includes("repos/repo-1/claude/sessions/") && path.endsWith(`/${id}.json`);

test("a session document that failed to save is saved with the next write, and its calls are not forgotten", async () => {
  const { io, sender, read } = pinned();
  const id = newId();
  const send = sender(id);
  let refused = 1;
  io.replace = ((replace) => async (path, text) => {
    if (ofSession(id, path) && refused-- > 0) throw new Error("EBUSY: the document is open");
    return replace(path, text);
  })(io.replace);
  for (let n = 0; n < 64; n++) await send("PostToolUse", bash(n));
  await release({ session_id: id }, io);
  assert.equal(read("sessions", `${id}.json`).turn.cum_turns, 64);
});

test("a session document that exists but cannot be read is left as it is", async () => {
  const { store, io, sender, read, reports } = pinned();
  const id = newId();
  const send = sender(id);
  mkdirSync(join(store, "sessions"), { recursive: true });
  writeFileSync(join(store, "sessions", `${id}.json`), JSON.stringify({ session_id: id, host: "claude", turns: [], kept: "earlier turns" }));
  let isDown = true;
  io.read = ((read) => async (path) => (isDown && ofSession(id, path) ? undefined : read(path)))(io.read);
  for (let n = 0; n < 64; n++) await send("PostToolUse", bash(n));
  await release({ session_id: id }, io);
  assert.deepEqual([read("sessions", `${id}.json`).kept, reports.some((line) => /could not be read/.test(line))], ["earlier turns", true]);
  isDown = false;
  await send("PostToolUse", bash(100));
  await release({ session_id: id }, io);
  assert.deepEqual([read("sessions", `${id}.json`).kept, read("sessions", `${id}.json`).turn.cum_turns], ["earlier turns", 1]);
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
