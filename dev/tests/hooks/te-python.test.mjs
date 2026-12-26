// Fixes empstack made in the TokenEconomizer Python it vendors (plugin/te/), each marked there with `empstack:`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { needsPython, needsTe, python, te } from "./python.mjs";
import { fakeClaude } from "../fake-claude.mjs";

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-te-py-"));
  const home = join(dir, "te");
  mkdirSync(home, { recursive: true });
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const env = { ...process.env, EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: home, CLAUDE_CONFIG_DIR: join(dir, "claude"), TE_DISABLE: "" };
  const run = (...args) => spawnSync("sh", [te, "--cwd", repo, ...args], { env, encoding: "utf8" });
  return { dir, home, repo, env, run };
}

const BOM = "\ufeff";
const mine = { microskills: "on", toolprune_protect: ["mcp__keep__*"], repomap: "on" };

test("te config set and unset keep a config.json that has a BOM, and refuse one that does not parse", needsTe, () => {
  for (const [what, set] of [["set", ["config", "set", "--global", "loopguard=off"]], ["unset", ["config", "unset", "--global", "repomap"]]]) {
    const { home, run } = lab();
    const file = join(home, "config.json");
    writeFileSync(file, BOM + JSON.stringify(mine));
    assert.equal(run(...set).status, 0, what);
    const after = JSON.parse(readFileSync(file, "utf8").replace(BOM, ""));
    assert.equal(after.toolprune_protect?.[0], "mcp__keep__*", `${what} dropped the protect list`);
    assert.equal(after.microskills, "on", `${what} dropped microskills`);
    writeFileSync(file, '{ "toolprune_protect": ["mcp__keep__*"], }');
    const broken = readFileSync(file, "utf8");
    const r = run(...set);
    assert.notEqual(r.status, 0, `${what} wrote over a file that does not parse`);
    assert.match(r.stdout, /config\.json/);
    assert.equal(readFileSync(file, "utf8"), broken, what);
  }
});

test("a config.json with a BOM is read by te config show", needsTe, () => {
  const { home, run } = lab();
  writeFileSync(join(home, "config.json"), BOM + JSON.stringify({ loopguard_aggr: "aggressive" }));
  assert.equal(JSON.parse(run("config", "show").stdout).loopguard.loopguard_aggr, "aggressive");
});

// ---- the deny list's writer, in the settings file Copilot reads: restores that overlap, a write that fails ----
const lib = fileURLToPath(new URL("../../../plugin/te/lib", import.meta.url));
const pyEnv = { ...process.env, PYTHONPATH: lib, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" };
const py = (code, ...args) => spawnSync(python, ["-c", code, ...args], { env: pyEnv, encoding: "utf8", windowsHide: true });
const pyIn = ({ env }, code, ...args) => spawnSync(python, ["-c", code, ...args], { env: { ...pyEnv, ...env }, encoding: "utf8", windowsHide: true });
const SEED = `
import sys
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state, *tools = sys.argv[1:]
denylist.apply(repo, tools, Store(state), host="copilot")
`;
const RESTORE_AT = `
import sys, time
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state, start, tool = sys.argv[1:]
while time.time() < float(start): pass
try:
    denylist.restore(repo, Store(state), [tool], host="copilot")
except Exception as e:
    print(type(e).__name__, e)
    sys.exit(1)
`;
const settings = (repo) => join(repo, ".github", "copilot", "settings.local.json");
const denied = (repo) => JSON.parse(readFileSync(settings(repo), "utf8")).disabledMcpServers ?? [];
const left = (repo) => readdirSync(join(repo, ".github", "copilot")).filter((f) => f !== "settings.local.json");

test("restores that overlap each lift their own tool and leave no temporary file", needsPython, async () => {
  const tools = ["mcp__a__x", "mcp__b__x", "mcp__c__x", "mcp__d__x", "mcp__e__x", "mcp__f__x"];
  for (let round = 0; round < 4; round++) {
    const { dir, repo } = lab();
    const state = join(dir, "state");
    assert.equal(py(SEED, repo, state, ...tools).status, 0);
    assert.deepEqual(denied(repo), tools);
    const start = String(Date.now() / 1000 + 2.5);
    const results = await Promise.all(
      tools.map(
        (tool) =>
          new Promise((resolve) => {
            let out = "";
            const child = spawn(python, ["-c", RESTORE_AT, repo, state, start, tool], { env: pyEnv, windowsHide: true });
            child.stdout.on("data", (d) => (out += d));
            child.stderr.on("data", (d) => (out += d));
            child.on("close", (code) => resolve({ code, out }));
          }),
      ),
    );
    assert.deepEqual(results.filter((r) => r.code !== 0), [], `round ${round}`);
    assert.deepEqual(denied(repo), [], `round ${round}: rules left that no record covers`);
    assert.deepEqual(left(repo), [], `round ${round}`);
    const record = JSON.parse(readFileSync(join(state, "untool_applied.json"), "utf8"));
    assert.deepEqual(record.by_path, {}, `round ${round}`);
  }
});

test("a deny list write that fails leaves no temporary file and no record of the rule", needsPython, () => {
  const { dir, repo } = lab();
  const state = join(dir, "state");
  const r = py(
    `
import os, sys
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state = sys.argv[1:]
store = Store(state)
real = os.replace
def refuse(src, dst):
    if str(dst).endswith("settings.local.json"):
        raise PermissionError(13, "held by another process")
    return real(src, dst)
os.replace = refuse
try:
    denylist.apply(repo, ["mcp__a__x"], store, host="copilot")
except PermissionError:
    print("raised")
print(denylist.applied(store))
`,
    repo,
    state,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ["raised", "[]"]);
  assert.deepEqual(readdirSync(join(repo, ".github", "copilot")), []);
});

test("a settings.local.json that another process holds for a moment is replaced once it is let go", needsPython, () => {
  const { dir, repo } = lab();
  const state = join(dir, "state");
  const r = py(
    `
import os, sys
from tokeneconomizer.plugin import denylist, store as s
from tokeneconomizer.plugin.store import Store
repo, state = sys.argv[1:]
real, calls = os.replace, []
def flaky(src, dst):
    if str(dst).endswith("settings.local.json"):
        calls.append(1)
        if len(calls) < 3:
            raise PermissionError(13, "held")
    return real(src, dst)
os.replace = flaky
s._WINDOWS = True
print(denylist.apply(repo, ["a"], Store(state), host="copilot"))
`,
    repo,
    state,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(denied(repo), ["a"]);
});

test("te without --host does not die on a state file another process removes meanwhile", needsPython, () => {
  const here = lab();
  const { repo } = here;
  const r = pyIn(
    here,
    `
import os, sys
from tokeneconomizer.plugin import cli, hosts
from tokeneconomizer.plugin.paths import repo_identity, repo_state_dir
repo = sys.argv[1]
state = repo_state_dir(repo_identity(repo), "claude")
os.makedirs(state, exist_ok=True)
open(os.path.join(state, "kept.json"), "w").close()
list_dir = os.listdir
os.listdir = lambda d: list_dir(d) + (["gone.tmp"] if os.path.normcase(str(d)) == os.path.normcase(state) else [])
print(cli._recent_host(repo))
`,
    repo,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "claude");
});

test("a settings.local.json that starts with a BOM can be restored from and added to", needsPython, () => {
  const here = lab();
  const { dir, repo } = here;
  mkdirSync(join(repo, ".github", "copilot"), { recursive: true });
  writeFileSync(settings(repo), BOM + JSON.stringify({ disabledMcpServers: ["Mine"], theme: "dark" }));
  const r = pyIn(
    here,
    `
import json, sys
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state = sys.argv[1:]
store = Store(state)
print(denylist.apply(repo, ["a"], store, host="copilot"))
print(denylist.restore(repo, store, ["a"], host="copilot"))
`,
    repo,
    join(dir, "state"),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ["['a']", "['a']"]);
  assert.deepEqual(JSON.parse(readFileSync(settings(repo), "utf8")), { disabledMcpServers: ["Mine"], theme: "dark" });
});

test("a detached te starts in its state folder and not in the repository, which Windows then cannot move or remove", needsPython, () => {
  const here = lab();
  const { repo } = here;
  const r = pyIn(
    here,
    `
import subprocess, sys
from tokeneconomizer.plugin import context, hosts
seen = {}
class Popen:
    def __init__(self, cmd, **kw):
        seen.update(kw)
subprocess.Popen = Popen
ctx = context.LiveContext.build(hosts.HOSTS["claude"](), sys.argv[1])
ctx.spawn(["fold"], "fold.log")
print(seen["cwd"] == ctx.store.base)
print(seen["cwd"] == ctx.repo.root)
`,
    repo,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ["True", "False"]);
});

test("a history import that cannot start leaves a stopped note, not a running one that blocks every fold", needsPython, () => {
  const here = lab();
  const { repo } = here;
  const r = pyIn(
    here,
    `
import sys
from tokeneconomizer.plugin import context, fold, history, hosts
ctx = context.LiveContext.build(hosts.HOSTS["claude"](), sys.argv[1])
ctx.spawn = lambda argv, log: False
history.maybe_start(ctx)
doc = history.read_state(ctx)
print(doc["state"], bool(doc.get("reason")), fold.import_blocks(ctx))
`,
    repo,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "stopped True False");
});

// An npm install leaves claude as a `.cmd` shim on Windows. Started by its path it runs through cmd.exe, and a timeout kills
// cmd.exe while the node it started goes on holding the pipes, so the call waits for node as long as node runs.
test("with no claude on PATH or in ~/.local/bin, a side call runs the one Claude Code names as its own", needsPython, () => {
  const { dir } = lab();
  const [own, node] = ["claude.exe", "node.exe"].map((name) => join(dir, name));
  for (const file of [own, node]) writeFileSync(file, "");
  const cli = (path) => {
    const r = spawnSync(python, ["-c", "from tokeneconomizer.plugin.sidecall import claude_cli\nprint(claude_cli())"], { encoding: "utf8", env: { ...pyEnv, PATH: dir + "x", Path: dir + "x", HOME: dir, USERPROFILE: dir, CLAUDE_CODE_EXECPATH: path, PYTHONUTF8: "1", PYTHONPATH: fileURLToPath(new URL("../../../plugin/te/lib", import.meta.url)) } });
    return r.stdout.trim() || r.stderr;
  };
  assert.deepEqual([own, node, ""].map(cli), [own, "claude", "claude"]);
});

test("claude -p through an npm .cmd shim is stopped by its timeout", { ...needsPython, ...(process.platform !== "win32" && { skip: "the .cmd shim is Windows's" }) }, () => {
  const { dir } = lab();
  const pkg = join(dir, "bin", "node_modules", "fake");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "cli.js"), 'if (!process.argv.includes("--help")) setTimeout(() => process.stdout.write("{}"), 15000);\n');
  writeFileSync(join(dir, "bin", "claude.cmd"), '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\nSET "_prog=node"\r\n"%_prog%" "%dp0%\\node_modules\\fake\\cli.js" %*\r\n');
  const r = pyIn(
    lab(),
    `
import os, sys, time, subprocess
from tokeneconomizer.plugin import sidecall
os.environ["PATH"] = sys.argv[1] + os.pathsep + os.environ["PATH"]
start = time.time()
try:
    sidecall.claude_call("hi", timeout=2)
except Exception as e:
    print(type(e).__name__, round(time.time() - start))
`,
    join(dir, "bin"),
  );
  assert.equal(r.status, 0, r.stderr);
  const [what, seconds] = r.stdout.trim().split(" ");
  assert.equal(what, "TimeoutExpired", r.stdout);
  assert.ok(Number(seconds) < 10, `took ${seconds} s for a 2 s timeout`);
});

// Git Bash's `pwd` is /c/Users/..., which native Python reads as C:\c\Users\... once MSYS path conversion is off (as it is in a hook's shell).
test("the te skills hand `te` the folder in a form its Python reads", needsTe, () => {
  const skills = ["te-config", "te-microskills", "te-repos", "te-status", "te-toolprune"];
  const { repo } = lab();
  for (const skill of skills) {
    const text = readFileSync(fileURLToPath(new URL(`../../../plugin/skills/${skill}/SKILL.md`, import.meta.url)), "utf8");
    const command = /```\n(.*)\n```/.exec(text)[1];
    const where = /--cwd ("[^"]*")/.exec(command)[1];
    const r = spawnSync("sh", ["-c", `printf %s ${where}`], { cwd: repo, env: { ...process.env, MSYS_NO_PATHCONV: "1" }, encoding: "utf8" });
    assert.equal(r.status, 0, skill);
    if (process.platform === "win32") assert.match(r.stdout, /^[A-Za-z]:[\\/]/, `${skill}: ${r.stdout}`);
    else assert.equal(realpathSync(r.stdout), realpathSync(repo), skill);
  }
});

test("te.cmd hands its arguments on as they are, `!` included", { ...needsPython, ...(process.platform !== "win32" && { skip: "te.cmd is Windows's" }) }, () => {
  const { dir, env } = lab();
  const odd = join(dir, "he!llo wor!ld!");
  mkdirSync(join(odd, ".git"), { recursive: true });
  const cmd = fileURLToPath(new URL("../../../plugin/te/scripts/te.cmd", import.meta.url));
  const r = spawnSync("cmd.exe", ["/d", "/s", "/c", `""${cmd}" --cwd "${odd}" status"`], { env: { ...env, TE_PYTHON: python }, encoding: "utf8", windowsVerbatimArguments: true });
  assert.match(r.stdout, /he!llo wor!ld!/, r.stdout + r.stderr);
});

test("side calls paused by a signed-out claude go again an hour later, and an answer lifts the pause", needsPython, () => {
  const box = lab();
  const signedIn = join(box.dir, "signed-in");
  const env = fakeClaude(
    `import { existsSync } from "node:fs";
const ok = existsSync(${JSON.stringify(signedIn)});
process.stdout.write(JSON.stringify(ok ? { result: "ok" } : { is_error: true, result: "Not logged in. Please run /login" }));
process.exitCode = ok ? 0 : 1;`,
    box.env,
  );
  const r = pyIn(
    { env },
    `
import json, sys
from tokeneconomizer.plugin import sidecall
from tokeneconomizer.plugin.config import load_config
call = sidecall.runner_for("claude", load_config(sys.argv[1], sys.argv[1], {}))
path = sidecall._pause_path("claude")

def later(seconds):
    with open(path) as fh:
        d = json.load(fh)
    d = {k: v - seconds if k in ("at", "tried") else v for k, v in d.items()}
    with open(path, "w") as fh:
        json.dump(d, fh)

def paused():
    return sidecall.paused("claude") is not None

seen = {}
call("hi")
seen["a refusal pauses"] = paused()
later(3500)
seen["still within the hour"] = paused()
later(100)
seen["after the hour"] = not paused()
first = json.load(open(path))["at"]
call("hi")
seen["refused again, and since the first"] = paused() and json.load(open(path))["at"] == first
later(3600)
open(sys.argv[2], "w").close()
seen["answer"] = call("hi")[0]
import os
seen["file left"] = os.path.exists(path)
print(json.dumps(seen))
`,
    box.home,
    signedIn,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { "a refusal pauses": true, "still within the hour": true, "after the hour": true, "refused again, and since the first": true, answer: "ok", "file left": false });
});
