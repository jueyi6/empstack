import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard, writeTranscript } from "./run.mjs";

const te = fileURLToPath(new URL("../../te/scripts/te", import.meta.url));
const hasTe = spawnSync("sh", [te, "--help"], { encoding: "utf8" }).status === 0;

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-te-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: join(dir, "te") };
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  return { dir, env, repo };
}

const config = (env) => JSON.parse(readFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), "utf8"));
const deny = (repo) => JSON.parse(readFileSync(join(repo, ".claude", "settings.local.json"), "utf8")).permissions.deny;

// TokenEconomizer's environment in a test, without a TE_DISABLE the shell may have set.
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

test("a fresh machine gets envfacts, history import and the protect list", () => {
  const { env } = lab();
  start(env);
  const c = config(env);
  assert.equal(c.microskills, "envfacts");
  assert.equal(c.history_import, "on");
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
  assert.deepEqual(config(env), { toolprune_protect: ["WebFetch"], microskills: "envfacts", history_import: "on" });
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
  assert.deepEqual([c.toolprune, c.my_setting, c.history_import], ["on", 42, "on"]);
});

test("a repository's protect list adds to the global one instead of replacing it", { skip: !hasTe && "needs python 3.10+" }, () => {
  const { env, repo } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["Agent", "Skill", "ToolSearch"] }));
  const run = (...args) => spawnSync("sh", [te, "--cwd", repo, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
  run("config", "set", "toolprune_protect=MyTool");
  assert.deepEqual(JSON.parse(run("config", "show").stdout).toolprune.toolprune_protect, ["Agent", "Skill", "ToolSearch", "MyTool"]);
});

test("te doctor reads rtk's hook from the settings under CLAUDE_CONFIG_DIR", { skip: !hasTe && "needs python 3.10+" }, () => {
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

test("te-hook answers a subagent's tool call without touching TokenEconomizer's state", { skip: !hasTe && "needs python 3.10+" }, () => {
  const { env, repo } = lab();
  const hooks = JSON.parse(readFileSync(new URL("../hooks.json", import.meta.url), "utf8")).hooks;
  const args = hooks.PostToolUse.flatMap((g) => g.hooks).find((h) => h.command.includes("te-hook")).command.split('"').pop().trim().split(/\s+/);
  const hook = fileURLToPath(new URL("../../te/scripts/te-hook", import.meta.url));
  for (const hook_event_name of ["PostToolUse", "PostToolUseFailure"]) {
    const input = JSON.stringify({ session_id: "s1", cwd: repo, transcript_path: "", hook_event_name, agent_id: "a1", tool_name: "Bash", tool_input: {}, tool_response: {} });
    assert.equal(spawnSync("sh", [hook, ...args], { input, env: { ...process.env, ...env }, encoding: "utf8" }).stdout.trim(), "{}");
  }
  assert.deepEqual(existsSync(env.TOKENECONOMIZER_HOME) ? readdirSync(env.TOKENECONOMIZER_HOME).filter((f) => f !== "pycache") : [], []);
});

const hookPath = fileURLToPath(new URL("../../te/scripts/te-hook", import.meta.url));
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
  // config.py and hook.py: str(v).strip().lower() in ("1", "true", "yes", "on").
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

function findFile(dir, name) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry.name === name) return path;
  }
}

test("calls after a Stop hook sends the turn back count once, in the turn they continue", { skip: !hasTe && "needs python 3.10+" }, () => {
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

const search = (repo, query, matches = []) => ({
  ...events.PostToolUse,
  cwd: join(repo, "src"),
  tool_name: "ToolSearch",
  tool_input: { query, max_results: 5 },
  tool_response: { matches, query, total_deferred_tools: 69 },
});

test("a ToolSearch that misses a pruned tool restores it and says to search again", { skip: !hasTe && "needs python 3.10+" }, () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, "src"));
  prune(repo, env, "CronList", "CronCreate");
  assert.deepEqual(deny(repo).sort(), ["CronCreate", "CronList"]);

  const r = runGuard(search(repo, "select:CronList"), env);
  assert.equal(r.code, 0);
  assert.equal(
    JSON.parse(r.stdout).hookSpecificOutput.additionalContext,
    "[empstack] Tool pruning had left CronList out of this repository's sessions. It is restored now: run ToolSearch again to load it.",
  );
  assert.deepEqual(deny(repo), ["CronCreate"]);
  assert.match(JSON.parse(runGuard(search(repo, "cron create"), env).stdout).hookSpecificOutput.additionalContext, /left CronCreate out/);
});

const use = (repo, tool_name) => ({ ...events.PreToolUse, cwd: join(repo, "src"), tool_name, tool_input: {} });

test("a call of a pruned tool is refused once with a reason that names TokenEconomizer, and the rule is lifted", { skip: !hasTe && "needs python 3.10+" }, () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, "src"));
  prune(repo, env, "ListPlugins", "CronList");

  const out = JSON.parse(runGuard(use(repo, "ListPlugins"), env).stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, "deny");
  assert.equal(
    out.permissionDecisionReason,
    "[empstack] The user did not decline this. TokenEconomizer's tool pruning had denied ListPlugins in this repository, because its earlier sessions did not use it. The rule is lifted now: call ListPlugins again.",
  );
  assert.deepEqual(deny(repo), ["CronList"]);
  assert.equal(runGuard(use(repo, "ListPlugins"), env).stdout, "");
});

test("a deny rule the person wrote, a found tool, or an unrelated search gets no note", () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, ".claude"), { recursive: true });
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["CronList"] } }));
  for (const stdin of [search(repo, "select:CronList"), search(repo, "select:CronList", ["CronList"]), search(repo, "notebook"), use(repo, "CronList"), use(repo, "Bash")])
    assert.equal(runGuard(stdin, env).stdout, "");
  assert.deepEqual(deny(repo), ["CronList"]);
});

// What TokenEconomizer's SessionStart puts in the model's context about pruned tools.
function prunedLine(repo, env, source = "startup") {
  const r = teHook(env, { ...events.SessionStart, source, session_id: `s-${source}-${Math.random()}`, cwd: repo, transcript_path: "" });
  assert.equal(r.status, 0, r.stderr);
  const context = JSON.parse(r.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
  return context.split("\n\n").find((p) => p.startsWith("[empstack] Tool pruning")) ?? null;
}

test("a session starts knowing which tools pruning left out, by MCP server, and not the person's own rules", { skip: !hasTe && "needs python 3.10+" }, () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["mcp__mine__tool"] } }));
  assert.equal(prunedLine(repo, env), null);

  prune(repo, env, "mcp__comfy-mcp__run_workflow", "mcp__comfy-mcp__server_info", "mcp__claude-artifacts__publish", "CronCreate");
  const line = "[empstack] Tool pruning left out tools this repository's sessions never used: CronCreate; the tools of these MCP servers: claude-artifacts (1), comfy-mcp (2). A ToolSearch with the server's name, plus words from a tool's name if you know them, gives the tools back; then search again.";
  assert.equal(prunedLine(repo, env), line);
  assert.equal(prunedLine(repo, env, "compact"), line);
  assert.equal(prunedLine(repo, env, "resume"), null);
});

// One session that lists `listed` as deferred tools, folded by TokenEconomizer itself.
function foldSession({ dir, env, repo }, id, listed) {
  const at = "2026-12-01T05:00:00.000Z";
  const transcript = writeTranscript(join(dir, `${id}.jsonl`), [
    { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, timestamp: at },
    { type: "user", promptId: "p1", uuid: "u1", timestamp: at, message: { role: "user", content: "what plugins do I have?" } },
    { type: "assistant", uuid: "a1", timestamp: at, message: { id: "m1", role: "assistant", model: "claude-test", content: [{ type: "text", text: "Checking." }], usage: { input_tokens: 10, output_tokens: 2 } } },
  ]);
  teHook(env, { ...events.SessionStart, session_id: id, cwd: repo, transcript_path: transcript });
  const fold = spawnSync("sh", [te, "--cwd", repo, "fold", "--session", id], { env: teEnv(env), encoding: "utf8" });
  assert.equal(fold.status, 0, fold.stderr);
}

test("a built-in tool a session lists is never pruned, in sessions that do not list it too, and an MCP tool keeps its rule", { skip: !hasTe && "needs python 3.10+" }, () => {
  const box = lab();
  prune(box.repo, box.env, "ListPlugins", "mcp__srv__tool");
  foldSession(box, "s-desktop", ["CronList", "ListPlugins"]);
  assert.deepEqual(deny(box.repo), ["mcp__srv__tool"]);

  prune(box.repo, box.env, "ListPlugins");
  foldSession(box, "s-cli", []);
  assert.deepEqual(deny(box.repo), ["mcp__srv__tool"]);
});
