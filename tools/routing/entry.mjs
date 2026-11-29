#!/usr/bin/env node
// Entry-skill benchmark. A judge loads skills/empstack/SKILL.md and says, for
// each task in tasks.jsonl, the route, the first playbook and the other skills
// it would read. The file at --base is the reference. It is judged twice: the
// first runs set the answers, and the second shows how far the judge drifts
// with no change at all. The working tree's file should keep every route and
// playbook and stay as close to the reference skills as that second run.
//   node tools/routing/entry.mjs [--base <ref>] [--runs N]
// --base is HEAD by default, --runs 3. That is 3 x runs judge calls, about
// $0.04 each with sonnet. Needs a signed-in claude CLI.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { dollars, git, jsonl, judge, MODEL, root } from "./lib.mjs";

const { values: opts } = parseArgs({ options: { base: { type: "string", default: "HEAD" }, runs: { type: "string", default: "3" } } });
const FILE = "skills/empstack/SKILL.md";
const before = git("show", `${opts.base}:${FILE}`);
const after = readFileSync(join(root, FILE), "utf8");
if (before.replace(/\r/g, "") === after.replace(/\r/g, "")) {
  console.log(`${FILE} is the same as at ${opts.base}. Nothing to compare.`);
  process.exit(0);
}
const tasks = jsonl("tasks.jsonl");
const prompt = ["Tasks:", ...tasks.map((t) => `${t.id}: ${t.text}`)].join("\n");
const system = (entry) =>
  "You are the lead agent of a Claude Code session, and you have just loaded the skill below. Follow it exactly. " +
  "For each task the user might give, decide what the skill makes you do first: the route it names, the playbook " +
  "file you open first (its kebab-case name, or none), and the other empstack skills or principle leaves you would " +
  "read for this task (kebab-case names, sorted). Reply with one JSON object mapping each task id to " +
  '{"route": "Wayfind" | "Interview" | "Build", "playbook": "<name or none>", "skills": ["..."]}, with no other text.\n\n' +
  entry;

const judged = (entry) => Promise.all(Array.from({ length: Number(opts.runs) }, () => judge(system(entry), prompt)));
const [reference, again, changed] = await Promise.all([judged(before), judged(before), judged(after)]);
const all = [...reference, ...again, ...changed];
for (const r of all) if (!r.ok) console.error(r.error);

const routeOf = (a) => `${a?.route}|${a?.playbook}`;
// The answer most runs gave for each task.
const majority = (results) =>
  Object.fromEntries(
    tasks.map((t) => {
      const counts = new Map();
      for (const route of results.filter((r) => r.ok).map((r) => routeOf(r.answers[t.id]))) counts.set(route, (counts.get(route) ?? 0) + 1);
      return [t.id, [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]];
    }),
  );
const refRoutes = majority(reference);
// Mean Jaccard of each run's skills against everything the reference runs named.
const overlap = (results) => {
  const jaccard = (a, b) => (a.size + b.size === 0 ? 1 : [...a].filter((x) => b.has(x)).length / new Set([...a, ...b]).size);
  const per = tasks.map((t) => {
    const union = new Set(reference.flatMap((r) => (r.ok ? (r.answers[t.id]?.skills ?? []) : [])));
    const sets = results.filter((r) => r.ok).map((r) => new Set(r.answers[t.id]?.skills ?? []));
    return sets.reduce((n, s) => n + jaccard(s, union), 0) / Math.max(1, sets.length);
  });
  return (per.reduce((a, b) => a + b, 0) / per.length).toFixed(2);
};
const report = (label, results) => {
  const routes = majority(results);
  const differ = tasks.filter((t) => routes[t.id] !== refRoutes[t.id]);
  console.log(`${label}: same route and playbook on ${tasks.length - differ.length} of ${tasks.length} tasks, skill overlap ${overlap(results)}`);
  for (const t of differ) console.log(`  ${t.id}: ${refRoutes[t.id]} -> ${routes[t.id]}`);
};

console.log(`judge ${MODEL}, ${opts.runs} runs per file, reference ${FILE} at ${opts.base}`);
report(`unchanged (${before.length} chars)`, again);
report(`working tree (${after.length} chars)`, changed);
console.log(`${all.filter((r) => !r.ok).length} failed runs, ${dollars(all)}`);
if ([reference, again, changed].some((results) => !results.some((r) => r.ok))) process.exit(1);
