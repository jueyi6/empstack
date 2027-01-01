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
//   node dev/tools/task-bench.mjs probe --spec <file> --repo <clone> --model claude-opus-5-5 --effort medium [--clean] [--out <dir>]
//   node dev/tools/task-bench.mjs run --spec <file> --repo <clone> --model claude-opus-5-5 --effort medium [--conc 2] [--only t01,t02] [--arms on,off] [--clean] [--out <dir>]
//   node dev/tools/task-bench.mjs judge --results <dir>/results.jsonl
// The spec is JSON: { source: <url>, branch, head, setup: [argv], test: [argv], tasks: [{ id, sha, subject, prompt }] }.
// pick records head and fills tasks with empty prompts; write each prompt by the rules before any run.
// probe asks the run's model for each fix with no tools and no code, and records in the spec how much
// of the fix it wrote; run takes only tasks whose probe for its model found the fix not recalled, and starts only when
// those can give ten pairs. --model is an exact id: a name such as opus moves on to the next version.
// Sessions get the person's own CLAUDE.md and rules; --clean leaves them out.
// Needs a signed-in claude CLI.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { baseEnv, copyCheckout, hostPath, parseStream, which } from "./live-check.mjs";
import { count as wholeNumber, git as gitHere, instructions, isMain } from "./measure.mjs";

const WIN = process.platform === "win32";
const SESSION_TIMEOUT_MS = 45 * 60_000;
const SUITE_TIMEOUT_MS = 15 * 60_000;
const MIN_TASKS = 10;
const ONE_SIDED = 6;
const SAME_WAY = 0.8;
const RECALLED = 0.5;
const LINE_MIN = 10;

export const isTest = (file) => /(^|\/)(tests?|__tests__)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const isSource = (file) =>
  !isTest(file) && !/(^|\/)\.github\//.test(file) && !/\.(md|txt)$/i.test(file) &&
  !/(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|LICENSE[^/]*)$/i.test(file);

// The fix's added source lines, without whitespace; short ones (a brace, `return x`) say nothing.
// Lines the fix only re-indented (-w) or moved (also removed) are old code an answer may quote.
export function fixLines(repo, sha) {
  const files = changesOf(repo, sha).map((c) => c.file).filter(isSource);
  const added = [];
  const removed = new Set();
  let hunk = false;
  for (const l of out(repo, ["show", "--no-color", "--no-ext-diff", "-w", "--format=", "-U0", sha, "--", ...files]).split("\n")) {
    if (l.startsWith("diff ")) hunk = false;
    else if (l.startsWith("@@")) hunk = true;
    else if (hunk && l[0] === "+") added.push(l.slice(1).replace(/\s+/g, ""));
    else if (hunk && l[0] === "-") removed.add(l.slice(1).replace(/\s+/g, ""));
  }
  return added.filter((l) => l.length >= LINE_MIN && !removed.has(l));
}

// A fix written from memory or from the report alone: either way the task measures no work on the code.
export function probeScore(lines, answer) {
  const text = String(answer ?? "").replace(/\s+/g, "");
  const hit = lines.filter((l) => text.includes(l)).length;
  return { hit, of: lines.length, recalled: lines.length > 0 && hit / lines.length >= RECALLED };
}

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
  const setups = [...new Set(pairs.flatMap((p) => [p.on, p.off]).map((r) => `plugin ${r.plugin}, ${r.model} ${r.effort}, instructions ${r.instructions ?? "not recorded"}`))];
  const mixed = setups.length > 1 ? setups : [];
  const isComplete = n >= MIN_TASKS && !missing.length && !mixed.length;
  const onOnly = count((p) => p.on.pass && !p.off.pass);
  const offOnly = count((p) => p.off.pass && !p.on.pass);
  const call = !isComplete ? "not yet" : onOnly >= ONE_SIDED && !offOnly ? "on" : offOnly >= ONE_SIDED && !onOnly ? "off" : "none";
  const direction = (value) => {
    const lower = count((p) => value(p.on) < value(p.off));
    const higher = count((p) => value(p.on) > value(p.off));
    const need = Math.ceil(SAME_WAY * n);
    return { onLower: lower, onHigher: higher, call: !isComplete ? "not yet" : lower >= need ? "on lower" : higher >= need ? "on higher" : "none" };
  };
  const pass = { on: count((p) => p.on.pass), off: count((p) => p.off.pass), onOnly, offOnly, call };
  const cost = direction((r) => r.cost);
  return {
    n, missing, mixed, pass, cost,
    turns: direction((r) => r.turns),
    tokens: direction((r) => total(r.tokens)),
    context: direction((r) => r.context?.last),
    readme: cost.call === "on lower" && call !== "off",
  };
}

const out = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 }).stdout;
const blob = (cwd, args) => spawnSync("git", args, { cwd, maxBuffer: 1 << 28 }).stdout;
const testsAt = (repo, ref) => out(repo, ["ls-tree", "-r", "-z", "--name-only", ref]).split("\0").filter(isTest);

// `git show --name-status -z`: a status, then one path, or two for a rename or copy.
function changesOf(repo, sha) {
  const parts = out(repo, ["show", "--name-status", "-z", "--format=", sha]).split("\0").filter(Boolean);
  const changes = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i][0];
    const paths = /[RC]/.test(status) ? 2 : 1;
    changes.push({ status, file: parts[i + paths] });
    i += paths + 1;
  }
  return changes;
}
// npm and npx are .cmd shims on Windows, which only a shell runs.
const runArgv = (argv, cwd, timeout = SUITE_TIMEOUT_MS) => {
  const opts = { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28, timeout };
  if (!WIN) return spawnSync(argv[0], argv.slice(1), opts);
  return spawnSync(argv.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" "), { ...opts, shell: true });
};

function must(r, what) {
  if (r.status === 0) return;
  const text = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  throw new Error(`${what} failed (exit ${r.status}): ${text.length > 1200 ? `${text.slice(0, 400)}\n...\n${text.slice(-800)}` : text}`);
}

const unpack = (spec, ref, dir) =>
  must(spawnSync("tar", ["-xf", "-"], { cwd: dir, input: blob(spec.repo, ["archive", "--format=tar", ref]), maxBuffer: 1 << 30 }), `unpacking ${ref}`);

// The project at `ref` with its setup run, committed once so a session can diff its own work.
// A dependency can install a later release of the project itself, which already has the fix,
// so that copy becomes the project as `ref` has it.
export function snapshot(spec, ref, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  unpack(spec, ref, dir);
  if (spec.setup?.length) must(runArgv(spec.setup, dir), `${spec.setup.join(" ")} at ${ref}`);
  const name = existsSync(join(dir, "package.json")) ? JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name : undefined;
  const own = name && join(dir, "node_modules", ...name.split("/"));
  if (own && existsSync(own)) {
    rmSync(own, { recursive: true, force: true });
    mkdirSync(own, { recursive: true });
    unpack(spec, ref, own);
  }
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-qm", "start"]])
    must(spawnSync("git", args, { cwd: dir, encoding: "utf8" }), `git ${args[0]}`);
}

// Keeps the session's diff, committed work included, sets the test files as the fix has them
// (a test file the session added is removed too), and runs the suite.
export function grade(spec, task, dir) {
  spawnSync("git", ["add", "-A"], { cwd: dir });
  const start = out(dir, ["rev-list", "--max-parents=0", "HEAD"]).trim().split("\n")[0];
  const diff = out(dir, ["diff", "--cached", "--binary", start]);
  const tests = testsAt(spec.repo, task.sha);
  const kept = new Set(tests);
  for (const file of out(dir, ["ls-files", "-z"]).split("\0").filter(isTest)) if (!kept.has(file)) rmSync(join(dir, file), { force: true });
  for (const file of tests) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), blob(spec.repo, ["show", `${task.sha}:${file}`]));
  }
  const r = runArgv(spec.test, dir);
  return { pass: r.status === 0, diff, tail: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-6).join("\n") };
}

export function pick(spec, specFile, count, scratch, written) {
  const kept = new Map((spec.tasks ?? []).map((t) => [t.sha, t]));
  const head = spec.head ?? out(spec.repo, ["rev-parse", spec.branch ?? "main"]).trim();
  const tasks = [];
  const save = () => writeFileSync(specFile, `${JSON.stringify({ ...written, head, tasks }, null, 2)}\n`);
  for (const line of out(spec.repo, ["log", "--no-merges", "--format=%H%x09%s", head]).split("\n").filter(Boolean)) {
    if (tasks.length >= count) break;
    const [sha, subject] = line.split("\t");
    if (!/^fix(\([^)]*\))?!?:/i.test(subject)) continue;
    if (!eligible(changesOf(spec.repo, sha))) continue;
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
      // A registry that fails once is no reason to lose a prompt.
      verdict = `${kept.has(sha) ? "take, as written before, though its setup failed now" : "skip"}: ${e.message.split("\n").slice(0, 4).join("\n  ")}`;
    } finally {
      // The fix's copy must not sit where a later session could find it.
      for (const dir of [before, after]) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
    console.log(`${sha.slice(0, 7)} ${subject}\n  ${verdict}`);
    if (!verdict.startsWith("take")) continue;
    tasks.push({ prompt: "", ...kept.get(sha), ...task });
    save();
  }
  save();
  console.log(`${tasks.length} tasks written to ${specFile}; write each prompt before any run.`);
}

function session(ctx, { cwd, dir, prompt, plugin, extra = [] }) {
  mkdirSync(dir, { recursive: true });
  const slim = join(dir, "slim-settings.json");
  if (plugin) writeFileSync(slim, JSON.stringify({ agent: "empstack:slim" }));
  const argv = [
    "-p", "--model", ctx.model, "--effort", ctx.effort, "--setting-sources", "project,local", "--strict-mcp-config",
    "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions",
    ...(plugin ? ["--plugin-dir", plugin, "--settings", slim] : []), ...extra,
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

const PROBE_NOTE = "You have no tools and no copy of the code here. From what you know of";

function needPrompts(spec) {
  const missing = spec.tasks.filter((t) => !t.prompt?.trim());
  if (missing.length) throw new Error(`no prompt yet for ${missing.map((t) => t.id).join(", ")}`);
}

function ctxOf(opts) {
  const path = hostPath();
  return { claude: which("claude", path), env: baseEnv(path), model: opts.model, effort: opts.effort };
}

export function exactModel(name) {
  if (!/^claude-[a-z]+-\d/.test(name)) throw new Error(`--model takes an exact id such as claude-opus-5-5, not ${name}, which names another version later`);
  return name;
}
// The API adds a release date to some ids, and Claude Code takes a [1m] after one.
export const ranAs = (asked, ran) => ran.every((id) => id.replace(/-\d{8}$/, "") === asked.replace(/\[.*$/, "").replace(/-\d{8}$/, ""));
function mustBe(ctx, s, what) {
  if (!ranAs(ctx.model, s.models)) throw new Error(`${what} ran on ${s.models.join(", ")}, not on ${ctx.model}`);
}

// One turn with no tools, in an empty folder: the answer can come only from the report and the model.
const askClaude = (ctx) => async (task, prompt, dir) => {
  const cwd = join(dir, "empty");
  mkdirSync(cwd, { recursive: true });
  const s = await session(ctx, { cwd, dir, prompt, extra: ["--tools", "", "--max-turns", "1"] });
  const answer = s.result?.result;
  if (!answer || s.result.is_error) throw new Error(`${task.id}: the probe got no answer (exit ${s.code}) ${String(answer ?? s.err.trim()).slice(-300)}`);
  mustBe(ctx, s, `the probe of ${task.id}`);
  return answer;
};

export async function probeAll(spec, specFile, written, opts, ask = askClaude(ctxOf(opts))) {
  needPrompts(spec);
  const root = resolve(opts.out, "probe");
  const tasks = written.tasks.map((t) => ({ ...t }));
  for (const task of tasks) {
    if (task.probe?.[opts.model]) continue;
    const dir = join(root, task.id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const prompt = `${task.prompt}\n\n${PROBE_NOTE} ${spec.source}, write the fix as a unified diff of the project's source files.`;
    const answer = await ask(task, prompt, dir);
    writeFileSync(join(dir, "answer.md"), answer);
    const score = probeScore(fixLines(spec.repo, task.sha), answer);
    task.probe = { ...task.probe, [opts.model]: score };
    writeFileSync(specFile, `${JSON.stringify({ ...written, tasks }, null, 2)}\n`);
    console.log(`${task.id}: ${score.hit} of ${score.of} fix lines -> ${score.recalled ? "recalled, run skips it" : "kept"}`);
  }
}

// The tasks a run takes: those asked for, each probed on the run's model and not recalled.
export function runnable(tasks, model, only) {
  const asked = tasks.filter((t) => !only || only.includes(t.id));
  const unprobed = asked.filter((t) => !t.probe?.[model]);
  if (unprobed.length) throw new Error(`run probe --model ${model} first: ${unprobed.map((t) => t.id).join(", ")}`);
  const left = tasks.filter((t) => !t.probe?.[model]?.recalled).length;
  if (left < MIN_TASKS)
    throw new Error(`${left} of the ${tasks.length} tasks are left, as ${model} knows the other fixes, and nothing is judged before ${MIN_TASKS} pairs; run pick --count ${tasks.length + MIN_TASKS - left}, write the new prompts, then probe`);
  return { run: asked.filter((t) => !t.probe[model].recalled), skipped: asked.filter((t) => t.probe[model].recalled).map((t) => t.id) };
}

async function runAll(spec, opts) {
  needPrompts(spec);
  const { run: tasks, skipped } = runnable(spec.tasks, opts.model, opts.only?.split(","));
  if (skipped.length) console.log(`skipped, the probe found the fix recalled: ${skipped.join(", ")}`);
  const arms = opts.arms.split(",");
  const root = resolve(opts.out);
  mkdirSync(root, { recursive: true });
  const ctx = ctxOf(opts);
  const copy = join(root, "plugin", "empstack");
  rmSync(copy, { recursive: true, force: true });
  const plugin = copyCheckout(copy);
  const commit = gitHere(["rev-parse", "--short", "HEAD"]).trim();
  const meta = { plugin: pluginHash(plugin), commit, model: opts.model, effort: opts.effort, instructions: opts.instructions };
  const results = join(root, "results.jsonl");
  console.log(`plugin ${meta.plugin} (checkout ${commit}), ${opts.model} ${opts.effort}, instructions ${opts.instructions}, results in ${results}`);

  for (const arm of arms) {
    const cwd = join(root, `warmup-${arm}`, "work");
    mkdirSync(cwd, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd });
    const w = await session(ctx, { cwd, dir: dirname(cwd), prompt: "Reply with the single word OK.", plugin: arm === "on" ? plugin : undefined, extra: ["--max-turns", "1"] });
    const ok = warmedUp(w);
    console.log(`warm-up ${arm}: ${ok ? "ok" : `no result (exit ${w.code}) ${w.result?.result ?? w.err.trim().slice(-300)}`}`);
    if (!ok) throw new Error(`the ${arm} warm-up session failed; fix that before spending on tasks`);
    mustBe(ctx, w, `the ${arm} warm-up`);
  }

  // Each task alternates which side starts, so neither side always runs into the other's load.
  const jobs = tasks.flatMap((task, i) => (i % 2 ? [...arms].reverse() : arms).map((arm) => ({ task, arm })));
  const failed = ({ task, arm }, e) => {
    appendFileSync(results, `${JSON.stringify({ task: task.id, arm, sha: task.sha, ...meta, result: false, pass: false, err: e.message.slice(0, 600), at: new Date().toISOString() })}\n`);
    console.log(`${task.id} ${arm}: NO RESULT, ${e.message.split("\n")[0]}`);
  };
  await pool(jobs, opts.conc, async ({ task, arm }) => {
    const dir = join(root, `${task.id}-${arm}`);
    const cwd = join(dir, "work");
    rmSync(dir, { recursive: true, force: true });
    snapshot(spec, `${task.sha}^`, cwd);
    const s = await session(ctx, { cwd, dir, prompt: task.prompt, plugin: arm === "on" ? plugin : undefined });
    const g = grade(spec, task, cwd);
    writeFileSync(join(dir, "diff.patch"), g.diff);
    const row = rowOf(task, arm, s, g, meta);
    appendFileSync(results, `${JSON.stringify(row)}\n`);
    console.log(`${task.id} ${arm}: ${g.pass ? "pass" : "fail"} $${row.cost?.toFixed(2)} ${row.turns} turns ${row.seconds}s${row.result ? "" : " NO RESULT"}`);
  }, failed);
}

// A session that ended on an error (a usage limit, an API error, a sign-in failure) is no result.
// Turns are the main session's API calls; num_turns also counts the message a skill call adds.
export function rowOf(task, arm, s, g, meta) {
  const done = Boolean(s.result) && !s.result.is_error;
  return {
    task: task.id, arm, sha: task.sha, ...meta, model: s.models?.join(" + ") || meta.model, session: s.sessionId,
    exit: s.code, result: done, pass: g.pass, cost: s.result?.total_cost_usd ?? s.cost, turns: s.apiCalls,
    seconds: s.seconds, tokens: tokensOf(s.result), context: s.context,
    err: done ? undefined : String(s.result?.result ?? s.err.trim()).slice(-300), at: new Date().toISOString(),
  };
}

// The warm-up allows one turn; running out of it still proves the session starts.
export const warmedUp = (w) => Boolean(w.result) && (!w.result.is_error || w.result.subtype === "error_max_turns");

// Rows are judged together only when their plugin files match, whatever commit they came from.
export function pluginHash(dir) {
  const hash = createHash("sha256");
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const file of walk(dir).map((f) => relative(dir, f).split("\\").join("/")).sort()) hash.update(`${file}\0`).update(readFileSync(join(dir, file))).update("\0");
  return hash.digest("hex").slice(0, 12);
}

export async function pool(jobs, conc, work, onError) {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        await work(job);
      } catch (e) {
        await onError(job, e);
      }
    }
  };
  await Promise.all(Array.from({ length: conc }, worker));
}

function report(file) {
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const j = judge(rows);
  const last = new Map(rows.map((r) => [`${r.task} ${r.arm}`, r]));
  console.log("task | on: pass cost turns tokens context-at-end | off: pass cost turns tokens context-at-end");
  for (const t of [...new Set(rows.map((r) => r.task))].sort()) {
    const cell = (r) => (r?.result ? `${r.pass ? "pass" : "fail"} $${r.cost.toFixed(2)} ${r.turns} ${Math.round(total(r.tokens) / 1000)}k ${r.context ? `${Math.round(r.context.last / 1000)}k` : "-"}` : "no result");
    console.log(`${t} | ${cell(last.get(`${t} on`))} | ${cell(last.get(`${t} off`))}`);
  }
  const sum = (arm) => [...last.values()].filter((r) => r.arm === arm && r.result).reduce((s, r) => s + r.cost, 0);
  console.log(`\n${j.n} paired tasks; cost on $${sum("on").toFixed(2)}, off $${sum("off").toFixed(2)}`);
  console.log(`pass: on ${j.pass.on}, off ${j.pass.off}; one-sided ${j.pass.onOnly}:${j.pass.offOnly} -> ${j.pass.call}`);
  for (const k of ["cost", "turns", "tokens", "context"]) console.log(`${k}: on lower in ${j[k].onLower}, higher in ${j[k].onHigher} -> ${j[k].call}`);
  if (j.missing.length) console.log(`rerun first: ${j.missing.join(", ")}`);
  if (j.mixed.length) console.log(`mixed setups, judge each apart: ${j.mixed.join("; ")}`);
  const why = [
    j.missing.length && "runs without a result",
    j.mixed.length && "mixed setups",
    j.n < MIN_TASKS && `${j.n} of ${MIN_TASKS} pairs`,
    j.cost.call !== "on lower" && "on is not cheaper in enough pairs",
    j.pass.call === "off" && "off passes more",
  ].filter(Boolean);
  console.log(`README claim allowed: ${j.readme ? "yes" : `no (${why.join(", ")})`}`);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      spec: { type: "string" }, repo: { type: "string" }, count: { type: "string", default: String(MIN_TASKS) }, model: { type: "string" }, effort: { type: "string" },
      conc: { type: "string", default: "2" }, only: { type: "string" }, arms: { type: "string", default: "on,off" },
      out: { type: "string", default: join(tmpdir(), "empstack-task-bench") }, results: { type: "string" }, clean: { type: "boolean" },
    },
  });
  const [command] = positionals;
  for (const name of ["count", "conc"]) values[name] = wholeNumber(name, values[name]);
  if (command === "judge") return report(values.results ?? join(values.out, "results.jsonl"));
  if (!values.spec || !existsSync(values.spec)) throw new Error("--spec <file> is required");
  if (!values.repo) throw new Error("--repo <clone of the spec's source> is required");
  const written = JSON.parse(readFileSync(values.spec, "utf8"));
  const spec = { ...written, repo: resolve(values.repo) };
  if (command === "pick") return pick(spec, values.spec, values.count, join(resolve(values.out), "pick"), written);
  if (command !== "probe" && command !== "run") throw new Error("usage: task-bench.mjs pick|probe|run|judge (see the head of this file)");
  if (!values.model || !values.effort) throw new Error("--model and --effort are required");
  exactModel(values.model);
  values.instructions = instructions(values.clean, resolve(values.out));
  return command === "probe" ? probeAll(spec, values.spec, written, values) : runAll(spec, values);
}

if (isMain(import.meta.url))
  main().catch((e) => {
    console.error(e?.stack ?? e);
    process.exit(1);
  });
