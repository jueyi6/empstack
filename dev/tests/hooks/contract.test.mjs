import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentFile } from "../../../plugin/hooks/lib/agent-file.mjs";
import { workerContract } from "../../../plugin/hooks/lib/contract.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin");
const reference = join(pluginRoot, "skills", "empstack", "references", "worker-contract.md");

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

test("a poteto worker is sent to worker.md, not to the lead's Principles list", () => {
  const { prompt } = agentFile(readFileSync(join(pluginRoot, "agents", "poteto-agent.md"), "utf8"));
  assert.match(prompt, /read `worker\.md`/);
  assert.doesNotMatch(prompt, /Principles/);
});
