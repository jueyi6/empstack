import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard, runPreToolUse, testIo, writeTranscript } from "./run.mjs";
import { needsTe, pythonAt, te, teFailure } from "./python.mjs";
import { fakeClaude } from "../fake-claude.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { findGit, findShell } from "../../../plugin/hooks/lib/programs.mjs";
import { preToolUse } from "../../../plugin/hooks/lib/pretool.mjs";
import { sessionStart } from "../../../plugin/hooks/lib/te/events.mjs";
import { writeDefaults } from "../../../plugin/hooks/lib/te/defaults.mjs";

const teDir = fileURLToPath(new URL("../../../plugin/te", import.meta.url));
test("TokenEconomizer runs here", needsTe, () => assert.equal(teFailure, undefined));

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

// What session start writes, without starting TokenEconomizer; the last test here runs the real start.
const defaults = (env) => writeDefaults(env.TOKENECONOMIZER_HOME, testIo(env));

test("session start adds the protect list once and keeps the person's settings", async () => {
  const { env } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune: "propose", toolprune_protect: ["WebFetch", "Bash"] }));
  await defaults(env);
  const first = config(env);
  assert.equal(first.toolprune, "propose");
  assert.deepEqual(first.toolprune_protect.slice(0, 3), ["WebFetch", "Bash", "Agent"]);
  assert.equal(first.toolprune_protect.filter((t) => t === "Bash").length, 1);
  assert.ok(first.toolprune_protect.includes("mcp__ccd_turn__*"));

  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["WebFetch"] }));
  await defaults(env);
  assert.deepEqual(config(env).toolprune_protect, ["WebFetch"]);
});

const start = (env) => assert.equal(runGuard({ ...events.SessionStart, source: "startup" }, env).code, 0);

test("the person's own micro-skills and history settings stay, under the new or the old name", async () => {
  for (const mine of [{ microskills: "envfacts+distiller", history_import: false }, { inject: "off" }]) {
    const { env } = lab();
    mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
    writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify(mine));
    await defaults(env);
    const c = config(env);
    for (const [k, v] of Object.entries(mine)) assert.equal(c[k], v, k);
    if ("inject" in mine) assert.equal(c.microskills, undefined);
  }
});

test("a machine that already took the protect list gets only the newer defaults", async () => {
  const { env } = lab();
  mkdirSync(env.EMPSTACK_STATE_DIR, { recursive: true });
  writeFileSync(join(env.EMPSTACK_STATE_DIR, "te-defaults.json"), JSON.stringify({ version: 1 }));
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ toolprune_protect: ["WebFetch"] }));
  await defaults(env);
  assert.deepEqual(config(env), { toolprune_protect: ["WebFetch"], microskills: "envfacts" });
});

test("a config.json that does not parse stays as it is, and gets the defaults once it parses", async () => {
  const { env } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  const file = join(env.TOKENECONOMIZER_HOME, "config.json");
  const broken = '{\n  "toolprune": "on",\n  "my_setting": 42,\n}\n';
  writeFileSync(file, broken);
  await defaults(env);
  assert.equal(readFileSync(file, "utf8"), broken);
  writeFileSync(file, JSON.stringify({ toolprune: "on", my_setting: 42 }));
  await defaults(env);
  const c = config(env);
  assert.deepEqual([c.toolprune, c.my_setting, c.microskills], ["on", 42, "envfacts"]);
});

const teRun = (box, ...args) => spawnSync("sh", [te, "--cwd", box.repo, "--host", "claude", ...args], { env: teEnv(box.env), encoding: "utf8" });

// What the person is told at a session start.
const told = async (env, repo, id = "s-told") => (await sessionStart({ ...events.SessionStart, source: "startup", session_id: id, cwd: repo, transcript_path: "" }, testIo(teEnv(env))))?.notice ?? "";

test("a config.json that cannot be read as JSON turns TokenEconomizer off and says so once, in the hooks and in Python", needsTe, async () => {
  const { env, repo } = lab();
  mkdirSync(env.TOKENECONOMIZER_HOME, { recursive: true });
  const file = join(env.TOKENECONOMIZER_HOME, "config.json");
  const show = () => spawnSync("sh", [te, "--cwd", repo, "config", "show"], { env: teEnv(env), encoding: "utf8" }).stdout;
  writeFileSync(file, '{"toolprune": "off", "loopguard": "off",}');
  assert.match(await told(env, repo), /config\.json.*not valid JSON.*off until/);
  assert.equal(await told(env, repo, "s-2"), "");
  assert.deepEqual([JSON.parse(show()).enabled, JSON.parse(show()).warnings.length], [false, 1]);
  writeFileSync(file, '{"toolprune": "off", "loopguard": "off",,}');
  assert.match(await told(env, repo, "s-3"), /not valid JSON/);
  // Every command that tells of a setting says why none holds.
  const says = (...args) => teRun({ env, repo }, ...args).stdout;
  for (const args of [["microskills"], ["doctor"], ["config", "set", "loopguard=off"]]) assert.match(says(...args), /config\.json: cannot be read as JSON, so TokenEconomizer is off/, args.join(" "));
  assert.doesNotMatch(says("microskills"), /microskills=on/);
  assert.doesNotMatch(says("config", "set", "loopguard=off"), /applies from the next/);
  // Korean text as Notepad saved it in cp949: the keys still read.
  writeFileSync(file, Buffer.concat([Buffer.from('{"toolprune": "off", "history_import": false, "paid_model": "'), Buffer.from([0xb0, 0xa1]), Buffer.from('"}')]));
  assert.match(says("config", "set", "--global", "loopguard=off"), /rejected: .*config\.json is not saved as UTF-8/);
  assert.doesNotMatch(await told(env, repo, "s-4"), /not valid JSON/);
  assert.deepEqual([JSON.parse(show()).enabled, JSON.parse(show()).toolprune.toolprune], [true, "off"]);
  writeFileSync(file, "");
  assert.equal(JSON.parse(show()).enabled, true);
});

test("a repository's config.json that is not valid JSON turns TokenEconomizer off there", needsTe, async () => {
  const { env, repo } = lab();
  start(env);
  await told(env, repo, "s-1");
  const repos = join(env.TOKENECONOMIZER_HOME, "repos");
  for (const key of readdirSync(repos)) writeFileSync(join(repos, key, "config.json"), "[]");
  assert.match(await told(env, repo, "s-2"), /repos.*config\.json.*not valid JSON/);
});

test("paused model calls ask for the sign-in alone, and say nothing once the pause has lapsed", needsTe, async () => {
  // The last one is from when the clock was ahead.
  for (const [ago, isShown] of [[7200, false], [60, true], [-7200, false]]) {
    const { env, repo } = lab();
    const home = env.TOKENECONOMIZER_HOME;
    mkdirSync(join(home, "hosts", "claude"), { recursive: true });
    writeFileSync(join(home, "config.json"), JSON.stringify({ microskills: "envfacts+distiller" }));
    writeFileSync(join(home, "hosts", "claude", "sidecall.json"), JSON.stringify({ at: Date.now() / 1000 - ago, reason: "signed out" }));
    const doctor = spawnSync("sh", [te, "--cwd", repo, "doctor"], { env: fakeClaude("", teEnv(env)), encoding: "utf8" }).stdout;
    for (const [text, says] of [[await told(env, repo), /are paused/], [doctor, /paused since/]]) {
      assert.equal(says.test(text), isShown, `refused ${ago} s ago: ${text}`);
      if (isShown) assert.ok(text.includes("/login") && !text.includes("config set"), text);
    }
  }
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

function prunedLine(repo, env) {
  const r = runGuard({ ...events.SessionStart, session_id: `s-${Math.random()}`, cwd: repo, transcript_path: "" }, teEnv(env));
  assert.equal(r.code, 0, r.stderr);
  const context = JSON.parse(r.stdout || "{}").hookSpecificOutput?.additionalContext ?? "";
  return context.split("\n\n").find((p) => p.startsWith("[empstack] Tool pruning")) ?? null;
}

test("a session starts knowing which tools pruning left out, by MCP server, and not the person's own rules", needsTe, () => {
  const { env, repo } = lab();
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(join(repo, ".claude", "settings.local.json"), JSON.stringify({ permissions: { deny: ["mcp__mine__tool"] } }));
  assert.equal(prunedLine(repo, env), null);

  assert.equal(prune(repo, env, "mcp__comfy-mcp__run_workflow", "mcp__comfy-mcp__server_info", "mcp__aws__publish", "CronCreate").status, 0);
  const line = "[empstack] Tool pruning left out tools this repository's sessions have not used lately: the tools of these MCP servers: aws (1), comfy-mcp (2). A ToolSearch with the server's name, plus words from a tool's name if you know them, brings them back.";
  assert.equal(prunedLine(repo, env), line);
  assert.deepEqual(deny(repo), ["mcp__mine__tool"]);
});

function foldSession({ dir, env, repo }, id, listed) {
  const at = new Date().toISOString(); // after the deny rule prune() just wrote
  const transcript = writeTranscript(join(dir, `${id}.jsonl`), [
    { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, timestamp: at },
    { type: "user", promptId: "p1", uuid: `${id}-u1`, timestamp: at, message: { role: "user", content: "what plugins do I have?" } },
    { type: "assistant", uuid: `${id}-a1`, timestamp: at, message: { id: `${id}-m1`, role: "assistant", model: "claude-test", content: [{ type: "text", text: "Checking." }], usage: { input_tokens: 10, output_tokens: 2 } } },
  ]);
  // TE_FOLD_SYNC: a detached history import would make the fold below wait.
  runGuard({ ...events.SessionStart, session_id: id, cwd: repo, transcript_path: transcript }, teEnv({ ...env, TE_FOLD_SYNC: "1" }));
  const fold = spawnSync("sh", [te, "--cwd", repo, "fold", "--session", id], { env: teEnv(env), encoding: "utf8" });
  assert.equal(fold.status, 0, fold.stderr);
}

// `auto` writes as soon as a fold forms a list.
function pruneLab(settings = {}) {
  const box = lab();
  box.env.TE_FOLD_SYNC = "1";
  mkdirSync(box.env.TOKENECONOMIZER_HOME, { recursive: true });
  writeFileSync(join(box.env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify(settings));
  return box;
}

const hourAgo = () => new Date(Date.now() - 3600e3).toISOString();
let uses = 0;
const useLines = (names, at, id = `use-${uses++}`) => [
  { type: "assistant", uuid: `${id}-a`, timestamp: at, message: { id: `${id}-m`, role: "assistant", model: "claude-test", content: names.map((name, i) => ({ type: "tool_use", id: `t-${name}-${i}`, name, input: {} })), usage: { input_tokens: 10, output_tokens: 2 } } },
  { type: "user", uuid: `${id}-r`, timestamp: at, message: { role: "user", content: names.map((name, i) => ({ type: "tool_result", tool_use_id: `t-${name}-${i}`, content: "ok" })) } },
];

// A recorded session of `prompts` prompts that lists `listed` and calls `used`; folded unless `fold` is false.
function session(box, id, { listed = [], used = [], prompts = 5, fold = true, before = [] } = {}) {
  const at = hourAgo();
  const lines = [...before, { type: "attachment", attachment: { type: "deferred_tools_delta", addedNames: listed, removedNames: [] }, timestamp: at }];
  for (let i = 0; i < prompts; i++) {
    lines.push({ type: "user", promptId: `p${i}`, uuid: `${id}-u${i}`, timestamp: at, message: { role: "user", content: `task ${i}` } });
    lines.push({ type: "assistant", uuid: `${id}-a${i}`, timestamp: at, message: { id: `${id}-m${i}`, role: "assistant", model: "claude-test", content: [{ type: "text", text: "Done." }], usage: { input_tokens: 10, output_tokens: 2 } } });
    if (i === 0 && used.length) lines.push(...useLines(used, at));
  }
  const transcript = writeTranscript(join(box.dir, `${id}.jsonl`), lines);
  assert.equal(runGuard({ ...events.SessionStart, session_id: id, cwd: box.repo, transcript_path: transcript }, teEnv(box.env)).code, 0);
  if (fold) {
    const r = spawnSync("sh", [te, "--cwd", box.repo, "fold", "--session", id], { env: teEnv(box.env), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  return transcript;
}

const stateFile = (box, name) => {
  const repos = join(box.env.TOKENECONOMIZER_HOME, "repos");
  const [label] = readdirSync(repos);
  return join(repos, label, "claude", name);
};
const applied = (box) => JSON.parse(readFileSync(stateFile(box, "untool_applied.json"), "utf8"));
const pruned = (box) => (existsSync(stateFile(box, "untool_applied.json")) ? Object.values(applied(box).by_path).flat().sort() : []);
const kept = (box) => Object.values(applied(box).kept ?? {}).flat();

test("a tool used once is pruned again after the same idle window as a never-used one", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__once", "mcp__srv__never"];
  session(box, "s1", { listed, used: ["mcp__srv__once"] });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__never"]);
  session(box, "s3", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__never", "mcp__srv__once"]);
});

test("an MCP tool is pruned for the sessions that listed it and left it unused, not for those that never had it", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__x"];
  session(box, "s1", { listed });
  for (const id of ["w1", "w2", "w3", "w4"]) session(box, id, { listed: ["mcp__other__y"], used: ["mcp__other__y"] });
  assert.deepEqual(pruned(box), []);
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__x"]);
});

test("the agents of a Workflow run count: their tools as used, their tokens as the session's", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__x"];
  session(box, "s1", { listed });
  const log = session(box, "s2", { listed, fold: false });
  const run = join(log.replace(/\.jsonl$/, ""), "subagents", "workflows", "wf_1");
  mkdirSync(run, { recursive: true });
  writeTranscript(join(run, "agent-a1.jsonl"), useLines(listed, hourAgo()));
  const r = spawnSync("sh", [te, "--cwd", box.repo, "fold", "--session", "s2"], { env: teEnv(box.env), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(pruned(box), []);
  assert.deepEqual(readFileSync(stateFile(box, "ledger.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).requests), [5, 6]);
});

test("a forked session counts only what was said after the fork", needsTe, () => {
  const box = pruneLab({ toolprune: "propose" });
  const listed = ["mcp__srv__x"];
  const log = session(box, "s1", { listed, prompts: 6 });
  const copied = readFileSync(log, "utf8").trim().split("\n").map((line) => ({ ...JSON.parse(line), sessionId: "s2" }));
  session(box, "s2", { listed, prompts: 1, before: copied });
  const rows = readFileSync(stateFile(box, "ledger.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((row) => [row.prompts, row.requests]), [[6, 6], [1, 1]]);
  const { sessions, prompt_streaks } = JSON.parse(readFileSync(stateFile(box, "untool.json"), "utf8"));
  assert.deepEqual([sessions, prompt_streaks], [2, { mcp__srv__x: 7 }]);
});

test("a log that cannot be read is left out, the sessions after it are learned from, and te doctor names it", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__x"];
  const bad = session(box, "s1", { listed, fold: false });
  writeFileSync(bad, `${readFileSync(bad, "utf8")}${JSON.stringify({ type: "assistant", message: "cut off" })}\n`);
  session(box, "s2", { listed, fold: false });
  session(box, "s3", { listed, fold: false });
  const run = (...args) => spawnSync("sh", [te, "--cwd", box.repo, ...args], { env: teEnv(box.env), encoding: "utf8" });
  const fold = () => run("fold", "--session", "s1", "--session", "s2", "--session", "s3");
  const first = fold();
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(pruned(box), ["mcp__srv__x"]);
  assert.match(run("doctor").stdout, /^unread log +.*s1\.jsonl: left out of learning \(AttributeError/m);
  assert.equal(fold().status, 0);
  assert.equal(readFileSync(stateFile(box, "ledger.jsonl"), "utf8").trim().split("\n").length, 2);
});

test("a pruned tool a session used is in the next sessions again, and pruned again once it goes as long unused", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__x"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__x"]);
  session(box, "s3", { listed, used: ["mcp__srv__x"] });
  assert.deepEqual([pruned(box), kept(box)], [[], []]);
  session(box, "s4", { listed });
  session(box, "s5", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__x"]);
});

const settingsOf = (repo) => join(repo, ".claude", "settings.local.json");
const upkeep = (box) => spawnSync("sh", [te, "--cwd", box.repo, "--host", "claude", "upkeep", "--session", "s0"], { env: teEnv(box.env), encoding: "utf8" });

test("deny rules an earlier version wrote are lifted once, and the tools stay on the list", needsTe, () => {
  const box = pruneLab();
  prune(box.repo, box.env, "mcp__srv__x", "Workflow");
  const file = stateFile(box, "untool_applied.json");
  const { in_settings, ...old } = applied(box);
  writeFileSync(file, JSON.stringify(old));
  mkdirSync(join(box.repo, ".claude"));
  writeFileSync(settingsOf(box.repo), JSON.stringify({ permissions: { deny: ["Mine", "mcp__srv__x", "Workflow"], allow: ["Bash(ls)"] } }));

  assert.equal(upkeep(box).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(settingsOf(box.repo), "utf8")), { permissions: { deny: ["Mine"], allow: ["Bash(ls)"] } });
  assert.deepEqual([in_settings, applied(box).in_settings, pruned(box)], [{}, {}, ["Workflow", "mcp__srv__x"]]);

  // A rule the person writes for the same tool later is theirs.
  writeFileSync(settingsOf(box.repo), JSON.stringify({ permissions: { deny: ["mcp__srv__x"] } }));
  assert.equal(upkeep(box).status, 0);
  prune(box.repo, box.env, "mcp__srv__y");
  assert.deepEqual(deny(box.repo), ["mcp__srv__x"]);
});

test("rules in a settings file that cannot be read now are lifted at a later start", needsTe, () => {
  const box = pruneLab();
  prune(box.repo, box.env, "mcp__srv__x");
  const { in_settings: _, ...old } = applied(box);
  writeFileSync(stateFile(box, "untool_applied.json"), JSON.stringify(old));
  mkdirSync(join(box.repo, ".claude"));
  writeFileSync(settingsOf(box.repo), '{ "permissions": ');
  assert.equal(upkeep(box).status, 0);
  assert.deepEqual(Object.values(applied(box).in_settings), [["mcp__srv__x"]]);
  writeFileSync(settingsOf(box.repo), JSON.stringify({ permissions: { deny: ["mcp__srv__x", "Mine"] } }));
  assert.equal(upkeep(box).status, 0);
  assert.deepEqual([deny(box.repo), applied(box).in_settings], [["Mine"], {}]);
});

test("a tool the person gave back stays kept", needsTe, () => {
  const box = pruneLab();
  prune(box.repo, box.env, "mcp__srv__x");
  assert.equal(spawnSync("sh", [te, "--cwd", box.repo, "toolprune", "restore", "mcp__srv__x"], { env: teEnv(box.env) }).status, 0);
  assert.deepEqual(kept(box), ["mcp__srv__x"]);
  const listed = ["mcp__srv__x", "mcp__srv__y"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__y"]);
});

test("a tool an unfolded session called stays out of the deny list it would join", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__live", "mcp__srv__idle"];
  session(box, "s1", { listed });
  session(box, "s-running", { listed, used: ["mcp__srv__live"], fold: false });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__idle"]);
});

test("a tool a resumed session called after its fold stays out of the deny list", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__srv__live", "mcp__srv__idle"];
  const resumed = session(box, "s1", { listed });
  appendFileSync(resumed, useLines(["mcp__srv__live"], new Date().toISOString()).map((l) => JSON.stringify(l) + "\n").join(""));
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__idle"]);
});

test("a list is written as the fold forms it, however short the quiet, with no process left waiting and no settings file touched", needsTe, () => {
  // An import of earlier sessions would run detached here, and no session folds while it does.
  const box = pruneLab({ toolprune_quiet_minutes: 60, history_import: false });
  delete box.env.TE_FOLD_SYNC;
  const listed = ["mcp__srv__idle"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__idle"]);
  assert.equal(JSON.parse(readFileSync(stateFile(box, "untool.json"), "utf8")).auto_pending, undefined);
  assert.deepEqual([existsSync(stateFile(box, "toolprune-waiter")), existsSync(settingsOf(box.repo))], [false, false]);
});

test("a session writing while the list is written leaves no process waiting", needsTe, () => {
  const box = pruneLab({ toolprune_quiet_minutes: 60 });
  const listed = ["mcp__srv__idle"];
  session(box, "s1", { listed });
  const running = session(box, "s-running", { listed, fold: false });
  const later = new Date(Date.now() + 3600e3);
  utimesSync(running, later, later);
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__idle"]);
});

test("empstack's own MCP tools, the desktop app's turn tools and the tools empstack's start raise calls are never pruned", needsTe, () => {
  const box = pruneLab();
  const listed = ["mcp__empstack__adaptive-autocompact", "mcp__ccd_settings__get_settings", "mcp__ccd_settings__set_setting", "mcp__ccd_turn__update_plan", "mcp__ccd_session_mgmt__get_session", "mcp__ccd_session_mgmt__set_session_model", "mcp__ccd_session_mgmt__set_session_effort", "mcp__srv__y"];
  session(box, "s1", { listed });
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__y"]);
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
  assert.deepEqual(pruned(box), ["mcp__srv__idle"]);
});

test("the first session start on a fresh machine imports the repository's earlier sessions", needsTe, () => {
  const box = lab();
  box.env.TE_FOLD_SYNC = "1";
  earlier(box, "h1", ["mcp__srv__idle"], 2);
  assert.equal(runGuard({ ...events.SessionStart, source: "startup", session_id: "s-first", cwd: box.repo, transcript_path: "" }, teEnv(box.env)).code, 0);
  const history = JSON.parse(readFileSync(stateFile(box, "history.json"), "utf8"));
  assert.deepEqual([history.state, history.imported], ["done", 1]);
});

test("another project whose folder name Claude Code writes the same way is not imported", needsTe, () => {
  // Each character outside A-Z, a-z and 0-9 becomes `-`: two Korean names of one length share a log folder.
  const box = pruneLab({ history_import: true });
  const mine = { ...box, repo: join(box.dir, "가계부") };
  const gone = { ...box, repo: join(box.dir, "메모장") };
  mkdirSync(join(mine.repo, ".git"), { recursive: true });
  earlier(mine, "h-mine", [], 3);
  earlier(gone, "h-gone", [], 2);
  const r = teRun(mine, "history", "import", "--dry-run");
  assert.match(r.stdout, /^1 earlier session\(s\)/, r.stdout + r.stderr);
});

test("a pruned tool is given back by its server's name or a pattern, and a name that matches nothing is said", needsTe, () => {
  const box = pruneLab();
  const all = ["mcp__github__a", "mcp__github__b", "mcp__gitlab__a", "Workflow"];
  const left = (...items) => {
    prune(box.repo, box.env, ...all);
    return [teRun(box, "toolprune", "restore", ...items), pruned(box)];
  };
  assert.deepEqual(left("github")[1], ["Workflow", "mcp__gitlab__a"]);
  assert.deepEqual(left("mcp__github")[1], ["Workflow", "mcp__gitlab__a"]);
  assert.deepEqual(left("mcp__git*__a")[1], ["Workflow", "mcp__github__b"]);
  assert.deepEqual(left("Workflow")[1], ["mcp__github__a", "mcp__github__b", "mcp__gitlab__a"]);
  const [none, kept] = left("gitbub");
  assert.deepEqual([none.status, kept], [1, [...all].sort()]);
  assert.match(none.stdout, /nothing left out here matches gitbub/);
});

test("toolprune apply refuses a protected tool and takes the others", needsTe, () => {
  const box = pruneLab();
  const r = teRun(box, "toolprune", "apply", "Bash", "SendMessage", "mcp__srv__x");
  assert.deepEqual(pruned(box), ["mcp__srv__x"]);
  assert.match(r.stdout, /protected.*Bash, SendMessage/);
  assert.equal(teRun(box, "toolprune", "apply", "Bash").status, 2);
});

test("the tools empstack protects stay protected when the person's list replaces the seeded one", needsTe, () => {
  const box = pruneLab();
  const listed = ["SendMessage", "SendUserFile", "mcp__mine__x", "mcp__srv__y"];
  session(box, "s1", { listed });
  assert.equal(teRun(box, "config", "set", "--global", "toolprune_protect=mcp__mine__*").status, 0);
  session(box, "s2", { listed });
  assert.deepEqual(pruned(box), ["mcp__srv__y"]);
});

test("what the slash commands print names commands a person can run", needsTe, () => {
  const box = pruneLab();
  session(box, "s1", { listed: ["mcp__srv__y"] });
  const said = [["toolprune"], ["config", "set"], ["repomap"], ["repos"], ["repos", "merge"], ["repos", "merge", "nowhere"], ["status"]].map((args) => teRun(box, ...args).stdout).join("\n");
  assert.match(said, /\/empstack:te-/);
  assert.doesNotMatch(said, /`te |usage: te |\/tokeneconomizer:/);
});

test("te feedback opens nothing, and says what its link sends", needsTe, () => {
  const box = pruneLab();
  const { stdout } = teRun(box, "feedback");
  assert.match(stdout, /Opening .*sends the summary.*Google/s);
  assert.doesNotMatch(stdout, /opened in your browser/);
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

test("a fact is forgotten and brought back by its id as the list prints it, spaces and all", needsTe, () => {
  const box = pruneLab({ microskills: "envfacts" });
  session(box, "s1", {});
  const id = "form_repair:run_tests:python -m pytest";
  const dir = join(dirname(stateFile(box, "x")), "mechanisms", "envfacts_state");
  const life = { key: id, high: false, drift: true, state: "ACTIVE", confirms: [[0, []]], contradicts: [], fire_num: 4, fire_den: 4, promoted_at: 0, retired_at: null };
  mkdirSync(dir, { recursive: true });
  const file = readdirSync(dir)[0] ?? "repo.json";
  writeFileSync(join(dir, file), JSON.stringify({ repo: "repo", now: 4, vocab: "generic", forgotten: {}, facts: { [id]: { id, family: "form_repair", params: { intent: "run_tests", a: "python -m pytest", b_counts: { "uv run pytest": 3 }, error_counts: { module_missing: 3 } }, life } } }));
  session(box, "s2", {});
  // As Claude Code's `/empstack:te-microskills` splits what is typed after it.
  const words = (text) => [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, double, single, bare]) => double ?? single ?? bare);
  const printed = () => /(["']?)form_repair:run_tests:python -m pytest\1/.exec(teRun(box, "microskills").stdout)?.[0];
  for (const action of ["forget", "unforget"]) {
    const r = teRun(box, "microskills", ...words(`${action} ${printed()}`));
    assert.equal(r.status, 0, r.stdout);
  }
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

test("the hooks module finds git and its sh on Windows, where Claude Code's PATH has no sh, and their plain names elsewhere", async () => {
  const B = "\\";
  const shell = (files, how) => findShell({ windows: true, exists: async (path) => files.includes(path), ...how });
  const git = ["C:", "Program Files", "Git"].join(B);
  const path = [["C:", "WINDOWS", "system32"].join(B), `${git}${B}cmd`, ["C:", "Program Files", "nodejs"].join(B)].join(";");
  assert.equal(await findShell({ windows: false, exists: async () => false }), "sh");
  assert.equal(await findGit({ windows: false, exists: async () => false }), "git");
  assert.equal(await findGit({ windows: true, path, exists: async (file) => file === `${git}${B}cmd${B}git.exe` }), `${git}${B}cmd${B}git.exe`);
  assert.equal(await findGit({ windows: true, path, exists: async () => false }), undefined);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path }), `${git}${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}usr${B}bin${B}sh.exe`], { path }), `${git}${B}usr${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}mingw64${B}bin${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path: `"${git}${B}mingw64${B}bin${B}";C:/x` }), `${git}${B}bin${B}sh.exe`);
  const bash = ["D:", "tools", "Git", "bin", "bash.exe"].join(B);
  assert.equal(await shell([bash, `${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path, gitBash: bash }), bash);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`, `${git}${B}bin${B}sh.exe`], { path, gitBash: bash }), `${git}${B}bin${B}sh.exe`);
  assert.equal(await shell([`${git}${B}cmd${B}git.exe`], { path }), undefined);
  assert.equal(await shell([], { path: undefined }), undefined);
});

// Claude Code's own PATH on Windows comes from the registry: Git's cmd and mingw64\bin, no sh.
test("on Windows, with no sh on PATH, the shell the hooks module finds runs te", { skip: (process.platform !== "win32" && "Windows only") || needsTe.skip }, async () => {
  const path = process.env[pathKey].split(delimiter).filter((dir) => dir && !existsSync(join(dir, "sh.exe"))).join(delimiter);
  const shell = await findShell({ windows: true, path, exists: async (file) => existsSync(file) });
  assert.ok(shell && existsSync(shell), `no sh found from Git on ${path}`);
  const { env, repo } = lab();
  const r = spawnSync(shell, [te, "--cwd", repo, "config", "show"], { env: { ...teEnv(env), [pathKey]: path }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).history.history_import, true);
});

const exe = process.platform === "win32" ? ".exe" : "";
const shOnly = process.env[pathKey].split(delimiter).find((dir) => dir && existsSync(join(dir, `sh${exe}`)) && !["python3", "python", "py"].some((p) => existsSync(join(dir, p + exe))));

test("EMPSTACK_REQUIRE_TE=1 turns the skip of a machine with no Python into a failure", { skip: !shOnly && "no folder with sh and no Python" }, () => {
  const run = (vars) => {
    const env = { ...process.env, [pathKey]: shOnly, ...vars };
    for (const name of ["NODE_TEST_CONTEXT", "TE_PYTHON", "EMPSTACK_REQUIRE_TE"]) delete env[name];
    Object.assign(env, vars);
    return spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--test-name-pattern=^te doctor|EMPSTACK_REQUIRE_TE=1 asks", fileURLToPath(import.meta.url)], { env, encoding: "utf8" });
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
test("every Python TokenEconomizer starts under -E is given the bytecode folder under the state home", () => {
  const python = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? python(join(dir, e.name)) : e.name.endsWith(".py") ? [join(dir, e.name)] : []));
  const starts = python(teDir).flatMap((file) => {
    const lines = readFileSync(file, "utf8").split("\n");
    return lines.flatMap((line, i) => (/"-E"/.test(line) && !/"-S"/.test(line) ? [[`${file}:${i + 1}`, lines.slice(i - 1, i + 2).join("\n")]] : []));
  });
  assert.ok(starts.length > 0);
  for (const [where, text] of starts) assert.match(text, /pycache_prefix/, where);
});

test("a command that exits 0 without naming a Python 3.10 interpreter is not taken for one", () => {
  assert.equal(pythonAt([process.execPath, "-e", "process.exit(0)", "--"]), undefined);
});

test("a fresh machine's session start writes envfacts and the protect list, no history_import, and TokenEconomizer's Python reads them", needsTe, () => {
  const { env, repo } = lab();
  start(env);
  assert.equal(config(env).history_import, undefined, "TokenEconomizer turns history_import on itself");
  const shown = JSON.parse(spawnSync("sh", [te, "--cwd", repo, "config", "show"], { env: teEnv(env), encoding: "utf8" }).stdout);
  assert.equal(shown.microskills.microskills, "envfacts");
  assert.equal(shown.history.history_import, true);
  assert.ok(shown.toolprune.toolprune_protect.includes("mcp__ccd_turn__*"));
});

// Last: after every te run above.
test("TokenEconomizer's runs leave no bytecode in the plugin folder", () => {
  assert.deepEqual(bytecode().filter((path) => !bytecodeBefore.includes(path)), []);
});
