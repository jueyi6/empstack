// Fixes empstack made in the TokenEconomizer Python it vendors (plugin/te/), each marked there with `empstack:`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { needsPython, needsTe, python, te } from "./python.mjs";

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

// ---- the deny list's writer: restores that overlap, a write that fails ----
const lib = fileURLToPath(new URL("../../../plugin/te/lib", import.meta.url));
const pyEnv = { ...process.env, PYTHONPATH: lib, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" };
const py = (code, ...args) => spawnSync(python, ["-c", code, ...args], { env: pyEnv, encoding: "utf8", windowsHide: true });
const pyIn = ({ env }, code, ...args) => spawnSync(python, ["-c", code, ...args], { env: { ...pyEnv, ...env }, encoding: "utf8", windowsHide: true });
const SEED = `
import sys
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state, *tools = sys.argv[1:]
denylist.apply(repo, tools, Store(state))
`;
const RESTORE_AT = `
import sys, time
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state, start, tool = sys.argv[1:]
while time.time() < float(start): pass
try:
    denylist.restore(repo, Store(state), [tool])
except Exception as e:
    print(type(e).__name__, e)
    sys.exit(1)
`;
const settings = (repo) => join(repo, ".claude", "settings.local.json");
const denied = (repo) => JSON.parse(readFileSync(settings(repo), "utf8")).permissions?.deny ?? [];
const left = (repo) => readdirSync(join(repo, ".claude")).filter((f) => f !== "settings.local.json");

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

test("a built-in tool is protected only after a session still listed it under its deny rule", needsPython, () => {
  const r = py(`
import json
from tokeneconomizer.plugin.fold import deny_ignored
print(json.dumps(sorted(deny_ignored(["CronList"], {"CronCreate", "NotebookEdit", "mcp__x__y"}, ["NotebookEdit", "mcp__x__y", "Workflow"]))))
`);
  assert.equal(r.stderr, "");
  assert.deepEqual(JSON.parse(r.stdout), ["CronList", "NotebookEdit"]);
});

test("a session that began before the last deny rule was written cannot show the rule ignored", needsPython, () => {
  // Claude Code does not take a denied tool out of a running session's listing.
  const r = py(`
import json
from tokeneconomizer.plugin.fold import deny_ignored
print(json.dumps([sorted(deny_ignored(["CronList"], {"NotebookEdit"}, ["NotebookEdit"], started=100, written=200)),
                  sorted(deny_ignored([], {"NotebookEdit"}, ["NotebookEdit"], started=300, written=200)),
                  sorted(deny_ignored([], {"NotebookEdit"}, ["NotebookEdit"], started=None, written=200))]))
`);
  assert.equal(r.stderr, "");
  assert.deepEqual(JSON.parse(r.stdout), [["CronList"], ["NotebookEdit"], []]);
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
    denylist.apply(repo, ["mcp__a__x"], store)
except PermissionError:
    print("raised")
print(denylist.applied(store))
`,
    repo,
    state,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ["raised", "[]"]);
  assert.deepEqual(readdirSync(join(repo, ".claude")), []);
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
print(denylist.apply(repo, ["mcp__a__x"], Store(state)))
`,
    repo,
    state,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(denied(repo), ["mcp__a__x"]);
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
  mkdirSync(join(repo, ".claude"), { recursive: true });
  writeFileSync(settings(repo), BOM + JSON.stringify({ permissions: { deny: ["Mine"], allow: ["Bash(ls)"] } }));
  const r = pyIn(
    here,
    `
import json, sys
from tokeneconomizer.plugin import denylist
from tokeneconomizer.plugin.store import Store
repo, state = sys.argv[1:]
store = Store(state)
print(denylist.apply(repo, ["mcp__a__x"], store))
print(denylist.restore(repo, store, ["mcp__a__x"]))
`,
    repo,
    join(dir, "state"),
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ["['mcp__a__x']", "['mcp__a__x']"]);
  assert.deepEqual(JSON.parse(readFileSync(settings(repo), "utf8")), { permissions: { deny: ["Mine"], allow: ["Bash(ls)"] } });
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
