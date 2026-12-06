import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard } from "./run.mjs";

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin");
const reference = join(pluginRoot, "skills", "empstack", "references", "worker-contract.md");

const contextFor = (agent_type) => {
  const r = runGuard({ ...events.SubagentStart, agent_type });
  assert.equal(r.code, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
};

for (const agentType of ["empstack:poteto-agent", "empstack:poteto-agent-200k", "empstack:poteto-agent-1M", "empstack:poteto-agent-150500", "general-purpose", "Explore"]) {
  test(`SubagentStart(${agentType}) gets the worker contract`, () => {
    const out = contextFor(agentType);
    assert.equal(out.hookEventName, "SubagentStart");
    assert.equal(
      out.additionalContext,
      "[empstack worker contract] Start your final report with a `Status: done|partial|blocked` line, then Result, Evidence and Open. " +
        `When the same failure happens twice, spend one pass on its cause, then fix it or report a blocker. Full contract: ${reference}`,
    );
  });
}

test("the contract links the reference by absolute path under the plugin root", () => {
  const link = contextFor("Explore").additionalContext.split("Full contract: ")[1];
  assert.ok(isAbsolute(link));
  assert.equal(link, reference);
});

for (const agentType of ["empstack:comment-sicko", "empstack:poteto-agent-x", "empstack:reviewer-200k", "Plan", "", undefined]) {
  test(`SubagentStart(${JSON.stringify(agentType)}) gets nothing`, () => {
    assert.equal(contextFor(agentType), undefined);
  });
}
