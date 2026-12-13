#!/usr/bin/env node
// Times the finish check's reach step on one synthetic long transcript, for the
// hooks in this tree and for the hooks at a git revision, and says whether both
// give the same answer. Run from the repo root:
//   node dev/tools/bench-reach.mjs [--base main] [--files 2000] [--mb 5] [--runs 5]
// The repo it builds lives in a temp folder whose path has spaces and Korean
// letters, and some of its file names do too.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { count } from "./measure.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { values: opt } = parseArgs({
  options: {
    base: { type: "string", default: "main" },
    files: { type: "string", default: "2000" },
    mb: { type: "string", default: "5" },
    runs: { type: "string", default: "5" },
  },
});
const FILES = count("files", opt.files);
const BYTES = count("mb", opt.mb) * 1024 * 1024;
const RUNS = count("runs", opt.runs);

let seed = 42;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];

const work = mkdtempSync(join(tmpdir(), "empstack bench 클로드 "));
const root = join(work, "repo");

function buildRepo() {
  const files = [];
  for (let i = 0; i < FILES; i++) {
    const dir = `src/feature${i % 40}${i % 7 === 0 ? "/화면 모음" : ""}`;
    const name = i % 10 === 0 ? `my file ${i}.mjs` : i % 10 === 1 ? `화면${i}.mjs` : `file${i}.mjs`;
    files.push(`${dir}/${name}`);
  }
  const write = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  write("lib.mjs", 'export function greet(name) {\n  return "hi " + name;\n}\n');
  for (const f of files) write(f, 'import { greet } from "../../lib.mjs";\ngreet("x");\n');
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "bench@example.com");
  git("config", "user.name", "bench");
  git("config", "core.autocrlf", "false");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return files;
}

function buildTranscript(files) {
  const lines = [{ type: "user", message: { role: "user", content: "greet 이름을 바꿔 줘." } }];
  let id = 0;
  let bytes = 0;
  const push = (name, input, content) => {
    const use = { type: "assistant", message: { content: [{ type: "tool_use", id: `t${++id}`, name, input }] } };
    const result = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${id}`, content }] } };
    lines.push(use, result);
    bytes += JSON.stringify(use).length + JSON.stringify(result).length + 2;
  };
  const gitBash = (p) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const words = ["const", "value", "return", "import", "파일", "변경", "확인", "함수", "export", "await", "result", "경로"];
  const filler = () => {
    const rows = [];
    for (let r = 0; r < 40; r++) {
      const kind = random();
      if (kind < 0.3) rows.push(`import { ${pick(words)} } from "./${pick(words)}.mjs";`);
      else if (kind < 0.5) rows.push(`// ${pick(words)} ${pick(words)} ${pick(words)}를 ${pick(words)}함`);
      else rows.push(`  ${pick(words)} ${pick(words)} = ${pick(words)}(${Math.floor(random() * 1000)});`);
    }
    return rows.map((row, n) => `${n + 1}\t${row}`).join("\n");
  };
  while (bytes < BYTES) {
    const roll = random();
    const file = pick(files);
    if (roll < 0.04) push("Read", { file_path: join(root, file) }, filler());
    else if (roll < 0.06) push("Bash", { command: `cat "${gitBash(join(root, file))}"` }, filler());
    else if (roll < 0.1) {
      const listed = Array.from({ length: 30 }, () => pick(files));
      push("Bash", { command: "git ls-files other" }, listed.map((f) => (random() < 0.8 ? `other/${f}` : `${f}.bak`)).join("\n"));
    } else if (roll < 0.12) push("Grep", { pattern: "greet", path: root }, `./${file}:2:greet("x");`);
    else push("Bash", { command: `node ${pick(words)}.mjs` }, filler());
  }
  push("Edit", { file_path: join(root, "lib.mjs"), old_string: "export function greet(name) {", new_string: "export function welcome(name) {" }, "ok");
  return lines;
}

function hooksAt(rev) {
  const dir = join(work, `hooks-${rev.replace(/[^\w.-]/g, "_")}`);
  const list = execFileSync("git", ["-C", here, "ls-tree", "-r", "--name-only", rev, "--", "plugin/hooks", "dev/tests/hooks/node-io.mjs"], { encoding: "utf8" });
  for (const path of list.split("\n").filter((p) => p)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), execFileSync("git", ["-C", here, "show", `${rev}:${path}`]));
  }
  return join(dir, "plugin", "hooks");
}

const ms = (start) => Number(process.hrtime.bigint() - start) / 1e6;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function time(hooks, lines, transcript) {
  const load = (name) => import(pathToFileURL(join(hooks, "lib", name)).href);
  const { unvisitedUses } = await load("reach.mjs");
  const nodeIo = (await load("../../../dev/tests/hooks/node-io.mjs").catch(() => undefined))?.nodeIo;
  const io = nodeIo?.();
  const handle = (await load("events.mjs").catch(() => undefined))?.handle;
  const inModule = !JSON.parse(readFileSync(join(hooks, "hooks.json"), "utf8")).hooks?.Stop;
  const inProcess = [];
  let found;
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    found = await unvisitedUses(lines, io);
    inProcess.push(ms(start));
  }
  const hook = [];
  let context;
  for (let i = 0; i < RUNS; i++) {
    const env = {
      ...process.env,
      EMPSTACK_STATE_DIR: mkdtempSync(join(work, "state-")),
      EMPSTACK_SWITCHES_FILE: join(work, "no-switches.md"),
      EMPSTACK_LANGUAGE_FILE: join(work, "no-language.json"),
    };
    const input = { session_id: "bench", transcript_path: transcript, cwd: root, hook_event_name: "Stop", stop_hook_active: false };
    const moduleIo = inModule && nodeIo(env);
    const start = process.hrtime.bigint();
    if (inModule) context = (await handle(input, moduleIo)).map((answer) => answer.context).join("\n\n");
    else context = JSON.parse(spawnSync(process.execPath, [join(hooks, "guard.mjs")], { input: JSON.stringify(input), env, encoding: "utf8" }).stdout).hookSpecificOutput?.additionalContext;
    hook.push(ms(start));
  }
  return { inProcess, hook, found, context };
}

try {
  const files = buildRepo();
  const lines = buildTranscript(files);
  const transcript = join(work, "transcript.jsonl");
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const grepArgs = ["-C", root, "grep", "--no-line-number", "--no-column", "--no-color", "-I", "-o", "-w", "-F", "-z", "-e", "greet", "--", "*.mjs"];
  const grepMs = [];
  for (let i = 0; i < RUNS; i++) {
    const start = process.hrtime.bigint();
    spawnSync("git", grepArgs, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    grepMs.push(ms(start));
  }

  const base = await time(hooksAt(opt.base), lines, transcript);
  const head = await time(join(here, "plugin", "hooks"), lines, transcript);
  const mb = (Buffer.byteLength(lines.map((l) => JSON.stringify(l)).join("\n")) / 1024 / 1024).toFixed(1);
  console.log(`Input: ${mb} MB transcript, ${FILES} files that use the renamed name, ${RUNS} runs each.`);
  console.log(`git grep alone: median ${median(grepMs).toFixed(0)} ms.`);
  console.log(`unvisitedUses   ${opt.base}: median ${median(base.inProcess).toFixed(0)} ms   this tree: median ${median(head.inProcess).toFixed(0)} ms`);
  console.log(`Stop hook       ${opt.base}: median ${median(base.hook).toFixed(0)} ms   this tree: median ${median(head.hook).toFixed(0)} ms`);
  console.log(`Unopened callers: ${head.found?.files.length ?? "none"} listed, ${head.found?.wide.map((w) => `${w.name} in ${w.count}`).join(", ") || "no wide name"}.`);
  const same = isDeepStrictEqual(base.found, head.found) && base.context === head.context;
  console.log(same ? "Same answer from both." : "The answers differ.");
  process.exitCode = same ? 0 : 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
