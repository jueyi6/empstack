// empstack's routing graph: the entry skill's stages, each playbook and
// figure-it-out, joined by the **Next:** line each one ends with. The graph is
// small, so routingProblems checks every path rather than a sample.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const ENTRY = "empstack";
const STAGES = ["Wayfind", "Decide", "Decompose", "Build", "Ship", "Any stage"];
// The playbooks that land a change.
const LANDINGS = ["shipping", "autopilot-full"];
// Steps that start work the person has to ask for, each with the file and the
// sentence that say so. `to` gates every step into a playbook, `from` every step out of one.
const GATES = [
  { to: "babysit", file: "opening-a-pr", says: "Opening a PR does not start a babysit." },
  { to: "shipping", file: "babysit", says: "Babysitting never authorizes merging." },
  { from: "investigation", file: "investigation", says: "hand back to the user and re-route to Bug fix or Feature." },
  { from: "runtime-forensics", file: "runtime-forensics", says: "No fix unless asked." },
  { from: "trace-forensics", file: "trace-forensics", says: "no fix unless asked." },
  { from: "decomposition", file: "decomposition", says: "Building starts on the operator's go." },
];
// "the playbook" with no name in between hands back to a playbook already under way.
const HANDS_BACK = /\bthe playbook\b/;
// Words after a name that bring in the person make that step wait for them.
const WAITS = /\b(?:person|user|operator)\b/;
const NEXT = "**Next:** ";

const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const nextLine = (text) => text.trimEnd().split(/\r?\n/).at(-1);

// texts and files are keyed by node, the entry skill as ENTRY.
export function readRouting(root) {
  const skills = join(root, "skills");
  const dir = join(skills, ENTRY, "playbooks");
  const files = new Map(readdirSync(dir).map((f) => [f.replace(/\.md$/, ""), join(dir, f)]));
  const playbooks = new Set(files.keys());
  files.set("figure-it-out", join(skills, "figure-it-out", "SKILL.md"));
  files.set(ENTRY, join(skills, ENTRY, "SKILL.md"));
  return { files, playbooks, texts: new Map([...files].map(([name, file]) => [name, readFileSync(file, "utf8")])) };
}

// Each problem is { node, rule, message, id }. The rules are catalog, next,
// reach, stop, loop, land, ask and cite. id also names the gate an ask problem breaks.
export function routingProblems({ texts, playbooks }) {
  const problems = [];
  const fail = (node, rule, message, gate) => problems.push({ node, rule, message, id: [rule, node, gate].filter(Boolean).join(" ") });

  // catalog: the entry skill's first section names every playbook once, under one stage.
  const entry = texts.get(ENTRY);
  if (entry.match(/^## .+$/m)?.[0].trim() !== "## 1. Name the stage") fail(ENTRY, "catalog", "the first section must be ## 1. Name the stage");
  const stageStep = entry.split(/^## /m)[1] ?? "";
  const catalog = [...stageStep.matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\)/gm)].map((m) => [m[1], m[2].split(", ").map(slug)]);
  if (catalog.map(([stage]) => stage).join() !== STAGES.join()) fail(ENTRY, "catalog", `the stages must be ${STAGES.join(", ")}, in that order`);
  const cataloged = catalog.flatMap(([, names]) => names);
  for (const name of cataloged) if (!playbooks.has(name)) fail(ENTRY, "catalog", `the catalog names ${name}, but there is no playbooks/${name}.md`);
  for (const name of playbooks)
    if (cataloged.filter((n) => n === name).length !== 1) fail(ENTRY, "catalog", `playbooks/${name}.md must be under exactly one stage`);

  // next: each node's last line is its Next line. Each outcome is { end },
  // { back } or { to, waits }. Names joined by a bare "or" share the words after
  // them up to the next name.
  const stages = new Map(catalog);
  const nodes = [...texts.keys()].filter((n) => n !== ENTRY);
  const resolve = (named) => stages.get(named) ?? (nodes.includes(slug(named)) ? [slug(named)] : null);
  const next = new Map();
  for (const name of nodes) {
    const last = nextLine(texts.get(name));
    if (!last.startsWith(NEXT)) {
      fail(name, "stop", "must end with a **Next:** line naming what comes after it");
      continue;
    }
    const line = last.slice(NEXT.length);
    const out = [];
    if (/^none\b/.test(line)) out.push({ end: true });
    if (HANDS_BACK.test(line)) out.push({ back: true });
    const groups = [];
    for (const m of line.matchAll(/\*\*([^*]+)\*\*/g)) {
      if (groups.length && /^\s+or\s+$/.test(line.slice(groups.at(-1).end, m.index))) groups.at(-1).names.push(m[1]);
      else groups.push({ names: [m[1]], start: m.index });
      groups.at(-1).end = m.index + m[0].length;
    }
    // Words after the last name, past a comma, apply to every name.
    const tail = line.slice(groups.at(-1)?.end ?? line.length);
    const shared = tail.includes(",") && WAITS.test(tail.slice(tail.indexOf(",")));
    groups.forEach((g, i) => {
      const waits = shared || WAITS.test(line.slice(g.end, groups[i + 1]?.start));
      for (const named of g.names) {
        const to = resolve(named);
        if (to) out.push(...to.map((t) => ({ to: t, waits })));
        else fail(name, "next", `its Next line names ${named}, which is no playbook, stage or skill with a Next line`);
      }
    });
    if (!out.length && !groups.length) fail(name, "stop", "its Next line has no way on: no playbook, stage or skill, no none, and no hand-back");
    next.set(name, out);
  }

  // anyStep is every step a Next line names. freeStep is the ones a run takes
  // without waiting on the person.
  const anyStep = (name) => (next.get(name) ?? []).filter((o) => o.to).map((o) => o.to);
  const freeStep = (name) => (next.get(name) ?? []).filter((o) => o.to && !o.waits).map((o) => o.to);
  const closure = (from, step) => {
    const seen = new Set(from);
    for (const n of seen) for (const t of step(n)) seen.add(t);
    return seen;
  };

  // reach: the stage step, then Next lines, lead to every node.
  const roots = [...stageStep.matchAll(/\*\*([^*]+)\*\*/g)].flatMap((m) => resolve(m[1]) ?? []);
  const reached = closure(roots, anyStep);
  for (const name of nodes) if (!reached.has(name)) fail(name, "reach", "neither the entry skill's stage step nor any Next line leads here");

  // stop and loop: taking free steps only, a run reaches a node that ends, hands
  // back or waits on the person. A dead end is a stop problem above. What is
  // left is a loop with no way out, reported on each node in it.
  const stops = (name) => (next.get(name) ?? []).some((o) => o.end || o.back || o.waits);
  for (const name of next.keys()) {
    const ahead = closure(freeStep(name), freeStep);
    if (stops(name) || [...ahead].some(stops) || !ahead.has(name)) continue;
    const loop = [...ahead].filter((m) => closure(freeStep(m), freeStep).has(name));
    fail(name, "loop", `its Next line loops through ${loop.join(", ")}, and none of them ends, hands back or waits on the person`);
  }

  // land: outside Any stage, a run can reach a landing when the person says yes at every wait.
  const anyStage = new Set(stages.get("Any stage"));
  const lands = (name) => [...closure([name], anyStep)].some((m) => LANDINGS.includes(m) || next.get(m)?.some((o) => o.back));
  for (const name of next.keys())
    if (!anyStage.has(name) && !lands(name)) fail(name, "land", `no chain of Next lines from here reaches ${LANDINGS.join(" or ")}, even when the person says yes at every wait`);

  // ask: a free step that starts work nobody asked for breaks a gate.
  for (const name of next.keys())
    for (const { from, to, file, says } of GATES) {
      const unasked = freeStep(name).filter((t) => from === name || to === t);
      if (unasked.length) fail(name, "ask", `its Next line goes on to ${unasked.join(", ")} without waiting on the person, but ${file} says "${says}"`, says);
    }

  // cite: each gate's sentence is still in its file.
  for (const { file, says } of GATES)
    if (!texts.get(file)?.includes(says)) fail(file, "cite", `tools/playbook-graph.mjs relies on it saying "${says}", which it no longer does`);

  return problems;
}
