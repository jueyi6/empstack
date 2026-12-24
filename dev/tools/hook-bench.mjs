#!/usr/bin/env node
// Times the hooks per event: each command plugin/hooks/hooks.json registers, run
// through sh as Claude Code runs it, with fixture input from
// dev/tests/hooks/fixtures/events.json and a 3 MB transcript in scratch state;
// and, in process, the hooks module's checks. Prints median and p90 ms per case, and per
// event the sum of its cases' medians, so a hook that moved from a command to
// the module, or was added, is compared too.
//   node dev/tools/hook-bench.mjs [--base <ref>] [--runs 15] [--save <name>] [--compare <name>]
// --base runs the same bench in a temporary `git worktree` of <ref>, runs
// interleaved, and exits 1 when a case's median or an event's total is more
// than 10% and 5 ms slower, or a hook of this tree fails.
// --save/--compare keep this tree's numbers under os.tmpdir()/empstack-bench
// and hold them to the same rule. Exits 1 too when the run left a new
// untracked or ignored file (a __pycache__, say) in this checkout.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { agentFile } from "../../plugin/hooks/lib/lines.mjs";
import { buildRepo, buildTranscript } from "./long-session.mjs";
import { count, events, git, hookCommands, hookEnv, isMain, loadBaseline, pluginRoot, root, runHook, saveBaseline, table, worktree } from "./measure.mjs";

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

export function caseList(...commandLists) {
  const out = new Map();
  for (const { event, label } of commandLists.flat()) out.set(`${event} ${label}`, { id: `${event} ${label}`, kind: "command", event, label });
  for (const event of ["SessionStart", "SessionEnd", "PreToolUse", "PostToolUse", "PostToolUseFailure", "UserPromptSubmit", "Stop", "SubagentStop", "PreCompact", "PostCompact"]) out.set(`${event} module`, { id: `${event} module`, kind: "module", event });
  return [...out.values()];
}

// Each event's cost in one tree: the sum of its cases' medians. `byId` maps id -> { median }.
export function eventTotals(byId) {
  const totals = {};
  for (const [id, s] of Object.entries(byId)) {
    if (s?.median == null) continue;
    const event = id.split(" ")[0];
    totals[event] = (totals[event] ?? 0) + s.median;
  }
  return totals;
}

// What every event names: a repository and a 3 MB session in it, its subagent's as long. The hooks spend
// most of a turn end on reading these.
export function session(dir) {
  const cwd = join(dir, "repo");
  const transcript_path = join(dir, "session.jsonl");
  const agent_transcript_path = agentFile(transcript_path, events().SubagentStop.agent_id);
  mkdirSync(dirname(agent_transcript_path), { recursive: true });
  const text = buildTranscript(cwd, buildRepo(cwd, 200), 3 * 2 ** 20).map((line) => `${JSON.stringify(line)}\n`).join("");
  for (const path of [transcript_path, agent_transcript_path]) writeFileSync(path, text);
  return { cwd, transcript_path, agent_transcript_path };
}

export const fixture = (event, at) => {
  const all = events();
  return { ...(all[event] ?? { ...all.Stop, hook_event_name: event, reason: "other" }), ...at };
};
const safe = (text) => String(text || "unknown").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 200);

async function runner(tree, c, scratch, at) {
  const env = hookEnv(join(tree, "plugin"), scratch);
  const load = async (rel) => (existsSync(join(tree, rel)) ? import(pathToFileURL(join(tree, rel)).href) : {});
  const { testIo } = await load("dev/tests/hooks/run.mjs");
  const { preToolUse } = await load("plugin/hooks/lib/pretool.mjs");
  const { postToolUse } = await load("plugin/hooks/lib/posttool.mjs");
  const { handle } = await load("plugin/hooks/lib/events.mjs");
  if (c.kind === "module") {
    const fn = c.event === "PreToolUse" ? preToolUse : (handle ?? (c.event.startsWith("PostToolUse") ? postToolUse : undefined));
    // A tree from before the module ran each event as a command; one with the module runs both.
    const modules = existsSync(join(tree, "plugin/hooks/hooks.json")) && JSON.parse(readFileSync(join(tree, "plugin/hooks/hooks.json"), "utf8")).modules?.length;
    if (!testIo || !fn || (!modules && hookCommands(join(tree, "plugin")).some((h) => h.event === c.event))) return;
    const io = testIo(env);
    // The module starts it in the background.
    io.te = { ...io.te, start: async () => {} };
    let n = 0;
    const send = (event) => fn({ ...fixture(event, at), tool_use_id: `bench${n++}` }, io);
    // TokenEconomizer leaves out a session until its first prompt, and a Stop with no call before it ends no turn.
    if (fn === handle) await send("UserPromptSubmit");
    return async () => {
      if (c.event === "Stop") await send("PostToolUse");
      if (c.event === "SessionEnd") await send("UserPromptSubmit");
      return time(() => send(c.event));
    };
  }
  const cmd = hookCommands(join(tree, "plugin")).find((h) => h.event === c.event && h.label === c.label);
  if (!cmd) return;
  const input = fixture(c.event, at);
  return async () => check(runHook(cmd.command, input, env));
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
  const runs = count("runs", opt.runs);
  const before = status(root);
  const scratch = mkdtempSync(join(tmpdir(), "empstack-hook-bench-"));
  const tree = opt.base && worktree(opt.base);
  const trees = { now: root, ...(tree && { base: tree.dir }) };
  const cases = caseList(hookCommands(pluginRoot), tree ? hookCommands(join(tree.dir, "plugin")) : []);
  const at = session(scratch);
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
          const once = await runner(dir, c, s, at);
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
