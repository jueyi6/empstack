// Each test breaks the real tree's routing in one place and checks that the
// rule reports it, at a node where the real tree passes that rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENTRY, nextLine, readRouting, routingProblems } from "./playbook-graph.mjs";

const real = readRouting(resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "plugin"));
const realProblems = routingProblems(real);
const copy = () => ({ ...real, texts: new Map(real.texts) });
const edit = (src, name, from, to) => {
  const text = src.texts.get(name);
  assert.ok(text.includes(from), `${name} no longer says ${JSON.stringify(from)}`);
  src.texts.set(name, text.replace(from, to));
  return src;
};
const withNext = (src, name, line) => edit(src, name, nextLine(src.texts.get(name)), `**Next:** ${line}`);
const has = (problems, rule, node) => problems.some((p) => p.rule === rule && p.node === node);
const breaks = (src, rule, ...nodes) => {
  const problems = routingProblems(src);
  for (const node of nodes) {
    assert.equal(has(realProblems, rule, node), false, `the real tree already breaks ${rule} at ${node}`);
    assert.equal(has(problems, rule, node), true, `${rule} at ${node} went unreported`);
  }
};

test("catalog: the stage step must come first", () => {
  breaks(edit(copy(), ENTRY, "## Playbooks", "## Pick a playbook"), "catalog", ENTRY);
});

test("next: a Next line naming no playbook, stage or skill with a Next line", () => {
  breaks(withNext(copy(), "bug-fix", "the **teach** skill."), "next", "bug-fix");
});

test("reach: a node neither the stage step nor any Next line names", () => {
  const src = withNext(copy(), "wayfinder", "the **Decomposition** playbook.");
  breaks(edit(src, ENTRY, "→ **figure-it-out**", "→ the figure-it-out skill"), "reach", "figure-it-out");
});

test("stop: a Next line with no way on, and a file with no Next line", () => {
  breaks(withNext(copy(), "autonomous-run", "whichever fits."), "stop", "autonomous-run");
  breaks(edit(copy(), "babysit", "**Next:** ", ""), "stop", "babysit");
});

test("loop: Next lines that lead only to each other", () => {
  const src = withNext(withNext(copy(), "opening-a-pr", "the **Babysit** playbook."), "babysit", "the **Opening a PR** playbook.");
  breaks(src, "loop", "opening-a-pr", "babysit");
});

test("loop: a loop through a step that waits on the person has a way out", () => {
  const src = withNext(copy(), "babysit", "the **Opening a PR** playbook.");
  assert.equal(has(routingProblems(src), "loop", "babysit"), false);
});

test("land: a change that can no longer reach Shipping", () => {
  breaks(withNext(copy(), "opening-a-pr", "none."), "land", "bug-fix", "refactoring", "opening-a-pr");
});

test("ask: a babysit or a merge nobody asked for", () => {
  breaks(withNext(copy(), "opening-a-pr", "the **Babysit** playbook."), "ask", "opening-a-pr");
  breaks(withNext(copy(), "babysit", "the **Shipping** playbook once the PR is green."), "ask", "babysit");
});

test("ask: a build after a prototype nobody asked for", () => {
  breaks(withNext(copy(), "prototype", "the playbook that sent you here, else **Build**."), "ask", "prototype");
});

test("ask: a fix after a diagnosis nobody asked for", () => {
  breaks(withNext(copy(), "investigation", "none, or a **Build** playbook."), "ask", "investigation");
});

test("ask: names joined with or share the wait after them", () => {
  const line = "the **Bug fix** or **Perf issue** playbook when the user asks for the change.";
  assert.equal(has(routingProblems(withNext(copy(), "investigation", line)), "ask", "investigation"), false);
  breaks(withNext(copy(), "investigation", "the **Bug fix** or **Perf issue** playbook."), "ask", "investigation");
});

test("ask: a wait after a closing comma covers every name before it", () => {
  const line = "a **Build** playbook for one ticket, the **Autopilot-full** playbook for several, on the operator's go.";
  assert.equal(has(routingProblems(withNext(copy(), "decomposition", line)), "ask", "decomposition"), false);
});

test("cite: a gate whose sentence left its file", () => {
  breaks(edit(copy(), "investigation", "when the user asks for the change.", "when asked."), "cite", "investigation");
  breaks(edit(copy(), "opening-a-pr", "when the person asks for the PR's status.", "when asked."), "cite", "opening-a-pr");
  breaks(edit(copy(), "babysit", "the person asks to land it.", "asked."), "cite", "babysit");
});
