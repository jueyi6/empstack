#!/usr/bin/env node
// empstack's eval suite: what the plugin claims the model sees and does, asked of
// real sessions by `claude plugin eval` and graded for free (regex and tool calls).
//   node dev/tools/plugin-eval.mjs                 every case on this checkout
//   node dev/tools/plugin-eval.mjs --ablation      each case also without empstack
//   node dev/tools/plugin-eval.mjs --broken        every broken variant, each of which must fail
//   --case <regex>  only those cases      --runs <n>  runs per case, in place of its own
//   --keep  keep the scratch folder: the plugin copies, and each suite's result.json and report
// A case is dev/evals/<name>/: case.yaml for `claude plugin eval`, and check.json:
//   broken       one-edit variants of the plugin ({why, file, find, replace}) that the case
//                must fail on. plugin-eval.test.mjs checks each edit still applies.
//   needsPlugin  the case must fail without empstack; a pass there means its graders
//                measure the model, not the plugin.
//   rate         the case is noisy: its pass rate is printed, and only none passing fails.
// The plugin is a copy of this checkout's plugin/ files in a scratch folder, since
// `claude plugin eval` reads cases from inside the plugin. Each run has its own home,
// config and plugin data, so the person's settings, hooks and memory stay out.
// Sessions are haiku, at most 4 at once; a suite stops at $0.50, which a large --runs can reach. At list price the suite (8 sessions) came to
// $0.02, --broken (11) to $0.02 and --ablation (16) to $0.03. Needs a signed-in claude CLI.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { baseEnv, copyCheckout, hostPath, which } from "./live-check.mjs";
import { count, isMain, root } from "./measure.mjs";
import { pool } from "./task-bench.mjs";

export const EVALS = join(root, "dev", "evals");
const AT_ONCE = 4;
const SUITE_BUDGET_USD = "0.50";

export const loadCases = () =>
  readdirSync(EVALS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, ...JSON.parse(readFileSync(join(EVALS, e.name, "check.json"), "utf8")) }));

export function breakFile(plugin, { file, find, replace }) {
  const path = join(plugin, file);
  const parts = readFileSync(path, "utf8").replaceAll("\r\n", "\n").split(find);
  if (parts.length !== 2) throw new Error(`${file} holds ${JSON.stringify(find)} ${parts.length - 1} times, not once`);
  writeFileSync(path, parts.join(replace));
}

// Claude Code grades a run that reached max_turns, which these cases set low on purpose.
const ran = (run) => !run.error || /maximum number of turns/.test(run.error);
const passes = (run) => ran(run) && run.graders.length > 0 && run.graders.every((g) => g.passed);
const why = (run) => (ran(run) ? run.graders.filter((g) => !g.passed).map((g) => `${g.name}: ${g.explanation}`).join("; ") : run.error);

export function verdict({ rate, needsPlugin }, result) {
  const runs = result?.arms.with ?? [];
  const without = result?.arms.without;
  const passed = runs.filter(passes).length;
  const notes = runs.filter((run) => !passes(run)).map(why);
  let ok = passed > 0 && (rate ? runs.every(ran) : passed === runs.length);
  if (!runs.length) notes.push("no run");
  if (without && !without.every(ran)) {
    ok = false;
    notes.push(...without.filter((run) => !ran(run)).map((run) => `without empstack: ${run.error}`));
  } else if (needsPlugin && without?.some(passes)) {
    ok = false;
    notes.push("passes without empstack too, so it does not measure empstack");
  }
  return { ok, passed, runs: runs.length, without: without && `${without.filter(passes).length}/${without.length}`, notes };
}

export const seenToFail = (result) => {
  const runs = result?.arms.with ?? [];
  return runs.length > 0 && runs.every((run) => ran(run) && !passes(run));
};

const trouble = (problem) => ({ problem, costUsd: 0, find: () => undefined });

export function readResult(file, names, code, said) {
  const tail = said.trim().slice(-600);
  if (!existsSync(file)) return trouble(`claude plugin eval wrote no result (exit ${code}): ${tail}`);
  let result;
  try {
    result = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return trouble(`cannot read ${file} (exit ${code}): ${error.message} ${tail}`);
  }
  const find = (name) => result.cases.find((c) => c.name === name);
  const missing = names.filter((name) => !find(name));
  const problem = result.partial ? `stopped early: ${result.partialReason}` : missing.length ? `no result for ${missing.join(", ")}: ${tail}` : undefined;
  return { problem, costUsd: result.costUsd, version: result.claudeVersion, find };
}

export async function evaluate(ctx, label, names, { edit, args = [], atOnce = 1 }) {
  const dir = join(ctx.scratch, label);
  const plugin = copyCheckout(join(dir, "plugin"));
  for (const name of names) cpSync(join(EVALS, name), join(plugin, "evals", name), { recursive: true });
  try {
    if (edit) breakFile(plugin, edit);
  } catch (error) {
    return trouble(error.message);
  }
  const out = join(dir, "result.json");
  const argv = [
    "plugin", "eval", ".", "--trust-plugin", "--no-publish", "--model", "haiku", "--threshold", "0",
    "--max-cost-usd", SUITE_BUDGET_USD, "--output-dir", "../results", "--json", "../result.json", "-j", String(atOnce), ...args,
  ];
  // Only cmd.exe runs a claude.cmd; every argument here is free of spaces and quotes.
  const viaCmd = /\.(cmd|bat)$/i.test(ctx.claude);
  return new Promise((done) => {
    const [file, list] = viaCmd ? [[`"${ctx.claude}"`, ...argv].join(" "), []] : [ctx.claude, argv];
    const child = spawn(file, list, { cwd: plugin, env: ctx.env, windowsHide: true, shell: viaCmd, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (said += text));
    child.on("error", (error) => (said += error.message));
    child.on("close", (code) => {
      done(readResult(out, names, code, said));
    });
  });
}

async function main() {
  const { values: opts } = parseArgs({
    options: { case: { type: "string", default: "" }, runs: { type: "string" }, ablation: { type: "boolean" }, broken: { type: "boolean" }, keep: { type: "boolean" } },
  });
  if (opts.ablation && opts.broken) throw new Error("--ablation and --broken are separate runs");
  const cases = loadCases().filter((c) => new RegExp(opts.case).test(c.name));
  if (!cases.length) throw new Error(`no case matches ${opts.case}`);
  const runs = opts.runs !== undefined ? ["--runs", String(count("runs", opts.runs))] : [];
  const path = hostPath();
  const claude = which("claude", path);
  if (!claude) throw new Error("claude is not on PATH");
  const scratch = mkdtempSync(join(tmpdir(), "empstack-eval-"));
  // A TokenEconomizer process writes into its session's home after Claude Code removed it, so those homes go into the scratch folder.
  const temp = join(scratch, "temp");
  mkdirSync(temp);
  const ctx = { scratch, claude, env: { ...baseEnv(path), CLAUDE_CODE_EFFORT_LEVEL: "low", TMPDIR: temp, TEMP: temp, TMP: temp } };
  let failed = 0;
  const say = (ok, line, notes = []) => {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
    for (const note of notes) console.log(`       ${note}`);
  };
  let suites;
  try {
    if (opts.broken) {
      const variants = cases.flatMap((c) => c.broken.map((edit, i) => ({ c, edit, label: `${c.name}-${i + 1}` })));
      suites = [];
      const one = async ([i, { c, edit, label }]) => void (suites[i] = await evaluate(ctx, label, [c.name], { edit, args: ["--ablation", "none", ...runs] }));
      await pool([...variants.entries()], AT_ONCE, one, ([i], error) => void (suites[i] = trouble(error.message)));
      for (const [i, { c, edit }] of variants.entries()) {
        const found = suites[i].find(c.name);
        const { passed, runs: n, notes } = verdict(c, found);
        say(!suites[i].problem && seenToFail(found), `${c.name} on "${edit.why}": ${n - passed}/${n} failed`, suites[i].problem ? [suites[i].problem] : notes);
      }
    } else {
      suites = [await evaluate(ctx, "suite", cases.map((c) => c.name), { args: ["--ablation", opts.ablation ? "with-without" : "none", ...runs], atOnce: AT_ONCE })];
      if (suites[0].problem) say(false, suites[0].problem);
      for (const c of cases) {
        const { ok, passed, runs: n, without, notes } = verdict(c, suites[0].find(c.name));
        say(ok, `${c.name}: ${passed}/${n} passed${without ? `, ${without} without empstack` : ""}${c.rate ? " (a rate, fails at none)" : ""}`, notes);
      }
    }
    console.log(`$${suites.reduce((sum, s) => sum + s.costUsd, 0).toFixed(4)} at list price, Claude Code ${suites.find((s) => s.version)?.version ?? "unknown"}, haiku`);
  } finally {
    if (opts.keep) console.log(`kept ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return failed === 0;
}

if (isMain(import.meta.url))
  main().then(
    (ok) => process.exit(ok ? 0 : 1),
    (error) => {
      console.error(error?.stack ?? error);
      process.exit(2);
    },
  );
