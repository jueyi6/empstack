import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFER, MERMAID_NOTE, defers, register } from "../tools.ts";

const hooks = [];
register((event, filter, handler) => hooks.push({ event, filter, handler }));
// Runs the hook registered for `tool` on a tool Claude Code described as `described`.
const describe = (tool, described) => hooks.find((h) => h.filter.tool.includes(tool)).handler({}, { name: tool }, async () => described);

test("the module only changes how tools are described", () => {
  assert.deepEqual(hooks.map((h) => [h.event, h.filter]), [["tool.describe", { tool: DEFER }], ["tool.describe", { tool: ["SendUserFile"] }]]);
});

test("a listed tool keeps its description and comes back deferred", async () => {
  const described = { name: "Artifact", description: "Publish a page", inputSchema: { type: "object" } };
  assert.deepEqual(await describe("Artifact", described), { ...described, isDeferred: true });
});

test("the tools every empstack task calls stay loaded", () => {
  const core = ["ToolSearch", "Bash", "Read", "Edit", "Write", "Grep", "Glob", "Agent", "Skill", "AskUserQuestion",
    "SendUserFile", "mcp__ccd_turn__update_plan", "mcp__ccd_turn__wrap_up", "mcp__ccd_session__start_session"];
  assert.deepEqual(core.filter(defers), []);
  assert.ok(defers("Artifact") && defers("mcp__Claude_Browser__navigate") && defers("mcp__ccd_session__mark_chapter"));
});

test("SendUserFile's description ends by pointing at the diagram skill", async () => {
  // How the description starts in Claude Code 2.1.332, which names Mermaid only in a parameter.
  const described = { name: "SendUserFile", description: "Send files to the user." };
  assert.deepEqual(await describe("SendUserFile", described), { ...described, description: described.description + MERMAID_NOTE });
});
