import { test } from "node:test";
import assert from "node:assert/strict";
import { SIGNATURE, requestOf, schemaOf, signatureOf, usageOf } from "../../../plugin/hooks/lib/gemini-messages.mjs";

const MODEL = { id: "gemini-a", name: "Gemini A" };
const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AA" } };
const READ = { name: "Read", description: "r", input_schema: { type: "object", properties: { f: { type: "string" } } } };
const text = (words) => ({ type: "text", text: words });
const inputOf = (messages) => requestOf({ messages }, MODEL).input;

test("a conversation becomes Gemini's steps: its own thoughts and call signatures go back as they came, Claude's thinking stays out", () => {
  assert.deepEqual(
    inputOf([
      { role: "user", content: "Read it." },
      { role: "system", content: [text("The folder is /repo.")] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "claude's", signature: "x" },
          { type: "thinking", thinking: "gpt's", signature: "empstack-gpt" },
          { type: "thinking", thinking: "First", signature: signatureOf({ thought: "S1" }) },
          text("Reading."),
          { type: "thinking", thinking: "", signature: signatureOf({ thought: "S2", calls: { c1: "S3" } }) },
          { type: "tool_use", id: "c1", name: "mcp__zoo__animal", input: { day: "Friday" } },
          { type: "tool_use", id: "c2", name: "Read", input: {} },
        ],
      },
      { role: "user", content: [text("And?"), { type: "tool_result", tool_use_id: "c1", content: [text("OKAPI"), image] }, { type: "tool_result", tool_use_id: "c2", content: "Denied", is_error: true }] },
    ]),
    [
      { type: "user_input", content: [text("Read it."), text("<system-reminder>\nThe folder is /repo.\n</system-reminder>")] },
      { type: "thought", signature: "S1", summary: [text("First")] },
      { type: "model_output", content: [text("Reading.")] },
      { type: "thought", signature: "S2" },
      { type: "function_call", id: "c1", name: "mcp__zoo__animal", arguments: { day: "Friday" }, signature: "S3" },
      { type: "function_call", id: "c2", name: "Read", arguments: {} },
      { type: "function_result", call_id: "c1", name: "mcp__zoo__animal", result: [text("OKAPI"), { type: "image", data: "AA", mime_type: "image/png" }] },
      { type: "function_result", call_id: "c2", name: "Read", is_error: true, result: [text("[This tool call failed or was refused; it did not do its work.]"), text("Denied")] },
      { type: "user_input", content: [text("And?")] },
    ],
  );
});

test("calls another model made carry the value Google names for that, on the first of each answer, and Gemini's own stay as they came", () => {
  const call = (id) => ({ type: "tool_use", id, name: "Read", input: {} });
  const result = (id) => ({ type: "tool_result", tool_use_id: id, content: "x" });
  const thought = { type: "thinking", thinking: "", signature: signatureOf({ thought: "S1" }) };
  const signatures = (messages) => inputOf(messages).filter(({ type }) => type === "function_call").map(({ signature }) => signature);
  const other = "skip_thought_signature_validator";
  assert.deepEqual(
    signatures([
      { role: "assistant", content: [{ type: "thinking", thinking: "c", signature: "claude" }, call("a"), call("b")] },
      { role: "user", content: [result("a"), result("b")] },
      { role: "assistant", content: [call("c")] },
      { role: "user", content: [result("c")] },
      { role: "assistant", content: [thought, call("d")] },
    ]),
    [other, undefined, other, undefined],
  );
  assert.deepEqual(signatures([{ role: "assistant", content: [thought] }, { role: "assistant", content: [call("e")] }]), [undefined], "one answer in two messages");
});

test("a PDF goes along whole, a picture by its address, and an empty result is still an answer", () => {
  const pdf = { type: "document", title: "x.pdf", source: { type: "base64", media_type: "application/pdf", data: "PDF" } };
  const [asked] = inputOf([{ role: "user", content: [pdf, { type: "image", source: { type: "url", url: "https://a/b.png" } }] }]);
  assert.deepEqual(asked.content, [{ type: "document", data: "PDF", mime_type: "application/pdf" }, { type: "image", uri: "https://a/b.png" }]);
  assert.deepEqual(inputOf([{ role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "" }] }])[0].result, [text("(no output)")]);
});

test("a request keeps nothing at Google, offers Claude Code's tools, and tells the model its own name", () => {
  const body = { system: [text("x-anthropic-billing-header: a"), text("You are Claude Code.")], tools: [READ, { ...READ, name: "Later", defer_loading: true }, { type: "web_search_20250305", name: "web_search" }], messages: [{ role: "user", content: "Hi" }], output_config: { effort: "max" } };
  const request = requestOf(body, MODEL);
  assert.deepEqual([request.model, request.store, request.stream], ["gemini-a", false, true]);
  assert.deepEqual(request.tools, [{ type: "function", name: "Read", description: "r", parameters: { type: "object", properties: { f: { type: "string" } } } }]);
  assert.match(request.system_instruction, /^You are Gemini A, a model by Google, working in Claude Code\.[^]*\n\nYou are Claude Code\.\n\n[^]*gave no verdict/);
  assert.doesNotMatch(request.system_instruction, /billing/);
  assert.deepEqual(request.generation_config, { thinking_summaries: "auto", thinking_level: "high" });
  const choosing = (tool_choice) => requestOf({ ...body, tool_choice }, MODEL);
  assert.deepEqual(choosing({ type: "tool", name: "Read" }).generation_config.tool_choice, { allowed_tools: { mode: "any", tools: ["Read"] } });
  assert.equal(choosing({ type: "any" }).generation_config.tool_choice, "any");
  assert.equal(choosing({ type: "none" }).tools, undefined);
  const schema = { type: "object", properties: { ok: { type: "boolean" } } };
  assert.deepEqual(requestOf({ ...body, output_config: { format: { type: "json_schema", schema } } }, MODEL).response_format, { type: "text", mime_type: "application/json", schema });
});

test("the effort is one the model has", () => {
  const levelOf = (id, effort) => requestOf({ messages: [], output_config: { effort } }, { id, name: id }).generation_config.thinking_level;
  assert.deepEqual([levelOf("gemini-helium", "max"), levelOf("gemini-4-neon", "xhigh"), levelOf("gemini-4-carbon", "xhigh"), levelOf("gemini-3.8-flash", "low"), levelOf("gemini-helium", undefined)], ["xhigh", "xhigh", "high", "low", undefined]);
});

test("a tool's schema keeps what Gemini reads, so one odd MCP tool does not fail every request", () => {
  assert.deepEqual(
    schemaOf({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      properties: {
        pattern: { type: "string", pattern: "^(?!x)", minLength: 1, default: "a", description: "d" },
        kind: { const: "fixed" },
        size: { type: "integer", exclusiveMinimum: 0, maximum: 5 },
        node: { $ref: "#/definitions/Node", description: "beside a ref" },
        any: true,
        list: { type: "array", items: { anyOf: [{ type: "string", examples: ["a"] }, { type: "null" }] } },
        one: { oneOf: [{ type: "string", examples: ["a"] }, { type: "number" }] },
      },
      required: ["pattern"],
      additionalProperties: false,
      definitions: { Node: { type: "object", properties: { next: { $ref: "#/definitions/Node" } } } },
    }),
    {
      type: "object",
      properties: {
        pattern: { type: "string", description: "d" },
        kind: { enum: ["fixed"] },
        size: { type: "integer", maximum: 5 },
        node: { $ref: "#/$defs/Node" },
        any: {},
        list: { type: "array", items: { anyOf: [{ type: "string" }, { type: "null" }] } },
        one: { oneOf: [{ type: "string" }, { type: "number" }] },
      },
      required: ["pattern"],
      additionalProperties: false,
      $defs: { Node: { type: "object", properties: { next: { $ref: "#/$defs/Node" } } } },
    },
  );
  assert.deepEqual(schemaOf({}), { type: "object", properties: {} });
});

test("Google's cached tokens come out of its input, and thinking counts as output", () => {
  assert.deepEqual(usageOf({ total_input_tokens: 100, total_cached_tokens: 70, total_output_tokens: 5, total_thought_tokens: 9 }), { input_tokens: 30, cache_read_input_tokens: 70, cache_creation_input_tokens: 0, output_tokens: 14 });
  assert.ok(SIGNATURE.startsWith("empstack-"));
});

test("Gemma takes no thinking level, so none is sent", () => {
  const levelOf = (id) => requestOf({ messages: [], output_config: { effort: "high" } }, { id, name: id }).generation_config.thinking_level;
  assert.deepEqual(["gemini-a", "gemma-4-31b-it"].map(levelOf), ["high", undefined]);
});
