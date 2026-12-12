#!/usr/bin/env node
// Times the hooks per event: each command plugin/hooks/hooks.json registers, run
// through sh as Claude Code runs it, with fixture input from
// dev/tests/hooks/fixtures/events.json in scratch state; Stop's te-hook with 0, 50
// and 250 calls waiting in TokenEconomizer's queue; and, in process, the
// hooks module's tool-call and prompt checks. Prints median and p90 ms per case, and per
// event the sum of its cases' medians, so a hook that moved from a command to
// the module, or was added, is compared too.
//   node dev/tools/hook-bench.mjs [--base <ref>] [--runs 15] [--save <name>] [--compare <name>]
// --base runs the same bench in a temporary `git worktree` of <ref>, runs
// interleaved, and exits 1 when a case's median or an event's total is more
// than 10% and 5 ms slower, or a hook of this tree fails.
// --save/--compare keep this tree's numbers under os.tmpdir()/empstack-bench
// and hold them to the same rule. Exits 1 too when the run left a new
// untracked or ignored file (a __pycache__, say) in this checkout.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { events, git, hookCommands, hookEnv, isMain, loadBaseline, pluginRoot, root, runHook, saveBaseline, table, worktree } from "./measure.mjs";

export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
export const stats = (ms) => ({ median: percentile(ms, 50), p90: percentile(ms, 90) });

// A median counts as slower past both the ratio and the floor, so the noise of
// a fast hook does not fail the bench.
export const regressed = (base, now, { ratio = 0.1, floor = 5 } = {}) => base != null && now != null && now - base > base * ratio && now - base > floor;

export const added = (before, after) => after.filter((l) => !before.includes(l));
const status = (cwd) => git(["status", "--porcelain", "--ignored", "--untracked-files=all"], cwd).split("\n").filter(Boolean);

const QUEUED = [0, 50, 250];

export function caseList(...commandLists) {
  const out = new Map();
  for (const c of commandLists.flat()) {
    if (c.event === "Stop" && c.label === "te-hook")
      for (const n of QUEUED) out.set(`Stop te-hook +${n} queued`, { id: `Stop te-hook +${n} queued`, kind: "queued", event: c.event, label: c.label, n });
    else out.set(`${c.event} ${c.label}`, { id: `${c.event} ${c.label}`, kind: "command", event: c.event, label: c.label });
  }
  for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure", "UserPromptSubmit"]) out.set(`${event} module`, { id: `${event} module`, kind: "module", event });
  return [...out.values()];
}

// Each event's cost in one tree: the sum of its cases' medians, the bare
// Stop (+0 queued) standing for Stop's te-hook. `byId` maps id -> { median }.
export function eventTotals(byId) {
  const totals = {};
  for (const [id, s] of Object.entries(byId)) {
    if (s?.median == null || /\+[1-9]\d* queued$/.test(id)) continue;
    const event = id.split(" ")[0];
    totals[event] = (totals[event] ?? 0) + s.median;
  }
  return totals;
}

const fixture = (event, cwd) => {
  const all = events();
  return { ...(all[event] ?? { ...all.Stop, hook_event_name: event, reason: "other" }), cwd };
};
const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 200);

async function runner(tree, c, scratch) {
  const env = hookEnv(join(tree, "plugin"), scratch);
  const repo = join(scratch, "repo");
  const load = async (rel) => (existsSync(join(tree, rel)) ? import(pathToFileURL(join(tree, rel)).href) : {});
  const { testIo } = await load("dev/tests/hooks/run.mjs");
  const { preToolUse } = await load("plugin/hooks/lib/pretool.mjs");
  const { postToolUse, flushQueue } = await load("plugin/hooks/lib/posttool.mjs");
  const { userPromptSubmit } = await load("plugin/hooks/lib/prompt.mjs");
  const { userPrompt } = await load("plugin/hooks/lib/te/events.mjs");
  const prompted = userPromptSubmit && (async (input, io) => { await Promise.all([userPromptSubmit(input, io), flushQueue(io).then(() => userPrompt(input, io))]); });
  if (c.kind === "module") {
    const fn = { PreToolUse: preToolUse, UserPromptSubmit: prompted }[c.event] ?? (c.event === "UserPromptSubmit" ? undefined : postToolUse);
    if (!testIo || !fn) return;
    const io = testIo(env);
    let n = 0;
    return async () => time(() => fn({ ...fixture(c.event, repo), tool_use_id: `bench${n++}` }, io));
  }
  const cmd = hookCommands(join(tree, "plugin")).find((h) => h.event === c.event && h.label === c.label);
  if (!cmd) return;
  if (c.kind === "command") {
    const input = fixture(c.event, repo);
    return async () => check(runHook(cmd.command, input, env));
  }
  // The calls reach the queue as the tree's own hooks module queues them, untimed; Stop's te-hook is timed.
  if (!testIo || !postToolUse) return;
  const io = testIo(env);
  const ups = hookCommands(join(tree, "plugin")).find((h) => h.event === "UserPromptSubmit" && h.label === c.label);
  let turn = 0;
  return async () => {
    const prompt_id = `bench-${turn++}`;
    const opened = { ...fixture("UserPromptSubmit", repo), prompt_id, prompt: "go" };
    if (ups) check(runHook(ups.command, opened, env));
    else await prompted(opened, io);
    for (let i = 0; i < c.n; i++)
      await postToolUse({ ...fixture("PostToolUse", repo), prompt_id, tool_input: { command: `echo ${i}` }, tool_response: { stdout: `${i}`, stderr: "", interrupted: false }, tool_use_id: `${prompt_id}-${i}` }, io);
    await flushQueue?.(io);
    return check(runHook(cmd.command, { ...fixture("Stop", repo), prompt_id }, env));
  };
}

async function time(fn) {
  const t = process.hrtime.bigint();
  await fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
}

function check(r) {
  if (r.code !== 0) throw new Error(`hook exited ${r.code}: ${r.stderr.slice(0, 300)}`);
  return r.ms;
}

const ms = (n) => (n == null ? "-" : n.toFixed(1));

async function main() {
  const { values: opt } = parseArgs({
    options: { base: { type: "string" }, runs: { type: "string", default: "15" }, save: { type: "string" }, compare: { type: "string" } },
  });
  const runs = Number(opt.runs);
  const before = status(root);
  const scratch = mkdtempSync(join(tmpdir(), "empstack-hook-bench-"));
  const tree = opt.base && worktree(opt.base);
  const trees = { now: root, ...(tree && { base: tree.dir }) };
  const cases = caseList(hookCommands(pluginRoot), tree ? hookCommands(join(tree.dir, "plugin")) : []);
  const results = Object.fromEntries(cases.map((c) => [c.id, {}]));
  const errors = [];
  let baseLeft = [];
  try {
    const baseBefore = tree ? status(tree.dir) : [];
    for (const c of cases) {
      const run = {};
      for (const [name, dir] of Object.entries(trees)) {
        const s = join(scratch, name, safe(c.id));
        mkdirSync(s, { recursive: true });
        try {
          const once = await runner(dir, c, s);
          if (!once) continue;
          await once(); // warm-up: Python's bytecode, the te-hook Python record
          run[name] = once;
        } catch (e) {
          errors.push(`${name} ${c.id}: ${e.message}`);
          delete run[name];
        }
      }
      const times = { now: [], base: [] };
      for (let i = 0; i < runs; i++)
        for (const name of Object.keys(run))
          try {
            times[name].push(await run[name]());
          } catch (e) {
            errors.push(`${name} ${c.id}: ${e.message}`);
            delete run[name];
          }
      for (const [name, t] of Object.entries(times)) if (t.length) results[c.id][name] = stats(t);
      process.stderr.write(`${c.id}: ${ms(results[c.id].now?.median)} ms\n`);
    }
    if (tree) baseLeft = added(baseBefore, status(tree.dir));
  } finally {
    tree?.remove();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  const saved = opt.compare ? loadBaseline("hooks", opt.compare) : undefined;
  const ref = Object.fromEntries(cases.map(({ id }) => [id, tree ? results[id].base : saved?.cases?.[id]]));
  const now = Object.fromEntries(cases.map(({ id }) => [id, results[id].now]));
  const against = opt.base ? `${opt.base} (${git(["rev-parse", "--short", opt.base]).trim()})` : opt.compare ? `baseline "${opt.compare}" (${saved.savedAt})` : "";
  const delta = (a, b) => (a == null || b == null ? "-" : `${b >= a ? "+" : ""}${(b - a).toFixed(1)}`);
  const slower = [];
  const rows = cases.map(({ id }) => {
    const bad = regressed(ref[id]?.median, now[id]?.median);
    if (bad) slower.push(id);
    return against ? [id, ms(ref[id]?.median), ms(ref[id]?.p90), ms(now[id]?.median), ms(now[id]?.p90), delta(ref[id]?.median, now[id]?.median), bad ? "SLOWER" : ""] : [id, ms(now[id]?.median), ms(now[id]?.p90)];
  });
  if (against) {
    const [tb, tn] = [eventTotals(ref), eventTotals(now)];
    for (const event of new Set([...Object.keys(tb), ...Object.keys(tn)])) {
      const bad = regressed(tb[event] ?? 0, tn[event] ?? 0);
      if (bad) slower.push(`${event} total`);
      rows.push([`= ${event} total`, ms(tb[event]), "", ms(tn[event]), "", delta(tb[event] ?? 0, tn[event] ?? 0), bad ? "SLOWER" : ""]);
    }
  }
  console.log(`hook-bench: ${runs} runs each, ms${against ? `, against ${against}` : ""}. Node ${process.version}, ${process.platform}. "-": that tree has no such hook.`);
  console.log(against ? table(["case", "base med", "p90", "now med", "p90", "Δ med", ""], rows) : table(["case", "med", "p90"], rows));

  if (opt.save) console.log(`saved ${saveBaseline("hooks", opt.save, { runs, cases: now })}`);

  // The run must leave nothing in the checkout: hooks that write beside their
  // code would. Other work may add files to the checkout meanwhile, so a new
  // untracked file outside plugin/hooks/ and plugin/te/ is only noted.
  const left = added(before, status(root));
  const ours = left.filter((l) => l.startsWith("!!") || /^\?\? plugin\/(hooks|te)\//.test(l));
  const elsewhere = left.filter((l) => !ours.includes(l));
  if (elsewhere.length) console.log(`note: these git status lines appeared during the run, outside plugin/hooks/ and plugin/te/ (other work?):\n  ${elsewhere.join("\n  ")}`);
  if (baseLeft.length) console.log(`note: the base tree's run left:\n  ${baseLeft.join("\n  ")}`);
  const failed = errors.filter((e) => e.startsWith("now "));
  if (errors.length) console.log(`${failed.length ? "FAIL" : "note"}: hook(s) failed:\n  ${errors.join("\n  ")}`);
  if (ours.length) console.log(`FAIL: the run left file(s) in the checkout:\n  ${ours.join("\n  ")}`);
  if (slower.length) console.log(`FAIL: ${slower.length} slower by more than 10% and 5 ms: ${slower.join(", ")}`);
  if (!ours.length && !slower.length && !failed.length) console.log("ok: no median regressed, the checkout gained no file.");
  process.exit(ours.length || slower.length || failed.length ? 1 : 0);
}

if (isMain(import.meta.url)) await main();
