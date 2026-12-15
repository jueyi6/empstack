import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_TOOL } from "../../../plugin/hooks/lib/compaction.mjs";
import { CUT_SIZE, KEPT_RESULTS, cutAged, cutCalls, isEnough, matching, prunesOf } from "../../../plugin/hooks/lib/prune.mjs";

const call = (id, tool, input) => ({ role: "assistant", text: "", toolUses: [{ tool_use_id: id, tool, input }], handle: `h-${id}` });
const answer = (id, text, extra = {}) => ({ role: "user", text: "", toolUses: [], toolResults: [{ tool_use_id: id, text, isError: false, ...extra }], handle: `r-${id}` });
const BIG = "w".repeat(CUT_SIZE + 1);

test("prune reads a list of { call, keep? }, also as JSON text; anything else is refused, and no prune, null or an empty list is none", () => {
  assert.deepEqual(prunesOf([{ call: "big.mjs" }, { call: " src/a.ts ", keep: " exports run " }]), [{ call: "big.mjs" }, { call: "src/a.ts", keep: "exports run" }]);
  assert.deepEqual(prunesOf('[{"call":"big.mjs"}]'), [{ call: "big.mjs" }]);
  for (const none of [undefined, null, [], "[]"]) assert.equal(prunesOf(none), undefined, JSON.stringify(none));
  for (const bad of ["big.mjs", [{ call: "" }], [{ keep: "x" }], [{ call: "a", keep: 3 }], [7], "[oops"]) assert.equal(prunesOf(bad), null, JSON.stringify(bad));
});

test("an entry matches the calls with its text in any string of their input, nested ones too, and never the context tool's own call", () => {
  const messages = [
    call("a", "Bash", { command: "node big.mjs BIGOUT 24000" }),
    answer("a", BIG),
    call("b", "MultiEdit", { file_path: "C:\\src\\a.ts", edits: [{ old_string: "big.mjs", new_string: "x" }] }),
    answer("b", "ok"),
    call("c", CONTEXT_TOOL, { prune: [{ call: "big.mjs" }] }),
    call("d", "Read", { file_path: "C:\\src\\b.ts" }),
  ];
  assert.deepEqual(matching(messages, [{ call: "big.mjs" }, { call: "C:\\src\\a.ts" }, { call: "nothing" }]), [["a", "b"], ["b"], []]);
  assert.deepEqual(matching(messages, [{ call: "b.ts" }]), [[]], "a call with no result yet matches nothing");
});

test("a cut result keeps its call and its place, says it was cut with the note if any, and only its message loses the engine's handle", () => {
  const messages = [call("a", "Bash", { command: "node big.mjs" }), answer("a", BIG), call("b", "Read", { file_path: "/src/a.ts" }), answer("b", "contents")];
  const { messages: out, count } = cutCalls(messages, [{ call: "big.mjs", keep: "it printed 4,000 words" }]);
  assert.equal(count, 1);
  assert.deepEqual(out[1], { role: "user", text: "", toolUses: [], toolResults: [{ tool_use_id: "a", text: "[Result cut at your request. Your note: it printed 4,000 words]", isError: false }] });
  assert.equal(out[0], messages[0]);
  assert.equal(out[2], messages[2]);
  assert.equal(out[3], messages[3]);
  assert.equal(cutCalls(messages, [{ call: "a.ts" }]).messages[3].toolResults[0].text, "[Result cut at your request.]");
});

test("in a message that answers several calls, only the named result is cut and the others stay as they were", () => {
  const both = { role: "user", text: "", toolUses: [], toolResults: [{ tool_use_id: "a", text: BIG, isError: false }, { tool_use_id: "b", text: "small", isError: false, result: { kept: true } }], handle: "r" };
  const messages = [{ role: "assistant", text: "", toolUses: [{ tool_use_id: "a", tool: "Bash", input: { command: "big" } }, { tool_use_id: "b", tool: "Bash", input: { command: "ls" } }], handle: "h" }, both];
  const { messages: out } = cutCalls(messages, [{ call: "big" }]);
  assert.deepEqual(out[1].toolResults, [{ tool_use_id: "a", text: "[Result cut at your request.]", isError: false }, both.toolResults[1]]);
});

test("nothing to cut hands back the very same list", () => {
  const messages = [call("a", "Bash", { command: "ls" }), answer("a", BIG)];
  assert.equal(cutCalls(messages, [{ call: "nothing" }]).messages, messages);
  assert.equal(cutAged(messages).messages, messages);
});

test("at auto-compaction, results over the size are cut but the newest ones stay whole, and a cut keeps the start of what it was", () => {
  const messages = [];
  for (let i = 0; i < KEPT_RESULTS + 2; i += 1) messages.push(call(`c${i}`, "Bash", { command: `step ${i}` }), answer(`c${i}`, i === 1 ? "short" : `${i}`.padEnd(CUT_SIZE + 1, "x")));
  const { messages: out, count, freed } = cutAged(messages);
  assert.equal(count, 1, "c0 alone: c1 is small and the newest results stay");
  const text = out[1].toolResults[0].text;
  assert.match(text, /^\[empstack cut this 5,001-character result at auto-compaction\. Run the call again if you need it\. It began:\n0x{299}\]$/);
  assert.equal(freed, CUT_SIZE + 1 - text.length);
  assert.equal(out[3], messages[3]);
  assert.equal(out.at(-1), messages.at(-1));
});

test("a cut's start never ends inside a character made of two UTF-16 units, which the API refuses", () => {
  const messages = [call("a", "Bash", { command: "big" }), answer("a", `${"a".repeat(299)}😀${"x".repeat(CUT_SIZE)}`)];
  for (let i = 0; i < KEPT_RESULTS; i += 1) messages.push(call(`n${i}`, "Bash", { command: "ls" }), answer(`n${i}`, "ok"));
  const text = cutAged(messages).messages[1].toolResults[0].text;
  assert.doesNotMatch(text, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  assert.match(text, /\na{299}\]$/);
});

test("at auto-compaction a subagent's report is never cut: running it again costs a whole agent", () => {
  const messages = [call("a", "Agent", { prompt: "find it" }), answer("a", BIG), call("t", "Task", { prompt: "old name" }), answer("t", BIG)];
  for (let i = 0; i < KEPT_RESULTS; i += 1) messages.push(call(`n${i}`, "Bash", { command: "ls" }), answer(`n${i}`, "ok"));
  assert.equal(cutAged(messages).count, 0);
});

test("a cut is enough to skip the summary when the conversation, less what it freed at 4 characters a token, is at most half the point", () => {
  assert.equal(isEnough({ tokens: 180_000, point: 200_000 }, 320_000), true);
  assert.equal(isEnough({ tokens: 180_000, point: 200_000 }, 300_000), false);
  assert.equal(isEnough({ tokens: undefined, point: 200_000 }, 900_000), false);
  assert.equal(isEnough(undefined, 900_000), false);
});
