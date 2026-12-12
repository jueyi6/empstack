import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard, runPreToolUse, testIo, writeTranscript } from "./run.mjs";
import { isSet } from "../../../plugin/hooks/lib/paths.mjs";
import * as posttool from "../../../plugin/hooks/lib/posttool.mjs";
import { preToolUse } from "../../../plugin/hooks/lib/pretool.mjs";
const { findShell, postToolUse } = posttool;

const teDir = fileURLToPath(new URL("../../../plugin/te", import.meta.url));
const te = join(teDir, "scripts", "te");
const probe = spawnSync("sh", [te, "--help"], { encoding: "utf8" });
const hasTe = probe.status === 0;
// EMPSTACK_REQUIRE_TE=1: a machine that cannot run TokenEconomizer fails its tests instead of skipping them.
const requireTe = process.env.EMPSTACK_REQUIRE_TE === "1";
const needsTe = { skip: !hasTe && !requireTe && "needs python 3.10+ (EMPSTACK_REQUIRE_TE=1 fails instead)" };
if (requireTe && !hasTe) test("TokenEconomizer runs here, as EMPSTACK_REQUIRE_TE=1 asks", () => assert.fail(`sh te --help: ${probe.error ?? probe.stderr}`));

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

// The bytecode files and folders under te/: the plugin folder stays as it was installed.
function bytecode(dir = teDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.name === "__pycache__" || entry.name.endsWith(".pyc")) return [path];
    return entry.isDirectory() ? bytecode(path) : [];
  });
}
const bytecodeBefore = bytecode();

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-te-"));
  // CLAUDE_CONFIG_DIR: the history import a session start begins reads no real session logs.
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: join(dir, "te"), CLAUDE_CONFIG_DIR: join(dir, "claude") };
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  return { dir, env, repo };
}

const config = (env) => JSON.parse(readFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), "utf8"));
const deny = (repo) => JSON.parse(readFileSync(join(repo, ".claude", "settings.local.json"), "utf8")).permissions.deny;

function teEnv(env) {
  const all = { ...process.env, ...env };
  delete all.TE_DISABLE;
  return all;
}
const prune = (repo, env, ...tools) => spawnSync("sh", [te, "--cwd", repo, "toolprune", "apply", ...tools], { env: teEnv(env) });

test("session start adds the protect list once and keeps the person's settings", () => {
  const { env } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune: "propose", toolprune_protect: ["WebFetch", "Bash"] }));
  assert.equal(runGuard({ ...events.SessionStart, source: "startup" }, env).code, 0);
  const first = config(env);
  assert.equal(first.toolprune, "propose");
  assert.deepEqual(first.toolprune_protect.slice(0, 3), ["WebFetch", "Bash", "Agent"]);
  assert.equal(first.toolprune_protect.filter((t) => t === "Bash").length, 1);
  assert.ok(first.toolprune_protect.includes("mcp__ccd_turn__*"));

  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["WebFetch"] }));
  runGuard({ ...events.SessionStart, source: "startup" }, env);
  assert.deepEqual(config(env).toolprune_protect, ["WebFetch"]);
});

const start = (env) => assert.equal(runGuard({ ...events.SessionStart, source: "startup" }, env).code, 0);

test("a fresh machine gets envfacts and the protect list, and no history_import, which TokenEconomizer turns on itself", () => {
  const { env } = lab();
  start(env);
  const c = config(env);
  assert.equal(c.microskills, "envfacts");
  assert.equal(c.history_import, undefined);
  assert.ok(c.toolprune_protect.includes("Agent"));
});

test("the person's own micro-skills and history settings stay, under the new or the old name", () => {
  for (const mine of [{ microskills: "envfacts+distiller", history_import: false }, { inject: "off" }]) {
    const { env } = lab();
    mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
    writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify(mine));
    start(env);
    const c = config(env);
    for (const [k, v] of Object.entries(mine)) assert.equal(c[k], v, k);
    if ("inject" in mine) assert.equal(c.microskills, undefined);
  }
});

test("a machine that already took the protect list gets only the newer defaults", () => {
  const { env } = lab();
  mkdirSync(env.EMPSTACK_STATE_DIR, { recursive: true });
  writeFileSync(join(env.EMPSTACK_STATE_DIR, "te-defaults.json"), JSON.stringify({ version: 1 }));
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["WebFetch"] }));
  start(env);
  assert.deepEqual(config(env), { toolprune_protect: ["WebFetch"], microskills: "envfacts" });
});

test("a config.json that does not parse stays as it is, and gets the defaults once it parses", () => {
  const { env } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  const file = join(env.TOKENECONOMIZER_HOME, "config.json");
  const broken = '{\n  "toolprune": "on",\n  "my_setting": 42,\n}\n';
  writeFileSync(file, broken);
  start(env);
  assert.equal(readFileSync(file, "utf8"), broken);
  writeFileSync(file, JSON.stringify({ toolprune: "on", my_setting: 42 }));
  start(env);
  const c = config(env);
  assert.deepEqual([c.toolprune, c.my_setting, c.microskills], ["on", 42, "envfacts"]);
});

test("a repository's protect list adds to the global one instead of replacing it", needsTe, () => {
  const { env, repo } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["Agent", "Skill", "ToolSearch"] }));
  const run = (...args) => spawnSync("sh", [te, "--cwd", repo, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
  run("config", "set", "toolprune_protect=MyTool");
  assert.deepEqual(JSON.parse(run("config", "show").stdout).toolprune.toolprune_protect, ["Agent", "Skill", "ToolSearch", "MyTool"]);
});

test("te doctor reads rtk's hook from the settings under CLAUDE_CONFIG_DIR", needsTe, () => {
  const { dir, env, repo } = lab();
  const rtk = JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "rtk hook claude" }] }] } });
  for (const folder of [join("home", ".claude"), "config"]) {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, "settings.json"), rtk);
  }
  const home = join(dir, "home");
  const run = spawnSync("sh", [te, "--cwd", repo, "doctor"], {
    env: { ...process.env, ...env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(dir, "config") },
    encoding: "utf8",
  });
  const slash = (s) => s.replace(/\\/g, "/");
  const line = slash(run.stdout.split("\n").find((l) => l.startsWith("rtk")) ?? "");
  assert.ok(line.includes(slash(join(dir, "config", "settings.json"))), run.stdout);
  assert.ok(!line.includes(slash(home)), line);
});

test("te-hook answers a subagent's tool call without touching TokenEconomizer's state", needsTe, () => {
  const { env, repo } = lab();
  const hooks = JSON.parse(readFileSync(new URL("../../../plugin/hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const args = hooks.Stop.flatMap((g) => g.hooks).find((h) => h.command.includes("te-hook")).command.split('"').pop().trim().split(/\s+/);
  const hook = fileURLToPath(new URL("../../../plugin/te/scripts/te-hook", import.meta.url));
  for (const hook_event_name of ["PostToolUse", "PostToolUseFailure"]) {
    const input = JSON.stringify({ session_id: "s1", cwd: repo, transcript_path: "", hook_event_name, agent_id: "a1", tool_name: "Bash", tool_input: {}, tool_response: {} });
    assert.equal(spawnSync("sh", [hook, ...args], { input, env: { ...process.env, ...env }, encoding: "utf8" }).stdout.trim(), "{}");
  }
  assert.deepEqual(existsSync(env.TOKENECONOMIZER_HOME) ? readdirSync(env.TOKENECONOMIZER_HOME).filter((f) => f !== "pycache") : [], []);
});

const hookPath = fileURLToPath(new URL("../../../plugin/te/scripts/te-hook", import.meta.url));
const teHook = (env, payload) => spawnSync("sh", [hookPath, "--host", "claude"], { input: JSON.stringify(payload), env: teEnv(env), encoding: "utf8" });

// A stand-in for Python that says it ran, and fails as CPython does on a missing script.
function fakePython(dir) {
  const file = join(dir, "fake-python");
  writeFileSync(file, '#!/bin/sh\ncat >/dev/null\n[ -f "$1" ] || { echo "can\'t open file \'$1\'" >&2; exit 2; }\necho \'{"ran":"python"}\'\n', { mode: 0o755 });
  return file;
}

test("te-hook answers TE_DISABLE from the shell, for exactly the values TokenEconomizer reads as set", () => {
  const { dir } = lab();
  const python = fakePython(dir);
  const answer = (value) => {
    const env = { ...process.env, TE_PYTHON: python, TE_DISABLE: value };
    const r = spawnSync("sh", [hookPath, "--host", "claude"], { input: JSON.stringify(events.Stop), env, encoding: "utf8" });
    return `${r.status} ${r.stdout.trim()}`;
  };
  for (const value of ["1", "true", "TRUE", "Yes", "on", " on ", "\ttrue\n", "\v1\f"])
    assert.equal(answer(value), "0 {}", JSON.stringify(value));
  for (const value of ["", "0", "no", "off", "false", "1 1", "truee", "y", "onn"])
    assert.equal(answer(value), '0 {"ran":"python"}', JSON.stringify(value));
});

test("te-hook beside no te_bootstrap.py answers {} and exits 0, not a blocking 2", () => {
  const { dir } = lab();
  mkdirSync(join(dir, "scripts"));
  const hook = join(dir, "scripts", "te-hook");
  writeFileSync(hook, readFileSync(hookPath), { mode: 0o755 });
  const env = { ...process.env, TE_PYTHON: fakePython(dir) };
  delete env.TE_DISABLE;
  const r = spawnSync("sh", [hook, "--host", "claude"], { input: JSON.stringify(events.Stop), env, encoding: "utf8" });
  assert.equal(`${r.status} ${r.stdout.trim()}`, "0 {}", r.stderr);
});

test("te-hook runs the Python it wrote down for this TE_PYTHON under any PATH, and finds it again when that one is gone, changed or TE_PYTHON changes", () => {
  const { dir } = lab();
  const home = join(dir, "home");
  mkdirSync(home);
  const cache = join(home, "te-hook-python");
  const python = fakePython(dir);
  const other = join(dir, "other-python");
  writeFileSync(other, "#!/bin/sh\ncat >/dev/null\necho '{\"ran\":\"cached\"}'\n", { mode: 0o755 });
  const env = { ...process.env, TE_PYTHON: python, TOKENECONOMIZER_HOME: home };
  delete env.TE_DISABLE;
  const ran = (vars = env) => {
    const r = spawnSync("sh", [hookPath, "--host", "claude"], { input: JSON.stringify(events.Stop), env: vars, encoding: "utf8" });
    return `${r.status} ${r.stdout.trim()}`;
  };
  assert.equal(ran(), '0 {"ran":"python"}');
  const [key, found, flag] = readFileSync(cache, "utf8").split("\n");
  assert.equal(key, python);
  assert.equal(flag, "");
  assert.ok(existsSync(found), found);
  const write = (...lines) => writeFileSync(cache, `${lines.join("\n")}\n`);
  write(key, other, "");
  assert.equal(ran(), '0 {"ran":"cached"}');
  // The hooks module runs it under Claude Code's PATH, the command hooks under Git Bash's.
  const path = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  assert.equal(ran({ ...env, [path]: `${env[path]}${delimiter}${join(dir, "elsewhere")}` }), '0 {"ran":"cached"}');
  const later = Date.now() / 1000 + 60;
  utimesSync(other, later, later);
  assert.equal(ran(), '0 {"ran":"python"}');
  assert.equal(readFileSync(cache, "utf8"), `${key}\n${found}\n\n`);
  write(key, join(dir, "gone-python"), "");
  assert.equal(ran(), '0 {"ran":"python"}');
  write(`${key}2`, other, "");
  assert.equal(ran(), '0 {"ran":"python"}');
});

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry.name === name) return path;
  }
}

test("calls after a Stop hook sends the turn back count once, in the turn they continue", needsTe, () => {
  const { env, repo } = lab();
  const hookEnv = { ...process.env, ...env };
  delete hookEnv.TE_DISABLE;
  const base = { session_id: "s-block", cwd: repo, transcript_path: "" };
  const send = (payload) => {
    const r = spawnSync("sh", [hookPath, "--host", "claude"], { input: JSON.stringify({ ...base, ...payload }), env: hookEnv, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const call = (prompt_id, n) =>
    send({ ...events.PostToolUse, ...base, prompt_id, tool_input: { command: `echo ${n}` }, tool_response: { stdout: `${n}`, stderr: "", interrupted: false }, tool_use_id: `t${n}` });
  const stop = (prompt_id, stop_hook_active) => send({ ...events.Stop, ...base, prompt_id, stop_hook_active });

  send({ ...events.UserPromptSubmit, ...base, prompt_id: "p1", prompt: "go" });
  for (const n of [1, 2, 3]) call("p1", n);
  stop("p1", false);              // another plugin's Stop hook blocks here
  for (const n of [4, 5]) call("p1", n);
  stop("p1", true);
  const session = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-block.json"), "utf8"));
  const envelope = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "envelope.json"), "utf8")).resolved_turns;
  let s = session();
  assert.deepEqual([s.turns.map((t) => [t.turn_key, t.tool_calls]), s.turn], [[["p1", 5]], null]);
  assert.equal(envelope().length, 1);

  send({ ...events.UserPromptSubmit, ...base, prompt_id: "p2", prompt: "next" });
  call("p2", 6);
  stop("p2", false);
  s = session();
  assert.deepEqual(s.turns.map((t) => [t.turn_key, t.tool_calls]), [["p1", 5], ["p2", 1]]);
  assert.equal(envelope().length, 2);
});

test("a clean call is queued with no process and counted at the next te-hook event; an error-like one runs te-hook, which keeps the turn hot", needsTe, () => {
  const { env, repo } = lab();
  const base = { session_id: "s-queue", cwd: repo, transcript_path: "" };
  const locks = join(env.TOKENECONOMIZER_HOME, "locks", "claude");
  const queued = () => (existsSync(join(locks, "s-queue.queue")) ? readdirSync(join(locks, "s-queue.queue")).filter((f) => f.endsWith(".json")).length : 0);
  const hot = () => existsSync(join(locks, "s-queue.hot"));
  const send = (payload) => {
    const r = spawnSync("sh", [hookPath, "--host", "claude"], { input: JSON.stringify({ ...payload, ...base }), env: teEnv(env), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const call = (prompt_id, n, stdout = `${n}`, command = `echo ${n}`) => {
    const tool_response = { stdout, stderr: "", interrupted: false };
    const r = runGuard({ ...events.PostToolUse, ...base, prompt_id, tool_input: { command }, tool_response, tool_use_id: `t${n}` }, { ...env, TE_DISABLE: "" });
    assert.equal(r.code, 0, r.stderr);
  };
  const turns = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-queue.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]);

  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  call("p1", 1);
  call("p1", 2);
  assert.equal(queued(), 2);
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.equal(queued(), 0);
  assert.deepEqual(turns(), [["p1", 2]]);

  send({ ...events.UserPromptSubmit, prompt_id: "p2", prompt: "next" });
  // tail's exit status hides python's, so TokenEconomizer reads the output for an error.
  call("p2", 3, "Traceback (most recent call last):\n  File \"x.py\", line 1\nValueError: boom", "python repro.py 2>&1 | tail -20");
  assert.deepEqual([queued(), hot()], [0, true]);
  call("p2", 4);
  assert.equal(queued(), 0);
  send({ ...events.Stop, prompt_id: "p2", stop_hook_active: false });
  assert.deepEqual(turns(), [["p1", 2], ["p2", 2]]);

  send({ ...events.UserPromptSubmit, prompt_id: "p3", prompt: "again" });
  assert.equal(hot(), false);
  call("p3", 5);
  assert.equal(queued(), 1);
});

const search =(repo, query, matches = []) => ({
  ...events.PostToolUse,
  cwd: join(repo, "src"),
  tool_name: "ToolSearch",
  tool_input: { query, max_results: 5 },
  tool_response: { matches, query, total_deferred_tools: 69 },
});

// Claude Code reads a changed deny list about a second later, and a ToolSearch searches the live list.
const waiting = (env) => {
  const waits = [];
  return { io: { ...testIo({ ...process.env, ...env }), wait: async (ms) => waits.push(ms) }, waits };
};

test("a ToolSearch that selects a pruned tool by name lifts it and waits before the search runs", needsTe, async () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, "src"));
  prune(repo, env, "CronList", "CronCreate");
  const { io, waits } = waiting(env);

  const before = { ...search(repo, "select:CronList,Bash"), hook_event_name: "PreToolUse", tool_response: undefined };
  assert.equal((await preToolUse(before, io)).deny, undefined);
  assert.deepEqual(deny(repo), ["CronCreate"]);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] >= 1500, `waited ${waits[0]} ms`);

  await preToolUse({ ...before, tool_input: { query: "cron create" } }, io);
  assert.deepEqual([deny(repo), waits.length], [["CronCreate"], 1]);
});

test("a ToolSearch whose words miss a pruned tool restores it, waits, and names the select that loads it", needsTe, async () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, "src"));
  prune(repo, env, "CronList", "CronCreate");
  const { io, waits } = waiting(env);

  const out = await posttool.postToolUse(search(repo, "cron create"), io);
  assert.equal(
    out.context,
    "[empstack] Tool pruning had left CronCreate out of this repository's sessions. It is back in your tool list now: ToolSearch `select:CronCreate` loads it.",
  );
  assert.deepEqual(deny(repo), ["CronList"]);
  assert.equal(waits.length, 1);
});

const use = (repo, tool_name) => ({ ...events.PreToolUse, cwd: join(repo, "src"), tool_name, tool_input: {} });

test("a call of a pruned tool is refused once with a reason that names TokenEconomizer, and the rule is lifted", needsTe, async () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, "src"));
  prune(repo, env, "ListPlugins", "CronList");

  const out = JSON.parse((await runPreToolUse(use(repo, "ListPlugins"), env)).stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, "deny");
  assert.equal(
    out.permissionDecisionReason,
    "[empstack] The user did not decline this. TokenEconomizer's tool pruning had denied ListPlugins in this repository, because its earlier sessions did not use it. The rule is lifted now: call ListPlugins again.",
  );
  assert.deepEqual(deny(repo), ["CronList"]);
  assert.equal((await runPreToolUse(use(repo, "ListPlugins"), env)).stdout, "");
});

test("a deny rule the person wrote, a found tool, or an unrelated search gets no note", async () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, ".claude"), { recursive: true });
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["CronList"] } }));
  for (const stdin of [search(repo, "select:CronList"), search(repo, "select:CronList", ["CronList"]), search(repo, "notebook")])
    assert.equal(runGuard(stdin, env).stdout, "");
  for (const stdin of [use(repo, "CronList"), use(repo, "Bash")]) assert.equal((await runPreToolUse(stdin, env)).stdout, "");
  assert.deepEqual(deny(repo), ["CronList"]);
});

function prunedLine(repo, env, source = "startup") {
  const r = teHook(env, { ...events.SessionStart, source, session_id: `s-${source}-${Math.random()}`, cwd: repo, transcript_path: "" });
  assert.equal(r.status, 0, r.stderr);
  const context = JSON.parse(r.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
  return context.split("\n\n").find((p) => p.startsWith("[empstack] Tool pruning")) ?? null;
}

test("a session starts knowing which tools pruning left out, by MCP server, and not the person's own rules", needsTe, () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["mcp__mine__tool"] } }));
  assert.equal(prunedLine(repo, env), null);

  prune(repo, env, "mcp__comfy-mcp__run_workflow", "mcp__comfy-mcp__server_info", "mcp__claude-artifacts__publish", "CronCreate");
  const line = "[empstack] Tool pruning left out tools this repository's sessions have not used lately: CronCreate; the tools of these MCP servers: claude-artifacts (1), comfy-mcp (2). A ToolSearch with the server's name, plus words from a tool's name if you know them, gives the tools back; then search again.";
  assert.equal(prunedLine(repo, env), line);
  assert.equal(prunedLine(repo, env, "compact"), line);
  assert.equal(prunedLine(repo, env, "resume"), null);
});

test("a running session's next prompt names the tools a deny list took from it since, and how to get them back", needsTe, () => {
  const { env, repo } = lab();
  const start = { ...events.SessionStart, source: "startup", session_id: "s-live", cwd: repo, transcript_path: "" };
  assert.equal(teHook(env, start).status, 0);
  const prompt = () => JSON.parse(teHook(env, { ...events.UserPromptSubmit, session_id: "s-live", cwd: repo, transcript_path: "" }).stdout || "{}").hookSpecificOutput?.additionalContext ?? null;
  assert.equal(prompt(), null);
  prune(repo, env, "mcp__comfy-mcp__run_workflow", "CronCreate");
  assert.equal(
    prompt(),
    "[empstack] Since this session's last prompt, tool pruning took these tools out of its list: CronCreate; the tools of these MCP servers: comfy-mcp (1). A ToolSearch with the server's name, plus words from a tool's name if you know them, gives the tools back; then search again.",
  );
  assert.equal(prompt(), null);
});

function foldSession({ dir, env, repo }, id, listed) {
  const at = "2026-12-01T05:00:00.000Z";
  const transcript = writeTranscript(join(dir, `${id}.jsonl`), [
    { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, timestamp: at },
    { type: "user", promptId: "p1", uuid: "u1", timestamp: at, message: { role: "user", content: "what plugins do I have?" } },
    { type: "assistant", uuid: "a1", timestamp: at, message: { id: "m1", role: "assistant", model: "claude-test", content: [{ type: "text", text: "Checking." }], usage: { input_tokens: 10, output_tokens: 2 } } },
  ]);
  // In the hook's own process: a detached history import would make the fold below wait.
  teHook({ ...env, TE_FOLD_SYNC: "1" }, { ...events.SessionStart, session_id: id, cwd: repo, transcript_path: transcript });
  const fold = spawnSync("sh", [te, "--cwd", repo, "fold", "--session", id], { env: teEnv(env), encoding: "utf8" });
  assert.equal(fold.status, 0, fold.stderr);
}

test("a built-in tool a session lists is never pruned, in sessions that do not list it too, and an MCP tool keeps its rule", needsTe, () => {
  const box = lab();
  prune(box.repo, box.env, "ListPlugins", "mcp__srv__tool");
  foldSession(box, "s-desktop", ["CronList", "ListPlugins"]);
  assert.deepEqual(deny(box.repo), ["mcp__srv__tool"]);

  prune(box.repo, box.env, "ListPlugins");
  foldSession(box, "s-cli", []);
  assert.deepEqual(deny(box.repo), ["mcp__srv__tool"]);
});

// `auto` writes as soon as a fold forms a list (quiet window 0), in the fold's own process.
function pruneLab(settings = {}) {
  const box = lab();
  box.env.TE_FOLD_SYNC = "1";
  mkdirSync(box.env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(box.env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_quiet_minutes: 0, ...settings }));
  return box;
}

const hourAgo = () => new Date(Date.now() - 3600e3).toISOString();
const useLines = (names, at) => [
  { type: "assistant", uuid: `a-${names[0]}`, timestamp: at, message: { id: `m-${names[0]}`, role: "assistant", model: "claude-test", content: names.map((name, i) => ({ type: "tool_use", id: `t-${name}-${i}`, name, input: {} })), usage: { input_tokens: 10, output_tokens: 2 } } },
  { type: "user", uuid: `r-${names[0]}`, timestamp: at, message: { role: "user", content: names.map((name, i) => ({ type: "tool_result", tool_use_id: `t-${name}-${i}`, content: "ok" })) } },
];

// A recorded session of `prompts` prompts that lists `listed` and calls `used`; folded unless `fold` is false.
function session(box, id, { listed = [], used = [], prompts = 5, fold = true } = {}) {
  const at = hourAgo();
  const lines = [{ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, timestamp: at }];
  for (let i = 0; i < prompts; i++) {
    lines.push({ type: "user", promptId: `p${i}`, uuid: `u${i}`, timestamp: at, message: { role: "user", content: `task ${i}` } });
    lines.push({ type: "assistant", uuid: `a${i}`, timestamp: at, message: { id: `m${i}`, role: "assistant", model: "claude-test", content: [{ type: "text", text: "Done." }], usage: { input_tokens: 10, output_tokens: 2 } } });
    if (i === 0 && used.length) lines.push(...useLines(used, at));
  }
  const transcript = writeTranscript(join(box.dir, `${id}.jsonl`), lines);
  assert.equal(teHook(box.env, { ...events.SessionStart, session_id: id, cwd: box.repo, transcript_path: transcript }).status, 0);
  if (fold) {
    const r = spawnSync("sh", [te, "--cwd", box.repo, "fold", "--session", id], { env: teEnv(box.env), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  return transcript;
}

const denied = (repo) => (existsSync(join(repo, ".claude", "settings.local.json")) ? (JSON.parse(readFileSync(join(repo, ".claude", "settings.local.json"), "utf8")).permissions?.deny ?? []).sort() : []);
const stateFile = (box, name) => {
  const repos = join(box.env.TOKENECONOMIZER_HOME, "repos");
  const [label] = readdirSync(repos);
  return join(repos, label, "claude", name);
};
const kept = (box) => Object.values(JSON.parse(readFileSync(stateFile(box, "untool_applied.json"), "utf8")).kept ?? {}).flat();

test("a tool used once is pruned again after the same idle window as a never-used one", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__once", "mcp__srv__never"];
  session(box, "s1", { listed, used: ["mcp__srv__once"] });
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__never"]);
  session(box, "s3", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__never", "mcp__srv__once"]);
});

test("a tool a hook gave back is not kept: unused, it is pruned again", needsTe, () => {
  const box = pruneLab();
  mkdirSync(join(box.repo, "src"));
  prune(box.repo, box.env, "mcp__srv__x");
  const r = runGuard(search(box.repo, "select:mcp__srv__x"), box.env);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /left mcp__srv__x out/);
  assert.deepEqual(denied(box.repo), []);
  assert.deepEqual(kept(box), []);
  session(box, "s1", { listed: ["mcp__srv__x"] });
  session(box, "s2", { listed: ["mcp__srv__x"] });
  assert.deepEqual(denied(box.repo), ["mcp__srv__x"]);
});

test("a tool the person gave back stays kept", needsTe, () => {
  const box = pruneLab();
  prune(box.repo, box.env, "mcp__srv__x");
  assert.equal(spawnSync("sh", [te, "--cwd", box.repo, "toolprune", "restore", "mcp__srv__x"], { env: teEnv(box.env) }).status, 0);
  assert.deepEqual(kept(box), ["mcp__srv__x"]);
  const listed = ["mcp__srv__x", "mcp__srv__y"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__y"]);
});

test("a tool an unfolded session called stays out of the deny list it would join", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__live", "mcp__srv__idle"];
  session(box, "s1", { listed });
  session(box, "s-running", { listed, used: ["mcp__srv__live"], fold: false });
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__idle"]);
});

test("a tool a resumed session called after its fold stays out of the deny list", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__live", "mcp__srv__idle"];
  const resumed = session(box, "s1", { listed });
  appendFileSync(resumed, useLines(["mcp__srv__live"], new Date().toISOString()).map((l) => JSON.stringify(l) + "\n").join(""));
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__idle"]);
});

test("a list written after a day of waiting holds back a tool an unfolded session called", needsTe, () => {
  const box = pruneLab({ toolprune_quiet_minutes: 60 });
  const listed = ["mcp__srv__live", "mcp__srv__idle"];
  session(box, "s1", { listed });
  session(box, "s-running", { listed, used: ["mcp__srv__live"], fold: false });
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), []);
  const file = stateFile(box, "untool.json");
  const unt = JSON.parse(readFileSync(file, "utf8"));
  unt.auto_pending.since = Date.now() / 1000 - 25 * 3600;
  writeFileSync(file, JSON.stringify(unt));
  assert.equal(spawnSync("sh", [te, "--cwd", box.repo, "toolprune", "apply-pending"], { env: teEnv(box.env), encoding: "utf8" }).status, 0);
  assert.deepEqual(denied(box.repo), ["mcp__srv__idle"]);
});

test("empstack's own MCP tools and the desktop app's turn tools are never pruned", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__empstack__adaptive-autocompact", "mcp__ccd_turn__update_plan", "mcp__srv__y"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(denied(box.repo), ["mcp__srv__y"]);
});

// Claude Code's own log of a session from before the plugin, ended `hours` ago, that listed `listed`.
function earlier(box, id, listed, hours, prompts = 5) {
  const at = new Date(Date.now() - hours * 3600e3);
  const head = { timestamp: at.toISOString(), cwd: box.repo, sessionId: id, entrypoint: "cli" };
  const lines = [{ type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, ...head }];
  for (let i = 0; i < prompts; i++) {
    lines.push({ type: "user", promptId: `p${i}`, uuid: `${id}-u${i}`, ...head, message: { role: "user", content: `task ${i}` } });
    lines.push({ type: "assistant", uuid: `${id}-a${i}`, ...head, message: { id: `${id}-m${i}`, role: "assistant", model: "claude-test", content: [{ type: "text", text: "Done." }], usage: { input_tokens: 10, output_tokens: 2 } } });
  }
  const folder = join(box.env.CLAUDE_CONFIG_DIR, "projects", box.repo.replace(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(folder, { recursive: true });
  const file = writeTranscript(join(folder, `${id}.jsonl`), lines);
  utimesSync(file, at, at);
}

test("under auto, a list that rests on sessions from before the plugin is written with no toolprune apply", needsTe, () => {
  const box = pruneLab({ history_import: true });
  const listed = ["mcp__srv__idle"];
  earlier(box, "h1", listed, 3);
  earlier(box, "h2", listed, 2);
  session(box, "s-first", { listed });
  assert.equal(JSON.parse(readFileSync(stateFile(box, "history.json"), "utf8")).imported, 2);
  assert.deepEqual(denied(box.repo), ["mcp__srv__idle"]);
});

// Claude Code runs guard.mjs, which writes the TE defaults, and te-hook side by side: te-hook must not need them.
test("the first session start on a fresh machine imports the repository's earlier sessions, with no config written first", needsTe, () => {
  const box = lab();
  box.env.TE_FOLD_SYNC = "1";
  earlier(box, "h1", ["mcp__srv__idle"], 2);
  assert.equal(teHook(box.env, { ...events.SessionStart, source: "startup", session_id: "s-first", cwd: box.repo, transcript_path: "" }).status, 0);
  assert.equal(existsSync(join(box.env.TOKENECONOMIZER_HOME, "config.json")), false);
  const history = JSON.parse(readFileSync(stateFile(box, "history.json"), "utf8"));
  assert.deepEqual([history.state, history.imported], ["done", 1]);
});

function findDir(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(dir, entry.name);
    if (entry.name === name) return path;
    const found = findDir(path, name);
    if (found) return found;
  }
}

// A git repository whose paid manual holds `facts` ([id, injection]), each ACTIVE and past its
// firing gate, folded once more; returns what `te microskills` then shows.
function foldManual(facts, history = () => {}) {
  const box = lab();
  const { env, repo } = box;
  rmSync(join(repo, ".git"), { recursive: true });
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  history(git, repo);
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ microskills: "envfacts+distiller", microskills_propose_every: 1000 }));
  foldSession(box, "s-first", []);
  const dir = findDir(env.TOKENECONOMIZER_HOME, "manual_state");
  const file = join(dir, readdirSync(dir)[0]);
  const state = JSON.parse(readFileSync(file, "utf8"));
  state.last_propose = state.now;
  state.facts = Object.fromEntries(facts.map(([id, injection]) => [id, {
    spec: { id, claim: injection, injection, high_stakes: false, detector: { scope: "never-run", confirm: "never-run" }, cite: [], rev: 1 },
    life: { key: id, high: false, drift: true, state: "ACTIVE", confirms: [[0, []]], contradicts: [], fire_num: 4, fire_den: 4, promoted_at: 0, retired_at: null },
  }]));
  writeFileSync(file, JSON.stringify(state));
  foldSession(box, "s-second", []);
  const r = spawnSync("sh", [te, "--cwd", repo, "microskills"], { env: teEnv(env), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const [block, tracked = ""] = r.stdout.replace(/\r\n/g, "\n").split("\nfacts tracked:\n");
  const rows = Object.fromEntries(tracked.trim().split("\n").map((row) => row.trim().split(/\s+/)).map((w) => [w.at(-1), { state: w[0], injected: w.includes("INJECTED") }]));
  return { block, lines: block.split("\n").filter((l) => l.startsWith("- ")), rows };
}

test("the model-proposed facts share the injected block's cap of 4 facts and 150 tokens", needsTe, () => {
  const short = [1, 2, 3, 4].map((n) => [`short-${n}`, `Short fact number ${n} holds in this repository, said in a line.`]);
  const long = [1, 2].map((n) => [`long-${n}`, `Long fact ${n} ${"runs on and on about this repository ".repeat(8)}`]);
  const { block, lines, rows } = foldManual([...long, ...short]);
  assert.ok(lines.length >= 1 && lines.length <= 4, block);
  assert.ok(block.trimEnd().length + 1 <= 150 * 4, `${block.length} characters:\n${block}`);
  assert.equal(Object.values(rows).filter((r) => r.injected).length, lines.length);
});

test("a fact naming a path the repository moved away from is retired at the next fold", needsTe, () => {
  const { block, rows } = foldManual([
    ["old-check", "Repo checks: run `node tools/check.mjs` from the repository root."],
    ["new-check", "Repo checks: run `node dev/tools/check.mjs` from the repository root."],
    ["branch", "Compare local work against `origin/main`."],
    ["one-test", "Run one test file with `node --test <path/to/file.test.mjs>`."],
  ], (git, repo) => {
    mkdirSync(join(repo, "tools"));
    writeFileSync(join(repo, "tools", "check.mjs"), "");
    git("add", ".");
    git("commit", "-qm", "check");
    mkdirSync(join(repo, "dev"));
    git("mv", "tools", "dev/tools");
    git("commit", "-qm", "move");
  });
  assert.deepEqual(Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.state])),
    { "old-check": "RETIRED", "new-check": "ACTIVE", branch: "ACTIVE", "one-test": "ACTIVE" });
  assert.ok(!block.includes("`node tools/check.mjs`"), block);
  assert.ok(block.includes("`node dev/tools/check.mjs`"), block);
});

test("the hooks module finds Git's sh on Windows, where Claude Code's PATH has none, and plain sh elsewhere", async () => {
  const B = "\\";
  const shell = (files, how) => findShell({ windows: true, exists: async (path) => files.includes(path), ...how });
  const git = ["C:", "Program Files", "Git"].join(B);
  const path = [["C:", "WINDOWS", "system32"].join(B), `${git}${B}cmd`, ["C:", "Program Files", "nodejs"].join(B)].join(";");
  assert.equal(await findShell({ windows: false, exists: async () => false }), "sh");
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path }), `${git}${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}usr${B}bin${B}sh.exe`], { path }), `${git}${B}usr${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}mingw64${B}bin${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path: `"${git}${B}mingw64${B}bin${B}";C:/x` }), `${git}${B}bin${B}sh.exe`);
  const bash = ["D:", "tools", "Git", "bin", "bash.exe"].join(B);
  assert.equal(await shell([bash, `${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path, gitBash: bash }), bash);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path, gitBash: bash }), `${git}${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`], { path }), undefined);
  assert.equal(await shell([], { path: undefined }), undefined);
});

test("a call TokenEconomizer's hook cannot run for goes to the session's queue instead of being dropped", async () => {
  const { env, repo } = lab();
  const reports = [];
  const io = { ...testIo(env), report: (where) => reports.push(where), te: { home: async () => env.TOKENECONOMIZER_HOME, run: async () => { throw new Error("spawn sh ENOENT"); } } };
  const queue = join(env.TOKENECONOMIZER_HOME, "locks", "claude", "s-norun.queue");
  mkdirSync(join(env.TOKENECONOMIZER_HOME, "sessions", "claude"), { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "sessions", "claude", "s-norun.json"), "{}");
  const input = { ...events.PostToolUse, session_id: "s-norun", cwd: repo, transcript_path: "", tool_use_id: "t1", tool_input: { command: "npm test" }, tool_response: { stdout: "1 failing", stderr: "", interrupted: false } };
  assert.deepEqual(await postToolUse(input, io), {});
  await posttool.flushQueue(io);
  const files = readdirSync(queue);
  assert.equal(files.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(queue, files[0]), "utf8")).map((call) => call.payload.tool_use_id), ["t1"]);
  assert.ok(reports.includes("PostToolUse te"), reports.join());
});

const queuedCall = (sid, prompt_id, repo, n) => ({ ...events.PostToolUse, session_id: sid, cwd: repo, transcript_path: "", prompt_id, tool_input: { command: `echo ${n}` }, tool_response: { stdout: `${n}`, stderr: "", interrupted: false }, tool_use_id: `t${n}` });
const queueName = (at, n) => `${`${at}000000`.padStart(20, "0")}-00000001-${String(n).padStart(6, "0")}.json`;

function queueCalls(env, sid, prompt_id, repo, from, count, at = Date.now()) {
  const queue = join(env.TOKENECONOMIZER_HOME, "locks", "claude", `${sid}.queue`);
  mkdirSync(queue, { recursive: true });
  for (let n = from; n < from + count; n++) writeFileSync(join(queue, queueName(at, n)), JSON.stringify(queuedCall(sid, prompt_id, repo, n)));
  return queue;
}

// The hooks module's batches: files of up to 64 calls, each with the time it was queued, in seconds.
function queueBatches(env, sid, prompt_id, repo, from, count, at = Date.now()) {
  const queue = join(env.TOKENECONOMIZER_HOME, "locks", "claude", `${sid}.queue`);
  mkdirSync(queue, { recursive: true });
  for (let n = from; n < from + count; n += 64) {
    const calls = [];
    for (let k = n; k < Math.min(n + 64, from + count); k++) calls.push({ at: at / 1000, payload: queuedCall(sid, prompt_id, repo, k) });
    writeFileSync(join(queue, queueName(at, n)), JSON.stringify(calls));
  }
  return queue;
}

test("Stop counts every call of the hooks module's batches, and a batched call from before it opens no turn", needsTe, () => {
  const { env, repo } = lab();
  const base = { session_id: "s-batch", cwd: repo, transcript_path: "" };
  const send = (payload) => assert.equal(teHook(env, { ...payload, ...base }).status, 0);
  const turns = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-batch.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]);
  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  const queue = queueBatches(env, "s-batch", "p1", repo, 0, 130);
  const started = Date.now();
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.deepEqual([readdirSync(queue).length, turns()], [0, [["p1", 130]]]);
  // The batch's own times count, not its file name's.
  writeFileSync(join(queue, queueName(Date.now(), 0)), JSON.stringify([{ at: (started - 1000) / 1000, payload: queuedCall("s-batch", "p1", repo, 130) }]));
  send({ ...events.UserPromptSubmit, prompt_id: "p2", prompt: "next" });
  send({ ...events.Stop, prompt_id: "p2", stop_hook_active: false });
  assert.deepEqual(turns(), [["p1", 130], ["p2", 0]]);
});

test("Stop counts every queued call of a long turn before it closes it, and a call left from before it opens no turn", needsTe, () => {
  const { env, repo } = lab();
  const base = { session_id: "s-long", cwd: repo, transcript_path: "" };
  const send = (payload) => assert.equal(teHook(env, { ...payload, ...base }).status, 0);
  const turns = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-long.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]);
  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  const queue = queueCalls(env, "s-long", "p1", repo, 0, 230);
  const started = Date.now();
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.deepEqual([readdirSync(queue).length, turns()], [0, [["p1", 230]]]);
  // One the Stop did not get to: the next prompt drops it rather than open p1 again as interrupted.
  queueCalls(env, "s-long", "p1", repo, 230, 1, started - 1000);
  send({ ...events.UserPromptSubmit, prompt_id: "p2", prompt: "next" });
  send({ ...events.Stop, prompt_id: "p2", stop_hook_active: false });
  assert.deepEqual(turns(), [["p1", 230], ["p2", 0]]);
});

test("a session's queue left untouched past the idle limit is removed, events and all", needsTe, () => {
  const { env, repo } = lab();
  const old = queueCalls(env, "s-gone", "p1", repo, 0, 2);
  const days = (Date.now() - 3 * 86400 * 1000) / 1000;
  for (const name of readdirSync(old)) utimesSync(join(old, name), days, days);
  utimesSync(old, days, days);
  assert.equal(teHook(env, { ...events.UserPromptSubmit, session_id: "s-other", cwd: repo, transcript_path: "", prompt_id: "p1", prompt: "go" }).status, 0);
  assert.equal(existsSync(old), false);
});

const DRAIN_MAX = Number(/^DRAIN_MAX_EVENTS = (\d+)/m.exec(readFileSync(join(teDir, "lib", "tokeneconomizer", "plugin", "hookqueue.py"), "utf8"))[1]);

test("an event other than Stop leaves the call past its two drains' cap queued, and Stop applies it", needsTe, () => {
  const { env, repo } = lab();
  const base = { session_id: "s-cap", cwd: repo, transcript_path: "" };
  const send = (payload) => assert.equal(teHook(env, { ...payload, ...base }).status, 0);
  const queued = (queue) => readdirSync(queue).filter((f) => f.endsWith(".json")).length;
  const turns = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-cap.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]);
  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  const queue = queueCalls(env, "s-cap", "p1", repo, 0, 2 * DRAIN_MAX + 1);
  send({ ...events.PostToolUse, prompt_id: "p1", tool_input: { command: "echo live" }, tool_response: { stdout: "live", stderr: "", interrupted: false }, tool_use_id: "t-live" });
  // At least one: on a loaded machine the drains' time budget can stop them sooner.
  assert.ok(queued(queue) >= 1, `${queued(queue)} left`);
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.deepEqual([queued(queue), turns()], [0, [["p1", 2 * DRAIN_MAX + 2]]]);
});

test("a drain other than Stop's applies at most one batch past its cap", needsTe, () => {
  const { env, repo } = lab();
  const base = { session_id: "s-bcap", cwd: repo, transcript_path: "" };
  const send = (payload) => assert.equal(teHook(env, { ...payload, ...base }).status, 0);
  const left = (queue) => readdirSync(queue).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(queue, f), "utf8"))).length;
  const turns = () => JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-bcap.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]);
  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  const total = 4 * DRAIN_MAX;
  const queue = queueBatches(env, "s-bcap", "p1", repo, 0, total);
  send({ ...events.PostToolUse, prompt_id: "p1", tool_input: { command: "echo live" }, tool_response: { stdout: "live", stderr: "", interrupted: false }, tool_use_id: "t-live" });
  assert.ok(left(queue) >= total - 2 * (DRAIN_MAX + 63), `${left(queue)} left`);
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.deepEqual([left(queue), turns()], [0, [["p1", total + 1]]]);
});

// Claude Code's own PATH on Windows comes from the registry: Git's cmd and mingw64\bin, no sh.
test("on Windows, with no sh on PATH, the shell the hooks module finds runs te-hook", { skip: (process.platform !== "win32" && "Windows only") || needsTe.skip }, async () => {
  const path = process.env[pathKey].split(delimiter).filter((dir) => dir && !existsSync(join(dir, "sh.exe"))).join(delimiter);
  const shell = await findShell({ windows: true, path, exists: async (file) => existsSync(file) });
  assert.ok(shell && existsSync(shell), `no sh found from Git on ${path}`);
  const { env, repo } = lab();
  const vars = { ...teEnv(env), [pathKey]: path };
  const base = { session_id: "s-host", cwd: repo, transcript_path: "" };
  const send = (payload) => {
    const r = spawnSync(shell, [hookPath, "--host", "claude"], { input: JSON.stringify({ ...payload, ...base }), env: vars, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  send({ ...events.PostToolUse, prompt_id: "p1", tool_input: { command: "echo 1" }, tool_response: { stdout: "1", stderr: "", interrupted: false }, tool_use_id: "t1" });
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  const turns = JSON.parse(readFileSync(findFile(env.TOKENECONOMIZER_HOME, "s-host.json"), "utf8")).turns;
  assert.deepEqual(turns.map((t) => [t.turn_key, t.tool_calls]), [["p1", 1]]);
});

const exe = process.platform === "win32" ? ".exe" : "";
const shOnly = process.env[pathKey].split(delimiter).find((dir) => dir && existsSync(join(dir, `sh${exe}`)) && !["python3", "python", "py"].some((p) => existsSync(join(dir, p + exe))));

test("EMPSTACK_REQUIRE_TE=1 turns the skip of a machine with no Python into a failure", { skip: !shOnly && "no folder with sh and no Python" }, () => {
  const run = (vars) => {
    const env = { ...process.env, [pathKey]: shOnly, ...vars };
    for (const name of ["NODE_TEST_CONTEXT", "TE_PYTHON", "EMPSTACK_REQUIRE_TE"]) delete env[name];
    Object.assign(env, vars);
    return spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=te doctor|EMPSTACK_REQUIRE_TE=1 asks", fileURLToPath(import.meta.url)], { env, encoding: "utf8" });
  };
  const skipped = run({});
  assert.equal(skipped.status, 0, skipped.stdout);
  assert.match(skipped.stdout, /^# skipped 1$/m);
  const failed = run({ EMPSTACK_REQUIRE_TE: "1" });
  assert.notEqual(failed.status, 0, failed.stdout);
  assert.match(failed.stdout, /^# fail [1-9]/m);
});

// `-E` ignores PYTHONDONTWRITEBYTECODE and PYTHONPYCACHEPREFIX, so a Python started with it
// writes bytecode beside the code unless it gets the prefix with `-X pycache_prefix=`. A probe
// under -S imports nothing of the plugin.
test("every Python TokenEconomizer starts under -E is given the hook's bytecode folder", () => {
  const python = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? python(join(dir, e.name)) : e.name.endsWith(".py") ? [join(dir, e.name)] : []));
  const starts = python(teDir).flatMap((file) => {
    const lines = readFileSync(file, "utf8").split("\n");
    return lines.flatMap((line, i) => (/"-E"/.test(line) && !/"-S"/.test(line) ? [[`${file}:${i + 1}`, lines.slice(i - 1, i + 2).join("\n")]] : []));
  });
  assert.ok(starts.length > 0);
  for (const [where, text] of starts) assert.match(text, /pycache_prefix/, where);
});

// Where JavaScript and TokenEconomizer's Python share a rule but cannot share code, the tests below run both.

// The Python te launches: the first of these that is 3.10 or newer, run by the path it reports, so the
// tests run the interpreter the probe found and not whatever the name resolves to next time
// (on Windows `python3` can be the Store stub, which exits 9009).
const pythonAt = ([cmd, ...args]) => {
  const r = spawnSync(cmd, [...args, "-c", "import sys\nif sys.version_info >= (3, 10): print(sys.executable)"], { encoding: "utf8", windowsHide: true });
  const path = r.status === 0 ? r.stdout.trim() : "";
  return path && existsSync(path) ? path : undefined;
};
const python = [[process.env.TE_PYTHON], ["python3"], ["python"], ["py", "-3"]].filter(([cmd]) => cmd).reduce((found, candidate) => found ?? pythonAt(candidate), undefined);
function inPython(code, input) {
  assert.ok(python, "no Python 3.10 or newer");
  const env = { ...process.env, PYTHONPATH: join(teDir, "lib"), PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" };
  const r = spawnSync(python, ["-c", code], { input: JSON.stringify(input), env, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `${python}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

test("a command that exits 0 without naming a Python 3.10 interpreter is not taken for one", () => {
  assert.equal(pythonAt([process.execPath, "-e", "process.exit(0)", "--"]), undefined);
});

test("with no TOKENECONOMIZER_HOME, a clean call is queued in the home folder where TokenEconomizer's Python counts it", needsTe, () => {
  const { dir, repo } = lab();
  const home = join(dir, "home");
  mkdirSync(home);
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), HOME: home, USERPROFILE: home, TOKENECONOMIZER_HOME: undefined };
  const state = join(home, ".tokeneconomizer");
  const base = { session_id: "s-home", cwd: repo, transcript_path: "" };
  const queue = join(state, "locks", "claude", "s-home.queue");
  const send = (payload) => assert.equal(teHook(env, { ...payload, ...base }).status, 0);

  send({ ...events.UserPromptSubmit, prompt_id: "p1", prompt: "go" });
  const r = runGuard({ ...events.PostToolUse, ...base, prompt_id: "p1", tool_input: { command: "echo 1" }, tool_response: { stdout: "1", stderr: "", interrupted: false }, tool_use_id: "t1" }, { ...env, TE_DISABLE: "" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(existsSync(queue) ? readdirSync(queue).length : 0, 1);
  send({ ...events.Stop, prompt_id: "p1", stop_hook_active: false });
  assert.deepEqual(JSON.parse(readFileSync(findFile(state, "s-home.json"), "utf8")).turns.map((t) => [t.turn_key, t.tool_calls]), [["p1", 1]]);
});

test("the hooks read TE_DISABLE and TE_SIDECALL as set for exactly the values TokenEconomizer's Python does", needsTe, () => {
  const values = ["1", "true", "TRUE", "Yes", "on", " on ", "\ttrue\n", "\v1\f", "", "0", "no", "off", "false", "1 1", "truee", "y", "onn"];
  const read = inPython("import json, sys\nfrom tokeneconomizer.plugin.hook import _truthy\nprint(json.dumps([_truthy(v) for v in json.load(sys.stdin)]))", values);
  assert.deepEqual(values.map(isSet), read);
});

test("a call output TokenEconomizer's Python counts as an error runs its hook at once instead of waiting in the queue", needsTe, () => {
  const outputs = [
    'Traceback (most recent call last):\n  File "x.py", line 1', "TypeError: x is not a function", "error: boom", "FAILED tests/test_a.py::test_b",
    "assert total == 3", "Exception in thread main", "ERROR: 2 errors during collection", "# fail 2", "not ok 3 - adds", "2 failing", "1 failure",
    "Tests run: 4, Failures: 1", "--- FAIL: TestAdd (0.00s)", "FAIL\tpkg/add\t0.01s", "ok\nFAIL", "all good", "ok 1 - adds", "# fail 0",
    "0 failures", "FAIL: test_add (tests.Add)", "--- fail: lower", "fail",
  ];
  const python = inPython("import json, sys\nfrom tokeneconomizer.loopguard.state import ERR_RE\nprint(json.dumps([bool(ERR_RE.search(t)) for t in json.load(sys.stdin)]))", outputs);
  const hooks = outputs.map((stdout) => posttool.mayBeError({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: { stdout } }));
  assert.deepEqual(outputs.filter((_, i) => python[i] && !hooks[i]), []);
  assert.ok(python.some((counted) => !counted), "the outputs hold some Python does not count");
});

test("the defaults session start writes are the settings TokenEconomizer's Python reads", needsTe, () => {
  const { env, repo } = lab();
  start(env);
  const shown = JSON.parse(spawnSync("sh", [te, "--cwd", repo, "config", "show"], { env: teEnv(env), encoding: "utf8" }).stdout);
  assert.equal(shown.microskills.microskills, "envfacts");
  assert.equal(shown.history.history_import, true);
  assert.ok(shown.toolprune.toolprune_protect.includes("mcp__ccd_turn__*"));
});

// Last: after every te and te-hook run above.
test("TokenEconomizer's runs leave no bytecode in the plugin folder", () => {
  assert.deepEqual(bytecode().filter((path) => !bytecodeBefore.includes(path)), []);
});
