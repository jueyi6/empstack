import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testIo } from "./run.mjs";
import { broughtBack, leaving, show } from "../../../plugin/hooks/lib/pruning.mjs";

const back = (listed, search, matches = [], { shown = [], gone = [] } = {}) =>
  broughtBack(
    { listed, hidden: new Set(listed.filter((t) => t.startsWith("mcp__") && !shown.includes(t))) },
    { max_results: 5, ...search },
    matches,
    new Set([...listed, ...matches].filter((t) => !gone.includes(t))),
  );

test("a select by name loads every pruned tool it names, and no other", () => {
  const listed = ["mcp__a__x", "mcp__b__y", "mcp__c__z"];
  assert.deepEqual(back(listed, { query: "select:mcp__a__x, mcp__b__y,Bash", max_results: 1 }), { loads: ["mcp__a__x", "mcp__b__y"], lists: [] });
});

test("a search by words loads as many as it asked for and names the rest", () => {
  const listed = ["mcp__gh__issue_get", "mcp__gh__issue_list", "mcp__gh__issue_new", "mcp__docs__read"];
  assert.deepEqual(back(listed, { query: "+gh issue", max_results: 3 }, ["mcp__other__gh_issue"]), {
    loads: ["mcp__gh__issue_get", "mcp__gh__issue_list"],
    lists: ["mcp__gh__issue_new"],
  });
  assert.deepEqual(back(listed, { query: "Docs READ" }), { loads: ["mcp__docs__read"], lists: [] }, "letter case does not count");
  assert.deepEqual(back(listed, { query: "", max_results: 3 }), { loads: [], lists: [] });
});

test("a search that loads one tool of an MCP server names that server's pruned tools, but no server's whose name only starts alike", () => {
  assert.deepEqual(back(["mcp__srv__stop", "mcp__other__x"], { query: "select:mcp__srv__start" }, ["mcp__srv__start"]), { loads: [], lists: ["mcp__srv__stop"] });
  assert.deepEqual(back(["mcp__gh__ent__x"], { query: "select:mcp__gh__list" }, ["mcp__gh__list"]), { loads: [], lists: [] });
  assert.deepEqual(back(["mcp__srv__stop"], { query: "select:mcp__srv__start" }, ["mcp__srv__start"], { shown: ["mcp__srv__stop"] }), { loads: [], lists: [] });
});

test("a built-in tool, a tool already found and one whose server is gone are left to Claude Code", () => {
  assert.deepEqual(back(["Workflow", "mcp__a__x", "mcp__b__x"], { query: "select:Workflow,mcp__a__x,mcp__b__x" }, ["mcp__a__x"], { gone: ["mcp__b__x"] }), { loads: [], lists: [] });
});

// Brought back, such a tool joins the request's own tool list, which rewrote a 273,801-token cache in the desktop app.
test("a tool the app loads in full in every request keeps its name in the list, and no search brings it back", async () => {
  const listed = ["mcp__terminal__read_terminal", "mcp__terminal__run_in_terminal", "mcp__claude-artifacts__watch", "Workflow"];
  const io = { stateRoot: async () => "/s", list: async () => [] };
  const left = await leaving(listed, { session_id: "s" }, io);
  assert.deepEqual([[...left.hidden], [...left.folded]], [["mcp__terminal__run_in_terminal"], ["mcp__terminal__read_terminal", "mcp__claude-artifacts__watch", "Workflow"]]);
  assert.deepEqual(broughtBack(left, { query: "select:mcp__terminal__run_in_terminal" }, [], new Set(listed)), { loads: ["mcp__terminal__run_in_terminal"], lists: [] });
});

test("a tool brought back stays back when the session is resumed, in that session alone", async () => {
  const io = testIo({ EMPSTACK_STATE_DIR: mkdtempSync(join(tmpdir(), "empstack-pruning-")) });
  const listed = ["mcp__a__x", "mcp__b__y"];
  const hiddenIn = async (session_id) => [...(await leaving(listed, { session_id }, io)).hidden];
  await show(await leaving(listed, { session_id: "s1" }, io), ["mcp__a__x"], { session_id: "s1" }, io);
  assert.deepEqual([await hiddenIn("s1"), await hiddenIn("s2")], [["mcp__b__y"], listed]);
});
