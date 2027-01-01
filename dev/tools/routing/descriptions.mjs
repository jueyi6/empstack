#!/usr/bin/env node
// Routing benchmark for the skill and agent descriptions. A judge model sees
// every item's description and picks one item for each request in
// requests.jsonl. Items are shown under opaque keys, so only the description
// can carry the answer. Run it after a description changes.
//   node dev/tools/routing/descriptions.mjs                the working tree
//   node dev/tools/routing/descriptions.mjs --base HEAD    and the descriptions at HEAD
//   --named   show the real names, as the model's skill listing does
//   --runs N  judge calls per set, 3 by default. The median is reported.
//   --clean   leave out the person's own CLAUDE.md and rules, which the judge gets otherwise
// The second line is the score that counts in a session: of the skills in the model's listing. empstack starts the
// others by path, so the model never picks one by its description.
// Needs a signed-in claude CLI. A call costs about $0.08 with sonnet.
// JUDGE_MODEL picks another model.
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { count, instructions } from "../measure.mjs";
import { dollars, items, jsonl, judge, median, MODEL, shuffled } from "./lib.mjs";

const { values: opts } = parseArgs({ options: { base: { type: "string" }, named: { type: "boolean" }, runs: { type: "string", default: "3" }, clean: { type: "boolean" } } });
console.log(`instructions: ${instructions(opts.clean, tmpdir())}`);
const runs = count("runs", opts.runs);
const requests = jsonl("requests.jsonl");
const SYSTEM =
  "You route requests for a Claude Code plugin. You see each item's key and description and nothing else. " +
  "For every request, pick the single item that fits best. Reply with one JSON object that maps each request id " +
  "to an item key, copied exactly, with no other text.";

async function once(set, asked, seed) {
  const order = shuffled(set, seed);
  const width = String(set.length).length;
  const keyOf = (item, k) => (opts.named ? item.id : `i${String(k + 1).padStart(width, "0")}`);
  const idOf = new Map(order.map((item, k) => [keyOf(item, k), item.id]));
  const byName = new Map(set.map((item) => [item.name, item.id]));
  // Judges sometimes drop a key's leading zero or, with names shown, its kind.
  const pick = (raw) =>
    idOf.get(raw) ?? idOf.get(raw.replace(/^i0*(\d+)$/, (_, d) => `i${d.padStart(width, "0")}`)) ??
    (opts.named ? byName.get(raw.replace(/^(skill|agent):/, "")) : undefined);
  const prompt = [
    "Items:",
    ...order.map((item, k) => `- ${keyOf(item, k)}: ${item.description}`),
    "",
    "Requests:",
    ...shuffled(asked, seed + 7).map((r) => `${r.id}: ${r.text}`),
  ].join("\n");
  const r = await judge(SYSTEM, prompt);
  return r.ok ? { ...r, got: new Map(asked.map((q) => [q.id, pick(String(r.answers[q.id] ?? "").trim())])) } : r;
}

async function bench(label, set) {
  const ids = new Set(set.map((item) => item.id));
  const asked = requests.filter((r) => ids.has(r.expected)); // an older ref may lack newer items
  const results = await Promise.all(Array.from({ length: runs }, (_, n) => once(set, asked, 1000 + n)));
  const done = results.filter((r) => r.ok);
  for (const r of results) if (!r.ok) console.error(`${label}: ${r.error}`);
  let unknown = 0;
  const misses = new Map();
  const seen = set.filter((item) => item.isSeen && item.id.startsWith("skill:"));
  const seenIds = new Set(seen.map((item) => item.id));
  const seenAsked = asked.filter((q) => seenIds.has(q.expected));
  const share = (some, r) => (100 * some.filter((q) => r.got.get(q.id) === q.expected).length) / some.length;
  const score = (some) => {
    const each = done.map((r) => share(some, r));
    return `${done.length ? median(each).toFixed(1) + "%" : "no result"} (${each.map((a) => a.toFixed(1)).join(" ")}), ${some.length} requests`;
  };
  for (const r of done)
    for (const q of asked) {
      const got = r.got.get(q.id);
      if (!got) unknown++;
      const miss = `${q.id} ${q.expected} -> ${got ?? "?"}`;
      if (got !== q.expected) misses.set(miss, (misses.get(miss) ?? 0) + 1);
    }
  const chars = set.reduce((n, item) => n + item.description.length, 0);
  const head =
    `${label}: ${score(asked)}, ` +
    `${set.length} items, ${chars} chars, ${results.length - done.length} failed runs, ${unknown} unknown answers, ${dollars(results)}`;
  const lines = [...misses].sort((a, b) => b[1] - a[1]).map(([miss, n]) => `  ${miss} (${n}/${done.length})`);
  return { ok: done.length > 0, text: [head, `  the ${seen.length} skills the model sees: ${score(seenAsked)}`, ...lines].join("\n") };
}

console.log(`judge ${MODEL}, ${opts.named ? "names shown" : "names hidden"}, ${runs} runs per set`);
const sets = [["working tree", items()], ...(opts.base ? [[opts.base, items(opts.base)]] : [])];
const reports = await Promise.all(sets.map(([label, set]) => bench(label, set)));
for (const r of reports) console.log(r.text);
if (reports.some((r) => !r.ok)) process.exit(1);
