import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFER, defers, register } from "../defer-tools.ts";

test("a listed tool keeps its description and comes back deferred", async () => {
  const hooks = [];
  register((event, filter, handler) => hooks.push({ event, filter, handler }));
  assert.deepEqual(hooks.map((h) => [h.event, h.filter]), [["tool.describe", { tool: DEFER }]]);
  const described = { name: "Artifact", description: "Publish a page", inputSchema: { type: "object" } };
  assert.deepEqual(await hooks[0].handler({}, { name: "Artifact" }, async () => described), { ...described, isDeferred: true });
});

test("the tools every empstack task calls stay loaded", () => {
  const core = ["ToolSearch", "Bash", "Read", "Edit", "Write", "Grep", "Glob", "Agent", "Skill", "AskUserQuestion",
    "mcp__ccd_turn__update_plan", "mcp__ccd_turn__wrap_up", "mcp__ccd_session__start_session"];
  assert.deepEqual(core.filter(defers), []);
  assert.ok(defers("Artifact") && defers("mcp__Claude_Browser__navigate") && defers("mcp__ccd_session__mark_chapter"));
});
