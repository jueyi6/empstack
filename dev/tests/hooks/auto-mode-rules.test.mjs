import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutOwn } from "../../../plugin/hooks/lib/auto-mode-rules.mjs";
import { prunedRules } from "../../../plugin/hooks/lib/te/events.mjs";

// The block as Claude Code 2.1.353 sends it (captured), its two opening paragraphs cut short.
const INTRO = "## Auto mode rules\nIn auto mode an automated check reviews tool calls.\n\nWhile auto mode is on, a rule covers only the action it names.";
const HEAD = "Denied tool calls, as tool or tool(pattern):";
const block = (...rest) => `<system-reminder>\n${[INTRO, ...rest].join("\n\n")}\n</system-reminder>`;
const more = (n) => `Rules not shown here for length, and still in force: ${n}.`;
const body = (text) => ({ model: "m", messages: [{ role: "user", content: [{ type: "text", text }, { type: "text", text: "hi" }] }] });
const sent = (text, own, memo = new Map()) => withoutOwn(body(text), own, memo)?.messages[0].content[0].text;

test("the rules tool pruning wrote leave the list, and the person's stay", () => {
  const text = block(`${HEAD}\n- Bash(terraform destroy:*)\n- Workflow\n- mcp__a__x\n- mcp__a__y`);
  assert.equal(sent(text, ["Workflow", "mcp__a__x", "mcp__a__y"]), block(`${HEAD}\n- Bash(terraform destroy:*)`));
});

test("a list of pruned tools only goes with its heading, and other sections stay", () => {
  const other = "Blocked unless the user asks for it:\n- mcp__a__x";
  assert.equal(sent(block(`${HEAD}\n- mcp__a__x`, other), ["mcp__a__x"]), block(other));
  assert.equal(sent(block(`${HEAD}\n- mcp__a__x`), ["mcp__a__x"]), block());
});

test("the count of rules left out for length counts only the others", () => {
  const shown = `${HEAD}\n- WebFetch\n- mcp__a__x`;
  assert.equal(sent(block(shown, more(5)), ["mcp__a__x", "mcp__a__y", "mcp__a__z"]), block(`${HEAD}\n- WebFetch`, more(3)));
  assert.equal(sent(block(shown, more(2)), ["mcp__a__x", "mcp__a__y", "mcp__a__z"]), block(`${HEAD}\n- WebFetch`));
});

test("a later request gets the text the first one got, whatever was pruned since", () => {
  const memo = new Map();
  const text = block(`${HEAD}\n- mcp__a__x\n- mcp__a__y`, more(1));
  const first = sent(text, ["mcp__a__x"], memo);
  assert.equal(sent(text, ["mcp__a__x", "mcp__a__y", "mcp__a__z"], memo), first);
});

test("other text beside the block, a system message and a plain string are handled too", () => {
  const text = `${block(`${HEAD}\n- mcp__a__x\n- Edit`)}\n<system-reminder>\nToday.\n</system-reminder>`;
  const want = `${block(`${HEAD}\n- Edit`)}\n<system-reminder>\nToday.\n</system-reminder>`;
  assert.equal(sent(text, ["mcp__a__x"]), want);
  const bare = [INTRO, `${HEAD}\n- mcp__a__x\n- Edit`].join("\n\n");
  const got = withoutOwn({ messages: [{ role: "system", content: bare }] }, ["mcp__a__x"], new Map());
  assert.equal(got.messages[0].content, [INTRO, `${HEAD}\n- Edit`].join("\n\n"));
});

test("a quote of the block in a tool result or inside a message stays, and nothing to cut is no change", () => {
  const text = block(`${HEAD}\n- mcp__a__x`);
  const result = { messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text }] }] }] };
  assert.equal(withoutOwn(result, ["mcp__a__x"], new Map()), undefined);
  assert.equal(withoutOwn(body(`I saw this:\n${INTRO}\n\n${HEAD}\n- mcp__a__x`), ["mcp__a__x"], new Map()), undefined);
  assert.equal(withoutOwn(body(text), ["mcp__b__x"], new Map()), undefined);
  assert.equal(withoutOwn(body("hello"), ["mcp__a__x"], new Map()), undefined);
});

test("pruned rules are the ones tool pruning recorded for this checkout and its settings still hold", async () => {
  const root = "/repo";
  const files = {
    "/te/sessions/s1.json": undefined,
    "/te/repos/k/claude/untool_applied.json": JSON.stringify({
      by_path: { "/repo/.claude/settings.local.json": ["Workflow", "mcp__a__x", "mcp__a__gone"], "/other/.claude/settings.local.json": ["mcp__b__x"] },
    }),
  };
  const io = (denied) => ({
    read: async (path) => files[path] ?? (path.includes("s1") || path.includes("pin") ? JSON.stringify({ key: "k", root }) : undefined),
    exists: async () => true,
    realPath: async (path) => path,
    isMac: async () => false,
    report: () => {},
    te: { home: () => "/te", env: async () => ({}) },
    deniedTools: async () => denied,
  });
  assert.deepEqual(await prunedRules({ session_id: "s1" }, io(["Workflow", "mcp__a__x", "WebFetch"])), ["Workflow", "mcp__a__x"]);
  assert.deepEqual(await prunedRules({ session_id: "s1" }, io(undefined)), ["Workflow", "mcp__a__x", "mcp__a__gone"]);
});
