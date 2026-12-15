import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_TOOL } from "../../../plugin/hooks/lib/compaction.mjs";
import { cutCalls, matching, prunesOf } from "../../../plugin/hooks/lib/prune.mjs";

const call = (id, tool, input) => ({ role: "assistant", text: "", toolUses: [{ tool_use_id: id, tool, input }], handle: `h-${id}` });
const answer = (id, text, extra = {}) => ({ role: "user", text: "", toolUses: [], toolResults: [{ tool_use_id: id, text, isError: false, ...extra }], handle: `r-${id}` });
const BIG = "w".repeat(5001);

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
});

