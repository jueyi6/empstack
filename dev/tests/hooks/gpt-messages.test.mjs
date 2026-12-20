import { test } from "node:test";
import assert from "node:assert/strict";
import { SIGNATURE, callResults, historyItems, instructions, needsTool, toolsOf, usageOf } from "../../../plugin/hooks/lib/gpt-messages.mjs";
import { effortOf, reasonOf, withoutGuestThinking } from "../../../plugin/hooks/lib/guest-messages.mjs";

const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AA" } };
const result = (id, content, more) => ({ type: "tool_result", tool_use_id: id, content, ...more });

test("a conversation becomes Codex items: Claude's thinking stays out, pictures, calls and their results go along", () => {
  const items = historyItems([
    { role: "user", content: "Read it." },
    { role: "system", content: [{ type: "text", text: "The folder is /repo." }] },
    { role: "assistant", content: [{ type: "thinking", thinking: "hm", signature: "x" }, { type: "text", text: "Reading." }, { type: "tool_use", id: "toolu_1", name: "mcp__zoo__animal", input: { day: "Friday" } }] },
    { role: "user", content: [result("toolu_1", [{ type: "text", text: "OKAPI" }, image]), { type: "text", text: "And?" }] },
  ]);
  assert.deepEqual(items, [
    { type: "message", role: "user", content: [{ type: "input_text", text: "Read it." }] },
    { type: "message", role: "developer", content: [{ type: "input_text", text: "The folder is /repo." }] },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "Reading." }] },
    { type: "function_call", call_id: "toolu_1", name: "mcp-zoo__animal", arguments: '{"day":"Friday"}' },
    { type: "function_call_output", call_id: "toolu_1", output: [{ type: "input_text", text: "OKAPI" }, { type: "input_image", image_url: "data:image/png;base64,AA" }] },
    { type: "message", role: "user", content: [{ type: "input_text", text: "And?" }] },
  ]);
});

test("a refused call says it did not run, and an empty result is still an answer", () => {
  const [refused] = historyItems([{ role: "user", content: [result("a", "Denied", { is_error: true })] }]);
  assert.match(refused.output[0].text, /did not do its work/);
  assert.deepEqual(historyItems([{ role: "user", content: [result("a", "")] }])[0].output, [{ type: "input_text", text: "(no output)" }]);
  assert.match(historyItems([{ role: "user", content: [result("a", [{ type: "document", title: "x.pdf", source: { type: "base64" } }])] }])[0].output[0].text, /x\.pdf: a PDF this model cannot open/);
});

test("the results of open calls go back by id, what was said beside them after the last, and a missing one is told", () => {
  const messages = [{ role: "user", content: [result("b", "2", { is_error: true }), result("a", "1")] }, { role: "system", content: "Hurry." }];
  const got = callResults(messages, ["a", "b"]);
  assert.deepEqual(got.get("a"), { success: true, contentItems: [{ type: "inputText", text: "1" }] });
  assert.equal(got.get("b").success, false);
  assert.deepEqual(got.get("b").contentItems.slice(1), [{ type: "inputText", text: "2" }, { type: "inputText", text: "Hurry." }]);
  assert.equal(callResults(messages, ["a", "c"]), undefined);
});

test("a deferred tool is offered once ToolSearch named it, and server tools never", () => {
  const schema = { type: "object" };
  const body = { tools: [{ name: "Read", description: "r", input_schema: schema }, { name: "mcp__zoo__animal", input_schema: schema, defer_loading: true }, { type: "web_search_20250305", name: "web_search" }] };
  const named = [{ role: "user", content: [result("a", [{ type: "tool_reference", tool_name: "mcp__zoo__animal" }])] }];
  assert.deepEqual([...toolsOf(body, []).names], [["Read", "Read"]]);
  assert.deepEqual([...toolsOf(body, named).names], [["Read", "Read"], ["mcp-zoo__animal", "mcp__zoo__animal"]]);
  assert.equal(needsTool(named, toolsOf(body, []).names), true);
  assert.equal(needsTool(named, toolsOf(body, named).names), false);
  assert.deepEqual(toolsOf({ ...body, tool_choice: { type: "none" } }, []).specs, []);
  const long = toolsOf({ tools: [{ name: `mcp__${"x".repeat(80)}_a`, input_schema: schema }, { name: `mcp__${"x".repeat(80)}_b`, input_schema: schema }] }, []);
  assert.equal(long.names.size, 2);
  assert.ok([...long.names.keys()].every((name) => name.length <= 64));
});

test("the model is told its own name, and Claude Code's billing line is left out", () => {
  const { baseInstructions, developerInstructions } = instructions([{ type: "text", text: "x-anthropic-billing-header: a" }, { type: "text", text: "You are Claude Code." }], "GPT-Six", new Map([["mcp-a", "mcp__a"]]));
  assert.match(baseInstructions, /^You are GPT-Six, a model by OpenAI, working in Claude Code\.[^]*\n\nYou are Claude Code\.$/);
  assert.doesNotMatch(baseInstructions, /billing/);
  assert.match(developerInstructions, /mcp-<server>__<tool>/);
  assert.doesNotMatch(instructions("x", "G", new Map([["Read", "Read"]])).developerInstructions, /mcp/);
});

test("the model is told to make a call once more when the safety check gave no verdict, and not after a refusal", () => {
  const { developerInstructions } = instructions("x", "G", new Map());
  assert.match(developerInstructions, /gave no verdict[^.]*same call once more/);
  assert.match(developerInstructions, /Any other refusal stands/);
});

test("an effort the model lacks is the nearest lower one; OpenAI's cached tokens come out of its input", () => {
  assert.equal(effortOf("max", ["low", "medium", "high"]), "high");
  assert.equal(effortOf("low", ["medium", "high"]), "medium");
  assert.equal(effortOf(undefined, ["low"]), undefined);
  assert.deepEqual(usageOf({ inputTokens: 100, cachedInputTokens: 70, cacheWriteInputTokens: 10, outputTokens: 5 }), { input_tokens: 20, cache_read_input_tokens: 70, cache_creation_input_tokens: 10, output_tokens: 5 });
  assert.equal(reasonOf('{"detail":"Over  the\\nlimit"}'), "Over the limit");
  assert.equal(reasonOf(" "), "Codex gave no reason");
});

test("thinking a GPT model wrote is taken out of a request to Claude, with a message it leaves empty", () => {
  const ours = { type: "thinking", thinking: "x", signature: SIGNATURE };
  const theirs = { type: "thinking", thinking: "y", signature: "abc" };
  const said = { type: "text", text: "hi" };
  assert.equal(withoutGuestThinking({ messages: [{ role: "assistant", content: [theirs, said] }] }), undefined);
  assert.deepEqual(withoutGuestThinking({ model: "m", messages: [{ role: "user", content: "q" }, { role: "assistant", content: [ours] }, { role: "assistant", content: [ours, said] }] }), {
    model: "m",
    messages: [{ role: "user", content: "q" }, { role: "assistant", content: [said] }],
  });
});
