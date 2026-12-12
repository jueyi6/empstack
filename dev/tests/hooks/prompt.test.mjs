// The module's UserPromptSubmit against the two commands it replaces: the same steps in two labs must print the same context and leave the same state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { flushQueue, postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { userPromptSubmit } from "../../../plugin/hooks/lib/prompt.mjs";
import { settings, tePrompt } from "../../../plugin/hooks/lib/te-prompt.mjs";
import { events, testIo, writeTranscript } from "./run.mjs";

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

const contextOf = (stdout) => (stdout.trim() ? JSON.parse(stdout).hookSpecificOutput?.additionalContext : undefined);
function command(argv, input, env) {
  const r = spawnSync(argv[0], argv.slice(1), { input: JSON.stringify(input), env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return contextOf(r.stdout);
}

const SIDES = {
  commands: async (input, io, env) => [command([process.execPath, guard], input, env), command(["sh", teHook, "--host", "claude"], input, env)],
  module: async (input, io) => [(await userPromptSubmit(input, io)).context, (await flushQueue(io), await tePrompt(input, io))?.context],
};

// Every state file as text, the lab's folder, repository key and clock values blanked. The session start's detached migration writes .migrating and index.json's layout when it gets to it. Python writes CRLF on Windows and 0.0 for a float zero, and reads either.
const CLOCK = /\b1[789]\d{8}(\.\d+)?\b/g;
function state({ dir }) {
  const out = {};
  const repos = join(dir, "te", "repos");
  const key = (existsSync(repos) ? readdirSync(repos) : []).find((name) => name.startsWith("repo"));
  const plain = (text) => [JSON.stringify(dir).slice(1, -1), dir, dir.replaceAll("\\", "/")].reduce((t, d) => t.replaceAll(d, "<lab>"), text).replaceAll(key ?? "\0", "<key>");
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (!/\.(lock|log|pyc|migrating)$/.test(entry.name))
        out[plain(relative(dir, path).replaceAll("\\", "/"))] = plain(readFileSync(path, "utf8")).replace(CLOCK, "<time>").replace(/\r\n/g, "\n").replace(/(: \d+)\.0\b/g, "$1").replace(/,\s*"layout": 2/, "").split("\n");
    }
  };
  for (const part of ["te", "state"]) walk(join(dir, part));
  return out;
}

async function play(side, steps, config, vars, parts) {
  const at = lab(config, vars);
  const base = { session_id: "s-prompt", cwd: at.repo, transcript_path: join(at.dir, "t.jsonl") };
  let python = 0;
  const io = { ...testIo(at.env), ...parts, report: (where, error) => assert.fail(`${where}: ${error}`) };
  io.te = { ...io.te, run: ((te) => (input) => (python++, te(input)))(io.te.run) };
  writeTranscript(base.transcript_path, []);
  const seen = [];
  let call = 0;
  const run = {
    start: () => {
      const input = { ...events.SessionStart, source: "startup", ...base };
      command([process.execPath, guard], input, at.env);
      command(["sh", teHook, "--host", "claude"], input, at.env);
    },
    prompt: async (extra) => seen.push(await SIDES[side]({ ...events.UserPromptSubmit, ...base, ...extra }, io, at.env)),
    calls: async ({ prompt_id, n }) => {
      for (let i = 0; i < n; i++)
        await postToolUse({ ...events.PostToolUse, ...base, prompt_id, tool_input: { command: `echo ${call}` }, tool_response: { stdout: `${call}`, stderr: "", interrupted: false }, tool_use_id: `t${call++}` }, io);
      await flushQueue(io);
    },
    stop: (extra) => command(["sh", teHook, "--host", "claude"], { ...events.Stop, ...base, stop_hook_active: false, ...extra }, at.env),
    prune: ({ tools }) => assert.equal(spawnSync("sh", [te, "--cwd", at.repo, "toolprune", "apply", ...tools], { env: at.env }).status, 0),
    switches: ({ text }) => writeFileSync(at.env.EMPSTACK_SWITCHES_FILE, text),
    transcript: ({ lines }) => writeTranscript(base.transcript_path, lines),
  };
  for (const [name, args] of steps) await run[name](args);
  const plain = JSON.parse(JSON.stringify(seen).replaceAll(JSON.stringify(at.dir).slice(1, -1), "<lab>"));
  return { seen: plain, state: state(at), python };
}

const said = [
  { type: "user", message: { role: "user", content: "고쳐 줘" } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "I fixed the parser so that it reads the last line as well, and I ran the whole test suite again after the change. ".repeat(4) }] } },
];
const p = (n, extra) => ["prompt", { prompt_id: `p${n}`, prompt: "Say hello in one word.", ...extra }];
const SCENARIOS = {
  "a first prompt": { steps: [["start"], p(1)] },
  "two finished turns": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], ["stop", { prompt_id: "p1" }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a turn interrupted before any call": { steps: [["start"], p(1), p(2)] },
  "a turn interrupted with calls queued": { steps: [["start"], p(1), ["calls", { prompt_id: "p1", n: 3 }], p(2)], python: 1 },
  "a session never started": { steps: [p(1), p(2)], python: 1 },
  "tools pruned mid-session": { steps: [["start"], p(1), ["stop", { prompt_id: "p1" }], ["prune", { tools: ["mcp__comfy-mcp__run_workflow", "CronCreate"] }], p(2), ["stop", { prompt_id: "p2" }], p(3)] },
  "a skill, a changed switch and an English reply to a Korean prompt": {
    steps: [["switches", { text: "a: on\n" }], ["start"], p(1, { prompt: "/empstack:arena pick one" }), ["switches", { text: "subagent approval: on\n" }], ["transcript", { lines: said }], p(2, { prompt: "이제 테스트도 돌려서 결과를 알려 줘" }), p(3, { prompt: "그리고 문서도 고쳐 줘 부탁해요" })],
  },
  "a Claude Code with no $.fs.rename": { steps: [["start"], p(1), p(2)], parts: { canReplace: async () => false }, python: 2 },
  "a task notification": { steps: [["start"], p(1), p(2, { prompt: "<task-notification>done</task-notification>" })] },
  "loopguard off by its old name": { steps: [["start"], p(1), p(2)], config: { spiral: "off" } },
  "loopguard off by the environment": { steps: [["start"], p(1), p(2)], vars: { TE_LOOPGUARD: "off" } },
  "TokenEconomizer off in its config": { steps: [["start"], p(1)], config: { enabled: false }, python: 1 },
  "TokenEconomizer off by the environment": { steps: [["start"], p(1)], vars: { TE_DISABLE: "1" } },
};

for (const [name, { steps, config = {}, vars = {}, python = 0, parts }] of Object.entries(SCENARIOS))
  test(`UserPromptSubmit in the module matches the commands: ${name}`, needsTe, async () => {
    const settled = { history_import: "off", ...config };
    const old = await play("commands", steps, settled, vars);
    const now = await play("module", steps, settled, vars, parts);
    assert.deepEqual(now.seen, old.seen);
    assert.deepEqual(now.state, old.state);
    assert.equal(now.python, python);
    if (name.startsWith("tools pruned")) assert.match(now.seen[1][1], /took these tools out of its list: CronCreate/);
    if (name.startsWith("a skill")) for (const part of [/Unattended runs/, /subagent approval/, /Answer in Korean now/]) assert.match(now.seen.flat().join("\n"), part);
  });

test("settings a prompt reads take the precedence and the words config.py takes", () => {
  assert.deepEqual(settings({ spiral: "guard" }, undefined, {}), { enabled: true, loopguard: "stop", toolprune: "auto", repomap: "off" });
  assert.deepEqual(settings({ toolprune: "off" }, { untool: "propose" }, { toolprune: "nonsense" }), { enabled: true, loopguard: "nudge", toolprune: "propose", repomap: "off" });
});
