#!/usr/bin/env node
// Does installing empstack change whether a real task gets done, and what it costs?
// Each task is a fix commit of another project. A session gets the commit's parent and a
// short report of the bug, and passes when the project's whole test suite passes with
// every test file put back as the fix commit has it. Each task runs once in Claude Code
// alone and once with a copy of this checkout's plugin, from the same starting copy.
// Sessions are live-check's kind (no user settings, no MCP servers, scratch empstack
// state), so the plugin is the only difference. One uncounted warm-up session per side
// fills the prompt cache first, so neither side pays the other's first cache write.
// The rules for picking tasks and for reading the result: dev/tools/task-bench.md.
//   node dev/tools/task-bench.mjs pick --spec <file> --repo <clone> [--count 10]
//   node dev/tools/task-bench.mjs run --spec <file> --repo <clone> --model opus --effort medium [--conc 2] [--only t01,t02] [--arms on,off] [--out <dir>]
//   node dev/tools/task-bench.mjs judge --results <dir>/results.jsonl
// The spec is JSON: { source: <url>, branch, head, setup: [argv], test: [argv], tasks: [{ id, sha, subject, prompt }] }.
// pick records head and fills tasks with empty prompts; write each prompt by the rules before any run.
// Needs a signed-in claude CLI.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { baseEnv, copyCheckout, hostPath, parseStream, which } from "./live-check.mjs";
import { git as gitHere, isMain } from "./measure.mjs";

const WIN = process.platform === "win32";
const SESSION_TIMEOUT_MS = 45 * 60_000;
const SUITE_TIMEOUT_MS = 15 * 60_000;
const MIN_TASKS = 10;
const ONE_SIDED = 6;
const SAME_WAY = 0.8;

export const isTest = (file) => /(^|\/)(tests?|__tests__)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const isSource = (file) =>
  !isTest(file) && !/(^|\/)\.github\//.test(file) && !/\.(md|txt)$/i.test(file) && !/(^|\/)(package(-lock)?\.json|LICENSE[^/]*)$/i.test(file);

// A fix that edits one to three existing source files and changes a test. A new source
// file would give the fix's tests a module name no bug report carries.
export function eligible(changes) {
  const tests = changes.filter((c) => isTest(c.file)).map((c) => c.file);
  const sources = changes.filter((c) => isSource(c.file));
  if (!tests.length || !sources.length || sources.length > 3 || sources.some((c) => c.status !== "M")) return undefined;
  return { tests, sources: sources.map((c) => c.file) };
}

const total = (t) => t.input + t.cacheWrite + t.cacheRead + t.output;

// The pre-registered reading of a run: later rows for a task and side replace earlier ones.
export function judge(rows) {
  const last = new Map(rows.map((r) => [`${r.task} ${r.arm}`, r]));
  const ids = [...new Set(rows.map((r) => r.task))].sort();
  const missing = ids.flatMap((t) => ["on", "off"].filter((arm) => !last.get(`${t} ${arm}`)?.result).map((arm) => `${t} ${arm}`));
  const pairs = ids.map((t) => ({ on: last.get(`${t} on`), off: last.get(`${t} off`) })).filter((p) => p.on?.result && p.off?.result);
  const n = pairs.length;
  const count = (f) => pairs.filter(f).length;
  const onOnly = count((p) => p.on.pass && !p.off.pass);
  const offOnly = count((p) => p.off.pass && !p.on.pass);
  const call = onOnly >= ONE_SIDED && !offOnly ? "on" : offOnly >= ONE_SIDED && !onOnly ? "off" : "none";
  const direction = (value) => {
    const lower = count((p) => value(p.on) < value(p.off));
    const higher = count((p) => value(p.on) > value(p.off));
    const need = Math.ceil(SAME_WAY * n);
    return { onLower: lower, onHigher: higher, call: n && lower >= need ? "on lower" : n && higher >= need ? "on higher" : "none" };
  };
  const pass = { on: count((p) => p.on.pass), off: count((p) => p.off.pass), onOnly, offOnly, call };
  const cost = direction((r) => r.cost);
  return {
    n, missing, pass, cost,
    turns: direction((r) => r.turns),
    tokens: direction((r) => total(r.tokens)),
    readme: !missing.length && n >= MIN_TASKS && cost.call === "on lower" && call !== "off",
  };
}

const out = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 }).stdout;
const blob = (cwd, args) => spawnSync("git", args, { cwd, maxBuffer: 1 << 28 }).stdout;
// npm and npx are .cmd shims on Windows, which only a shell runs.
const runArgv = (argv, cwd, timeout = SUITE_TIMEOUT_MS) => {
  const opts = { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28, timeout };
  if (!WIN) return spawnSync(argv[0], argv.slice(1), opts);
  return spawnSync(argv.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" "), { ...opts, shell: true });
};

function must(r, what) {
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status}): ${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-800)}`);
}

// The project at `ref` with its setup run, committed once so a session can diff its own work.
export function snapshot(spec, ref, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  must(spawnSync("tar", ["-xf", "-"], { cwd: dir, input: blob(spec.repo, ["archive", "--format=tar", ref]), maxBuffer: 1 << 30 }), `unpacking ${ref}`);
  if (spec.setup?.length) must(runArgv(spec.setup, dir), `${spec.setup.join(" ")} at ${ref}`);
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-qm", "start"]])
    must(spawnSync("git", args, { cwd: dir, encoding: "utf8" }), `git ${args[0]}`);
}

// Keeps the session's diff, puts every test file back as the fix has it, and runs the suite.
export function grade(spec, task, dir) {
  spawnSync("git", ["add", "-A"], { cwd: dir });
  const diff = out(dir, ["diff", "--cached", "--binary", "HEAD"]);
  for (const file of out(spec.repo, ["ls-tree", "-r", "--name-only", task.sha]).split("\n").filter(isTest)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), blob(spec.repo, ["show", `${task.sha}:${file}`]));
  }
  const r = runArgv(spec.test, dir);
  return { pass: r.status === 0, diff, tail: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-6).join("\n") };
}

function pick(spec, specFile, count, scratch, written) {
  const kept = new Map((spec.tasks ?? []).map((t) => [t.sha, t]));
  const head = spec.head ?? out(spec.repo, ["rev-parse", "--short", spec.branch ?? "main"]).trim();
  const tasks = [];
  for (const line of out(spec.repo, ["log", "--no-merges", "--format=%h%x09%s", head]).split("\n").filter(Boolean)) {
    if (tasks.length >= count) break;
    const [sha, subject] = line.split("\t");
    if (!/^fix(\([^)]*\))?!?:/i.test(subject)) continue;
    const changes = out(spec.repo, ["show", "--name-status", "--format=", sha]).split("\n").filter(Boolean).map((l) => ({ status: l[0], file: l.split("\t").at(-1) }));
    if (!eligible(changes)) continue;
    const task = { id: `t${String(tasks.length + 1).padStart(2, "0")}`, sha, subject };
    const before = join(scratch, `${sha}-parent`);
    const after = join(scratch, `${sha}-fix`);
    let verdict;
    try {
      snapshot(spec, `${sha}^`, before);
      snapshot(spec, sha, after);
      const [a, b] = [grade(spec, task, before), grade(spec, task, after)];
      verdict = a.pass ? "skip: the parent already passes" : !b.pass ? `skip: the fix fails\n${b.tail}` : "take";
    } catch (e) {
      verdict = `skip: ${e.message.split("\n")[0]}`;
    }
    console.log(`${sha} ${subject}\n  ${verdict}`);
    if (verdict === "take") tasks.push({ ...task, prompt: kept.get(sha)?.prompt ?? "" });
  }
  writeFileSync(specFile, `${JSON.stringify({ ...written, head, tasks }, null, 2)}\n`);
  console.log(`${tasks.length} tasks written to ${specFile}; write each prompt before any run.`);
}

function session(ctx, { cwd, dir, prompt, plugin, extra = [] }) {
  mkdirSync(dir, { recursive: true });
  const argv = [
    "-p", "--model", ctx.model, "--effort", ctx.effort, "--setting-sources", "project,local", "--strict-mcp-config",
    "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions",
    ...(plugin ? ["--plugin-dir", plugin] : []), ...extra,
  ];
  const env = {
    ...ctx.env,
    EMPSTACK_STATE_DIR: join(dir, "state"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
    EMPSTACK_SWITCHES_FILE: join(dir, "no-switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "no-language.json"),
  };
  const viaCmd = WIN && /\.(cmd|bat)$/i.test(ctx.claude);
  const [file, list, opts] = viaCmd ? [[`"${ctx.claude}"`, ...argv.map((a) => `"${a}"`)].join(" "), [], { shell: true }] : [ctx.claude, argv, {}];
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(file, list, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], ...opts });
    let text = "";
    let err = "";
    const timer = setTimeout(() => {
      err += "timed out. ";
      if (WIN) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      else child.kill("SIGKILL");
    }, SESSION_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (c) => (text += c));
    child.stderr.setEncoding("utf8").on("data", (c) => (err += c));
    child.stdin.on("error", () => {});
    child.on("error", (e) => (err += e.message));
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(dir, "stream.jsonl"), text);
      done({ code, err, seconds: Math.round((Date.now() - started) / 1000), ...parseStream(text) });
    });
    child.stdin.end(prompt);
  });
}

function tokensOf(result) {
  const t = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  for (const u of Object.values(result?.modelUsage ?? {})) {
    t.input += u.inputTokens ?? 0;
    t.cacheWrite += u.cacheCreationInputTokens ?? 0;
    t.cacheRead += u.cacheReadInputTokens ?? 0;
    t.output += u.outputTokens ?? 0;
  }
  return t;
}

async function runAll(spec, opts) {
  const missing = spec.tasks.filter((t) => !t.prompt?.trim());
  if (missing.length) throw new Error(`no prompt yet for ${missing.map((t) => t.id).join(", ")}`);
  const only = opts.only?.split(",");
  const tasks = spec.tasks.filter((t) => !only || only.includes(t.id));
  const arms = opts.arms.split(",");
  const root = resolve(opts.out);
  mkdirSync(root, { recursive: true });
  const path = hostPath();
  const ctx = { claude: which("claude", path), env: baseEnv(path), model: opts.model, effort: opts.effort };
  const plugin = copyCheckout(join(root, "plugin", "empstack"));
  const commit = `${gitHere(["rev-parse", "--short", "HEAD"]).trim()}${gitHere(["status", "--porcelain", "--", "plugin"]).trim() ? "+dirty" : ""}`;
  const results = join(root, "results.jsonl");
  console.log(`plugin ${commit}, ${opts.model} ${opts.effort}, results in ${results}`);

  for (const arm of arms) {
    const cwd = join(root, `warmup-${arm}`, "work");
    mkdirSync(cwd, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd });
    const w = await session(ctx, { cwd, dir: dirname(cwd), prompt: "Reply with the single word OK.", plugin: arm === "on" ? plugin : undefined, extra: ["--max-turns", "1"] });
    console.log(`warm-up ${arm}: ${w.result ? "ok" : `no result (exit ${w.code}) ${w.err.trim().slice(-300)}`}`);
    if (!w.result) throw new Error(`the ${arm} warm-up session failed; fix that before spending on tasks`);
  }

  // Each task alternates which side starts, so neither side always runs into the other's load.
  const jobs = tasks.flatMap((task, i) => (i % 2 ? [...arms].reverse() : arms).map((arm) => ({ task, arm })));
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { task, arm } = jobs[next++];
      const dir = join(root, `${task.id}-${arm}`);
      const cwd = join(dir, "work");
      snapshot(spec, `${task.sha}^`, cwd);
      const s = await session(ctx, { cwd, dir, prompt: task.prompt, plugin: arm === "on" ? plugin : undefined });
      const g = grade(spec, task, cwd);
      writeFileSync(join(dir, "diff.patch"), g.diff);
      const row = {
        task: task.id, arm, sha: task.sha, plugin: commit, model: opts.model, effort: opts.effort, session: s.sessionId,
        exit: s.code, result: Boolean(s.result), pass: g.pass, cost: s.result?.total_cost_usd ?? s.cost, turns: s.result?.num_turns,
        seconds: s.seconds, tokens: tokensOf(s.result), err: s.result ? undefined : s.err.trim().slice(-300), at: new Date().toISOString(),
      };
      appendFileSync(results, `${JSON.stringify(row)}\n`);
      console.log(`${task.id} ${arm}: ${g.pass ? "pass" : "fail"} $${row.cost?.toFixed(2)} ${row.turns} turns ${row.seconds}s${row.result ? "" : " NO RESULT"}`);
    }
  };
  await Promise.all(Array.from({ length: Number(opts.conc) }, worker));
}

function report(file) {
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const j = judge(rows);
  const last = new Map(rows.map((r) => [`${r.task} ${r.arm}`, r]));
  console.log("task | on: pass cost turns tokens | off: pass cost turns tokens");
  for (const t of [...new Set(rows.map((r) => r.task))].sort()) {
    const cell = (r) => (r?.result ? `${r.pass ? "pass" : "fail"} $${r.cost.toFixed(2)} ${r.turns} ${Math.round(total(r.tokens) / 1000)}k` : "no result");
    console.log(`${t} | ${cell(last.get(`${t} on`))} | ${cell(last.get(`${t} off`))}`);
  }
  const sum = (arm) => [...last.values()].filter((r) => r.arm === arm && r.result).reduce((s, r) => s + r.cost, 0);
  console.log(`\n${j.n} paired tasks; cost on $${sum("on").toFixed(2)}, off $${sum("off").toFixed(2)}`);
  console.log(`pass: on ${j.pass.on}, off ${j.pass.off}; one-sided ${j.pass.onOnly}:${j.pass.offOnly} -> ${j.pass.call}`);
  for (const k of ["cost", "turns", "tokens"]) console.log(`${k}: on lower in ${j[k].onLower}, higher in ${j[k].onHigher} -> ${j[k].call}`);
  if (j.missing.length) console.log(`rerun first: ${j.missing.join(", ")}`);
  console.log(`README claim allowed: ${j.readme ? "yes" : "no"}`);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      spec: { type: "string" }, repo: { type: "string" }, count: { type: "string", default: String(MIN_TASKS) }, model: { type: "string" }, effort: { type: "string" },
      conc: { type: "string", default: "2" }, only: { type: "string" }, arms: { type: "string", default: "on,off" },
      out: { type: "string", default: join(tmpdir(), "empstack-task-bench") }, results: { type: "string" },
    },
  });
  const [command] = positionals;
  if (command === "judge") return report(values.results ?? join(values.out, "results.jsonl"));
  if (!values.spec || !existsSync(values.spec)) throw new Error("--spec <file> is required");
  if (!values.repo) throw new Error("--repo <clone of the spec's source> is required");
  const written = JSON.parse(readFileSync(values.spec, "utf8"));
  const spec = { ...written, repo: resolve(values.repo) };
  if (command === "pick") return pick(spec, values.spec, Number(values.count), join(resolve(values.out), "pick"), written);
  if (command === "run") {
    if (!values.model || !values.effort) throw new Error("--model and --effort are required");
    return runAll(spec, values);
  }
  throw new Error("usage: task-bench.mjs pick|run|judge (see the head of this file)");
}

if (isMain(import.meta.url))
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
