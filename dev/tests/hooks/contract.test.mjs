import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentFile } from "../../../plugin/hooks/lib/agent-file.mjs";
import { workerBrief, workerContract } from "../../../plugin/hooks/lib/contract.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin");
const reference = join(pluginRoot, "skills", "empstack", "references", "worker-contract.md");
const files = (folder) => ({
  folder,
  worker: readFileSync(join(pluginRoot, "skills", "empstack", "worker.md"), "utf8"),
  contract: readFileSync(reference, "utf8"),
});
const brief = (type, prompt, folder = "/p/skills/empstack") => workerBrief(type, prompt, files(folder));

for (const agentType of ["empstack:poteto-agent", "empstack:poteto-agent-200k", "empstack:poteto-agent-1M", "empstack:poteto-agent-150500", "general-purpose", "Explore"]) {
  test(`SubagentStart(${agentType}) gets the worker contract`, () => {
    assert.equal(
      workerContract(agentType, pluginRoot),
      "[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open. " +
        `When the same failure happens twice, spend one pass on its cause, then fix it or report a blocker. Full contract: ${reference}`,
    );
  });
}

test("the contract links the reference by absolute path under the plugin root, in the root's own slashes", () => {
  const link = workerContract("Explore", pluginRoot).split("Full contract: ")[1];
  assert.ok(isAbsolute(link));
  assert.equal(link, reference);
  assert.equal(workerContract("Explore", "C:/x/plugin").split("Full contract: ")[1], "C:/x/plugin/skills/empstack/references/worker-contract.md");
  assert.equal(workerContract("Explore", "C:\\x\\plugin").split("Full contract: ")[1], "C:\\x\\plugin\\skills\\empstack\\references\\worker-contract.md");
});

for (const agentType of ["empstack:comment-sicko", "empstack:poteto-agent-x", "empstack:reviewer-200k", "Plan", "", undefined]) {
  test(`SubagentStart(${JSON.stringify(agentType)}) gets nothing`, () => {
    assert.equal(workerContract(agentType, pluginRoot), undefined);
  });
}

test("a worker's brief opens with worker.md, its links made absolute, and ends with the kickoff", () => {
  const out = brief("general-purpose", "Goal: fix it.");
  assert.ok(out.startsWith("[empstack worker rules] From /p/skills/empstack/worker.md:\n\nYou are working for the operator."), out.slice(0, 120));
  assert.match(out, /\]\(\/p\/skills\/empstack\/references\/worker-contract\.md\)/);
  assert.doesNotMatch(out, /\]\(references\//);
  assert.ok(out.endsWith("\n\n---\n\nYour kickoff:\n\nGoal: fix it."));
  assert.doesNotMatch(out, /## (Answer a question|Review a change)/);
  assert.match(brief("empstack:poteto-agent-200k", "Goal: x.", "C:\\p\\skills\\empstack"), /\]\(C:\\p\\skills\\empstack\\references\\subagents\.md\)/);
});

test("a question gets the Answer section, a check of someone else's change the Review section", () => {
  const sections = (type, prompt) => [...brief(type, prompt).matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(sections("Explore", "Where is X?"), ["Answer a question"]);
  for (const seat of ["explorer", "transcript reader", "history reader", "record investigator", "feature reader", "artifact parser", "upstream reader"])
    assert.deepEqual(sections("general-purpose", `Goal: find X.\nSwitch: ${seat}\n`), ["Answer a question"], seat);
  for (const seat of ["verifier", "trail reviewer"]) assert.deepEqual(sections("empstack:poteto-agent", `Goal: check it.\nSwitch: ${seat}`), ["Review a change"], seat);
  assert.deepEqual(sections("general-purpose", "Goal: x.\nSwitch: interrogate reviewers 2"), []);
  assert.match(brief("general-purpose", "Switch: verifier"), /P1 means[\s\S]*CLAUDE_CONFIG_DIR[\s\S]*Your kickoff:\n\nSwitch: verifier$/);
});

test("a link in a worker-contract.md section resolves from references/, where that file sits", () => {
  const out = workerBrief("general-purpose", "Switch: verifier", { folder: "/p/skills/empstack", worker: "Rules.", contract: "## Review a change\n\nSee [panels](panels.md).\n" });
  assert.match(out, /\]\(\/p\/skills\/empstack\/references\/panels\.md\)/);
});

test("the old first line that sent a worker to worker.md is dropped, since the rules now ride in", () => {
  for (const path of ["C:/x/skills/empstack/worker.md", '"C:/My Docs/skills/empstack/worker.md"'])
    assert.ok(brief("general-purpose", `Read ${path} before anything else.\n\nGoal: x.`).endsWith("Your kickoff:\n\nGoal: x."), path);
  assert.ok(brief("general-purpose", "Read C:\\x\\worker.md before anything else. Goal: fix it.").endsWith("Your kickoff:\n\nGoal: fix it."));
});

test("an arena runner, a type that is no worker, and a brief already opened get nothing", () => {
  assert.equal(brief("general-purpose", "Task: build it.\nSwitch: arena runners 2"), undefined);
  for (const type of ["Plan", "empstack:comment-sicko", "fork", "empstack:poteto-agent-x", undefined]) assert.equal(brief(type, "Goal: x."), undefined, String(type));
  const once = brief("general-purpose", "Goal: x.");
  assert.equal(brief("general-purpose", once), undefined);
  assert.ok(brief("general-purpose", "Goal: review the code that writes `[empstack worker rules]`.").startsWith("[empstack worker rules]"));
  assert.equal(brief("general-purpose", undefined), undefined);
});

test("a poteto worker is sent to worker.md, not to the lead's Principles list", () => {
  const { prompt } = agentFile(readFileSync(join(pluginRoot, "agents", "poteto-agent.md"), "utf8"));
  assert.match(prompt, /`worker\.md`/);
  assert.doesNotMatch(prompt, /Principles/);
});
