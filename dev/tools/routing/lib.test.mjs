// The routing benchmarks' claude calls, against a fake claude on PATH. On
// Windows the fake is a .cmd file, as an npm install leaves claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bin = mkdtempSync(join(tmpdir(), "empstack 라우팅-"));
process.on("exit", () => rmSync(bin, { recursive: true, force: true }));

writeFileSync(
  join(bin, "fake-claude.mjs"),
  `import { readFileSync } from "node:fs";
const argv = process.argv.slice(2);
let stdin = "";
process.stdin.on("data", (c) => (stdin += c));
process.stdin.on("end", () => {
  const mode = process.env.FAKE_CLAUDE;
  if (mode === "fail") {
    process.stderr.write("not signed in\\n");
    process.exit(2);
  }
  if (mode === "hang") return setInterval(() => {}, 1000);
  if (mode === "cwd") {
    let seen = "empty";
    try { seen = readFileSync(".git/HEAD", "utf8").trim() + " " + readFileSync("services/billing/webhook.js", "utf8").includes("webhook"); } catch {}
    const events = [{ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: seen } }] } }, { type: "result", total_cost_usd: 0 }];
    return process.stdout.write(events.map((e) => JSON.stringify(e)).join("\\n") + "\\n");
  }
  if (mode === "turns") {
    const turns = argv[argv.indexOf("--max-turns") + 1];
    const events = [{ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "turns-" + turns } }] } }, { type: "result", total_cost_usd: 0 }];
    return process.stdout.write(events.map((e) => JSON.stringify(e)).join("\\n") + "\\n");
  }
  if (mode === "subagent-skill") {
    const events = [
      { type: "assistant", message: { content: [{ type: "tool_use", name: "Agent", input: {} }] }, parent_tool_use_id: null },
      { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "empstack:empstack" } }] }, parent_tool_use_id: "toolu_1" },
      { type: "result", total_cost_usd: 0.01 },
    ];
    return process.stdout.write(events.map((e) => JSON.stringify(e)).join("\\n") + "\\n");
  }
  if (mode === "judge") {
    const file = argv.indexOf("--system-prompt-file");
    const system = file >= 0 ? readFileSync(argv[file + 1], "utf8") : argv[argv.indexOf("--system-prompt") + 1];
    return process.stdout.write(JSON.stringify({ result: JSON.stringify({ system, prompt: stdin }), total_cost_usd: 0.01 }));
  }
  process.stdout.write(JSON.stringify({ argv, stdin, te: process.env.TE_DISABLE ?? null }));
});
`,
);
if (process.platform === "win32") writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "%~dp0fake-claude.mjs" %*\r\n`);
else {
  writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-claude.mjs" "$@"\n`);
  chmodSync(join(bin, "claude"), 0o755);
}

// PATH holds the fake and the system folders only, so no real claude, which
// would start paid sessions, can be found. Windows names the key Path.
const pathKey = Object.keys(process.env).find((k) => /^path$/i.test(k)) ?? "PATH";
const systemDirs = process.platform === "win32" ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] : ["/usr/bin", "/bin"];
// invoke.mjs seeds a git repository, so git's own folder joins them when it holds no claude.
const gitDir = process.platform === "win32" ? spawnSync("where", ["git"], { encoding: "utf8", windowsHide: true }).stdout.split(/\r?\n/)[0] : "";
const gitDirs = gitDir && !existsSync(join(dirname(gitDir), "claude.exe")) && !existsSync(join(dirname(gitDir), "claude.cmd")) ? [dirname(gitDir)] : [];
process.env[pathKey] = [bin, ...systemDirs, ...gitDirs].join(delimiter);

const { claude, judge } = await import("./lib.mjs");

test("claude gets every argument whole, and TE_DISABLE", async () => {
  process.env.FAKE_CLAUDE = "echo";
  const args = ["--model", "sonnet", "--tools", "", "--setting-sources", "project,local", "--plugin-dir", join(bin, "플러그인 폴더"), "a\\"];
  const { code, out, err } = await claude(args, "한국어 prompt");
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out), { argv: ["-p", ...args], stdin: "한국어 prompt", te: "1" });
});

test("the judge gets a system prompt with line breaks and quotes", async () => {
  process.env.FAKE_CLAUDE = "judge";
  const system = 'Reply with JSON.\n\nSay "ok" 100%.\n';
  const r = await judge(system, "Tasks:\nt1: x");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.answers, { system, prompt: "Tasks:\nt1: x" });
});

test("a claude that hangs is killed at the timeout", { timeout: 60_000 }, async () => {
  process.env.FAKE_CLAUDE = "hang";
  const started = Date.now();
  const { err } = await claude([], "x", { timeout: 2000 });
  assert.match(err, /timed out after 2 s/);
  assert.ok(Date.now() - started < 30_000);
});

test("invoke.mjs counts a failed session as failed, not as a session that started no skill", () => {
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1"], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "fail" } });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /^ok\s+control-en/m);
  assert.match(run.stdout, /claude exit 2 with no result: not signed in/);
  assert.match(run.stdout, /\b0 of (\d+) as expected, \1 failed/);
});

test("every invoke.mjs entry case quotes a task the session-start note names", async () => {
  const { NOTE } = await import("../../../plugin/hooks/lib/entry.mjs");
  const triggers = [...readFileSync(join(here, "invoke.mjs"), "utf8").matchAll(/trigger: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(triggers.length > 0);
  assert.deepEqual(triggers.filter((t) => !NOTE.includes(t)), []);
});

test("invoke.mjs records the main agent's first skill, not one a subagent starts, and leaves no temporary folder", () => {
  const temp = mkdtempSync(join(tmpdir(), "empstack-invoke-test-"));
  const env = { ...process.env, FAKE_CLAUDE: "subagent-skill", TMP: temp, TEMP: temp, TMPDIR: temp };
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1"], { encoding: "utf8", env });
  const left = readdirSync(temp);
  rmSync(temp, { recursive: true, force: true });
  assert.match(run.stdout, /^MISS bug-en: expected empstack:empstack .*got none \(Agent\)$/m, run.stdout + run.stderr);
  assert.match(run.stdout, /^ok\s+small-en:/m);
  assert.deepEqual(left, []);
});

test("invoke.mjs gives each session the --turns it is run with, 2 when none", () => {
  const run = (...turns) => spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", ...turns], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "turns" } }).stdout;
  assert.match(run("--turns", "4"), /^MISS control-en: expected none, got turns-4$/m);
  assert.match(run(), /^MISS control-en: expected none, got turns-2$/m);
});

test("invoke.mjs starts each session in a shop repository on a feature branch", () => {
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1"], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "cwd" } });
  assert.match(run.stdout, /^MISS control-en: expected none, got ref: refs\/heads\/feature\/coupons true$/m, run.stdout + run.stderr);
});
