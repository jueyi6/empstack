// The routing benchmarks' claude calls, against a fake claude on PATH. On
// Windows the fake is a .cmd file, as an npm install leaves claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../../tests/no-git-env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const bin = mkdtempSync(join(tmpdir(), "empstack 라우팅-"));
process.on("exit", () => rmSync(bin, { recursive: true, force: true }));

writeFileSync(
  join(bin, "fake-claude.mjs"),
  `import { appendFileSync, readFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (process.env.FAKE_SEEN) appendFileSync(process.env.FAKE_SEEN, (process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? "unset") + "\\n");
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
  if (mode === "append") {
    const at = argv.indexOf("--append-system-prompt-file");
    const seen = at >= 0 ? readFileSync(argv[at + 1], "utf8").trim() : "no-append";
    const events = [{ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: seen } }] } }, { type: "result", total_cost_usd: 0 }];
    return process.stdout.write(events.map((e) => JSON.stringify(e)).join("\\n") + "\\n");
  }
  if (mode === "turns") {
    const turns = argv[argv.indexOf("--max-turns") + 1];
    const events = [{ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "turns-" + turns } }] } }, { type: "result", total_cost_usd: 0 }];
    return process.stdout.write(events.map((e) => JSON.stringify(e)).join("\\n") + "\\n");
  }
  if (mode.startsWith("opens ")) {
    const file = argv[argv.indexOf("--plugin-dir") + 1] + "/skills/" + mode.split(" ")[2];
    const posix = file.replaceAll("\\\\", "/").replace(/^([A-Za-z]):/, (_, drive) => "/" + drive.toLowerCase());
    const call = mode.split(" ")[1] === "Read" ? { name: "Read", input: { file_path: file } } : { name: "Bash", input: { command: 'ls && cat "' + posix + '" | head -200' } };
    const events = [{ type: "assistant", message: { content: [{ type: "tool_use", ...call }] } }, { type: "result", total_cost_usd: 0 }];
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
  if (mode === "help") {
    const answers = Object.fromEntries([...stdin.split("Requests:")[1].matchAll(/^(\\S+): /gm)].map((m) => [m[1], "skill:help"]));
    return process.stdout.write(JSON.stringify({ result: JSON.stringify(answers), total_cost_usd: 0.01 }));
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
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^control-en$"], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "fail" } });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /^ok\s+control-en/m);
  assert.match(run.stdout, /claude exit 2 with no result: not signed in/);
  assert.match(run.stdout, /\b0 of (\d+) as expected, \1 failed/);
});

test("every invoke.mjs entry case quotes a task the session-start note names", async () => {
  const { note } = await import("../../../plugin/hooks/lib/entry.mjs");
  const index = note("/p");
  const triggers = [...readFileSync(join(here, "invoke.mjs"), "utf8").matchAll(/trigger: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(triggers.length > 0);
  assert.deepEqual(triggers.filter((t) => !index.includes(t)), []);
});

test("invoke.mjs records the main agent's first skill, not one a subagent starts, and leaves no temporary folder", () => {
  const temp = mkdtempSync(join(tmpdir(), "empstack-invoke-test-"));
  const env = { ...process.env, FAKE_CLAUDE: "subagent-skill", TMP: temp, TEMP: temp, TMPDIR: temp };
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^(bug-en|small-en)$"], { encoding: "utf8", env });
  const left = readdirSync(temp);
  rmSync(temp, { recursive: true, force: true });
  assert.match(run.stdout, /^MISS bug-en: expected empstack\/playbooks\/bug-fix\.md .*got none \(Agent\)$/m, run.stdout + run.stderr);
  assert.match(run.stdout, /^ok\s+small-en:/m);
  assert.deepEqual(left, []);
});

test("invoke.mjs sees a skill file opened by Read or in the shell", () => {
  const run = (id, how) => spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", `^${id}$`], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: `opens ${how}` } }).stdout;
  for (const tool of ["Read", "Bash"]) assert.match(run("bug-en", `${tool} empstack/playbooks/bug-fix.md`), /^ok\s+bug-en:/m, tool);
  assert.match(run("pr-en", "Bash empstack/SKILL.md"), /^ok\s+pr-en:/m, "the entry skill read as a file");
});

test("invoke.mjs gives each session the --turns it is run with, 2 when none", () => {
  const run = (...turns) => spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^control-en$", ...turns], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "turns" } }).stdout;
  assert.match(run("--turns", "4"), /^MISS control-en: expected none, got turns-4$/m);
  assert.match(run(), /^MISS control-en: expected none, got turns-2$/m);
});

test("invoke.mjs starts each session in a shop repository on a feature branch", () => {
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^control-en$"], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "cwd" } });
  assert.match(run.stdout, /^MISS control-en: expected none, got ref: refs\/heads\/feature\/coupons true$/m, run.stdout + run.stderr);
});

test("the shop repository is seeded under git settings that refuse CRLF changes or run a failing commit hook", async () => {
  const { seedRepo } = await import("./repo.mjs");
  const dir = mkdtempSync(join(tmpdir(), "empstack-seed-"));
  const hooks = join(dir, "hooks");
  const repo = join(dir, "repo");
  mkdirSync(hooks);
  mkdirSync(repo);
  writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(hooks, "pre-commit"), 0o755);
  const saved = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "true", GIT_CONFIG_KEY_1: "core.safecrlf", GIT_CONFIG_VALUE_1: "true", GIT_CONFIG_KEY_2: "core.hooksPath", GIT_CONFIG_VALUE_2: hooks });
  try {
    seedRepo(repo);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a run whose repository cannot be seeded leaves no temporary folder", { skip: process.platform !== "win32" && "only Windows keeps git out of the test PATH" }, () => {
  const temp = mkdtempSync(join(tmpdir(), "empstack-invoke-test-"));
  const env = { ...process.env, [pathKey]: [bin, ...systemDirs].join(delimiter), TMP: temp, TEMP: temp, TMPDIR: temp };
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1"], { encoding: "utf8", env });
  const left = readdirSync(temp);
  rmSync(temp, { recursive: true, force: true });
  assert.notEqual(run.status, 0);
  assert.deepEqual(left, []);
});

test("every routing bench leaves the personal instructions out with --clean, and only then", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-clean-test-"));
  const env = { ...process.env, FAKE_CLAUDE: "fail" };
  delete env.CLAUDE_CODE_DISABLE_CLAUDE_MDS;
  const seen = (script, ...args) => {
    const file = join(dir, `${script}${args.length}`);
    const run = spawnSync(process.execPath, [join(here, script), "--runs", "1", ...args], { encoding: "utf8", env: { ...env, FAKE_SEEN: file } });
    assert.ok(existsSync(file), run.stdout + run.stderr);
    return [...new Set(readFileSync(file, "utf8").trim().split("\n"))];
  };
  try {
    for (const [script, ...args] of [["invoke.mjs", "--only", "^control-en$"], ["smoke.mjs"], ["descriptions.mjs"]])
      assert.deepEqual([seen(script, ...args), seen(script, ...args, "--clean")], [["unset"], ["1"]], script);
    // entry.mjs starts no session while the entry skill is as at --base.
    const entry = spawnSync(process.execPath, [join(here, "entry.mjs"), "--runs", "1", "--clean"], { encoding: "utf8", env });
    assert.match(entry.stdout, /^instructions: none$/m, entry.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("invoke.mjs --only runs just the cases whose id it matches", () => {
  const run = spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^(control-en|small-ko)$"], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "turns" } });
  assert.deepEqual(run.stdout.match(/^(ok  |MISS) [^:]+/gm), ["MISS small-ko", "MISS control-en"], run.stdout + run.stderr);
});

test("invoke.mjs appends the --app-prompt file to each session, and warns when there is none", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-app-prompt-"));
  writeFileSync(join(dir, "app guidance.txt"), "APP\n");
  const run = (...extra) => spawnSync(process.execPath, [join(here, "invoke.mjs"), "--runs", "1", "--only", "^control-en$", ...extra], { encoding: "utf8", env: { ...process.env, FAKE_CLAUDE: "append" } }).stdout;
  const withFile = run("--app-prompt", join(dir, "app guidance.txt"));
  const without = run();
  rmSync(dir, { recursive: true, force: true });
  assert.match(withFile, /^MISS control-en: expected none, got APP$/m, withFile);
  assert.doesNotMatch(withFile, /no --app-prompt/);
  assert.match(without, /^MISS control-en: expected none, got no-append$/m);
  assert.match(without, /^no --app-prompt: /m);
});

test("descriptions.mjs shows the score of the skills the model sees apart from the whole", () => {
  const r = spawnSync(process.execPath, [join(here, "descriptions.mjs"), "--named", "--runs", "2"], { env: { ...process.env, FAKE_CLAUDE: "help" }, encoding: "utf8" });
  const requests = readFileSync(join(here, "requests.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).expected);
  const seen = requests.filter((id) => ["empstack", "help", "diagram", "adaptive-autocompact", "prompt-overlay"].includes(id.replace("skill:", "")));
  const right = seen.filter((id) => id === "skill:help").length;
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`working tree: ${((100 * right) / requests.length).toFixed(1)}% `));
  assert.ok(r.stdout.includes(`the 5 skills the model sees: ${((100 * right) / seen.length).toFixed(1)}% (`) && r.stdout.includes(`), ${seen.length} requests`), r.stdout);
});
