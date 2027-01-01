#!/usr/bin/env node
// Do real sessions open the file the entry skill sends them to? Runs three
// tasks from tasks.jsonl in a scratch git repo, with this checkout as the only
// plugin, and records the first file each session reads.
//   node dev/tools/routing/smoke.mjs [--runs N] [--clean]
// Sessions get the person's own CLAUDE.md and rules; --clean leaves them out.
// --runs is 3 by default. A session costs about $0.10 with sonnet. Needs a
// signed-in claude CLI.
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { relative } from "node:path";
import { parseArgs } from "node:util";
import { count, instructions } from "../measure.mjs";
import { claude, jsonl, MODEL, pluginRoot } from "./lib.mjs";

const { values: opts } = parseArgs({ options: { runs: { type: "string", default: "3" }, clean: { type: "boolean" } } });
console.log(`instructions: ${instructions(opts.clean, tmpdir())}`);
const RUNS = count("runs", opts.runs);
const CASES = [
  ["t01", "work too big and unclear for one session", "skills/empstack/playbooks/wayfinder.md"],
  ["t04", "a feature the user has not decided", "skills/grill/SKILL.md"],
  ["t43", "a bug the code cannot confirm", "skills/empstack/playbooks/bug-fix.md"],
];
const text = Object.fromEntries(jsonl("tasks.jsonl").map((t) => [t.id, t.text]));
const ARGS = ["--model", MODEL, "--setting-sources", "project,local", "--strict-mcp-config", "--plugin-dir", pluginRoot, "--add-dir", pluginRoot,
  "--tools", "Skill,Read", "--max-turns", "3", "--no-session-persistence", "--output-format", "stream-json", "--verbose"];

async function once(prompt) {
  const { out, err } = await claude(ARGS, prompt, { prepare: (cwd) => execFileSync("git", ["init", "-q"], { cwd }) });
  let first;
  let cost;
  for (const line of out.split("\n")) {
    try {
      const event = JSON.parse(line);
      for (const block of event.type === "assistant" ? event.message.content : [])
        if (block.type === "tool_use" && block.name === "Read" && !first) first = relative(pluginRoot, block.input.file_path).split("\\").join("/");
      if (event.type === "result") cost = event.total_cost_usd ?? 0;
    } catch {}
  }
  if (cost === undefined) return { error: `claude gave no result: ${err.slice(0, 300)}`, cost: 0 };
  return { first: first ?? "none", cost };
}

console.log(`${MODEL}, ${RUNS} runs per task`);
const runs = await Promise.all(CASES.map(([id]) => Promise.all(Array.from({ length: RUNS }, () => once(text[id])))));
let passed = 0;
CASES.forEach(([id, kind, expected], i) => {
  const hits = runs[i].filter((r) => r.first === expected).length;
  passed += hits;
  console.log(`${hits === runs[i].length ? "ok  " : "MISS"} ${id} (${kind}): expected ${expected}, got ${runs[i].map((r) => r.first ?? r.error).join(", ")}`);
});
const total = runs.flat();
console.log(`${passed} of ${total.length} as expected, $${total.reduce((n, r) => n + r.cost, 0).toFixed(2)}`);
process.exit(passed === total.length ? 0 : 1);
