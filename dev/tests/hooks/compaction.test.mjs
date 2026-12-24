import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_TOOL, CONTEXT_TOOL_DESCRIPTION, NEAR_NOTE, asksCompaction, sizeNote, windowFrom, windowOf } from "../../../plugin/hooks/lib/compaction.mjs";

const use = (name, input) => ({ type: "tool_use", id: "t1", name, input });
const assistant = (...content) => ({ type: "assistant", message: { content } });

test("an assistant call to the context tool with a compact asks for a compaction", () => {
  assert.equal(asksCompaction(assistant({ type: "text", text: "Another subject." }, use(CONTEXT_TOOL, { compact: "keep the API design", next: "build the importer" }))), true);
  assert.equal(asksCompaction(assistant(use(CONTEXT_TOOL, { compact: "keep X" }))), true);
});

test("an autocompact size alone, an empty compact, another tool, text or a user line asks for nothing", () => {
  assert.equal(asksCompaction(assistant(use(CONTEXT_TOOL, { autocompact: "600k" }))), false);
  assert.equal(asksCompaction(assistant(use(CONTEXT_TOOL, { window: "600k" }))), false, "the legacy input name");
  assert.equal(asksCompaction(assistant(use(CONTEXT_TOOL, { compact: "   ", next: "build it" }))), false);
  assert.equal(asksCompaction(assistant(use(CONTEXT_TOOL, { compact: 3 }))), false);
  assert.equal(asksCompaction(assistant(use("Read", { compact: "keep X" }))), false);
  assert.equal(asksCompaction(assistant({ type: "text", text: "<!-- empstack compact: keep X -->" })), false);
  assert.equal(asksCompaction({ type: "user", message: { content: [use(CONTEXT_TOOL, { compact: "keep X" })] } }), false);
  assert.equal(asksCompaction({ type: "assistant", message: { content: "keep X" } }), false);
  assert.equal(asksCompaction(undefined), false);
});

test("window sizes: k, M, plain tokens and default; too small or garbled is none", () => {
  assert.equal(windowOf("600k"), 600_000);
  assert.equal(windowOf(" 1M "), 1_000_000);
  assert.equal(windowOf("1.5m"), 1_500_000);
  assert.equal(windowOf("250000"), 250_000);
  assert.equal(windowOf("Default"), "default");
  assert.equal(windowOf("90k"), undefined);
  assert.equal(windowOf("big"), undefined);
});

test("the window is the env var, else the model's autoCompactWindow, else the general one, else the model's own, never above it", () => {
  const byModel = { "claude-opus-5-5": { autoCompactWindow: 300_000 }, "claude-sonnet-5-5": { autoCompactWindow: "auto" } };
  const M = 1_000_000;
  assert.equal(windowFrom(M, "600000", "claude-opus-5-5", byModel, 500_000), 600_000);
  assert.equal(windowFrom(M, undefined, "claude-opus-5-5", byModel, 500_000), 300_000);
  assert.equal(windowFrom(M, undefined, "claude-opus-5-5[1m]", byModel, 500_000), 300_000);
  assert.equal(windowFrom(M, undefined, "claude-haiku-5-5", byModel, "400k"), 400_000);
  assert.equal(windowFrom(M, undefined, "claude-sonnet-5-5", byModel, 500_000), 400_000);
  assert.equal(windowFrom(200_000, undefined, "claude-opus-5-5", byModel, 500_000), 200_000);
  assert.equal(windowFrom(M, undefined, undefined, byModel, 500_000), 500_000);
});

// code.claude.com/docs/en/model-config, "Compaction near 400K on a 1M model".
test("with no size set, a Claude model with a 1M window of its own compacts at 400k, and any other at its whole window", () => {
  const of = (max, model) => windowFrom(max, undefined, model, undefined, undefined);
  for (const model of ["claude-haiku-5-5", "claude-opus-4-7", "claude-opus-5", "claude-sonnet-5-7", "claude-fable-5-2", "us.anthropic.claude-opus-5-6"]) assert.equal(of(1_000_000, model), 400_000, model);
  for (const model of ["claude-opus-4-6[1m]", "claude-sonnet-4-6[1m]", "gemini-helium", undefined]) assert.equal(of(1_000_000, model), 1_000_000, String(model));
  assert.equal(of(200_000, "claude-opus-5-6"), 200_000, "1M turned off");
});

test("the size note names the tokens in use and where auto-compaction comes", () => {
  assert.equal(sizeNote(120_000, 1_000_000), "empstack context: 120k tokens in use; auto-compacts near 967k (autocompact 1M).");
  assert.equal(sizeNote(412_345, 600_000), "empstack context: 412k tokens in use; auto-compacts near 567k (autocompact 600k).");
  assert.equal(sizeNote(undefined, 1_000_000), "empstack context: auto-compacts near 967k (autocompact 1M).");
});

test("the context tool's description says when to compact: a request that doesn't build on the context, at any size", () => {
  assert.equal(CONTEXT_TOOL, "mcp__empstack__adaptive-autocompact");
  assert.match(CONTEXT_TOOL_DESCRIPTION, /When a request doesn't build on your context \(another subject or files\), call it with compact and next before you work on that request, at any size\./);
  assert.match(CONTEXT_TOOL_DESCRIPTION, /judge by relevance, not room/);
  assert.doesNotMatch(CONTEXT_TOOL_DESCRIPTION, /<!--|-->/);
  assert.ok(NEAR_NOTE.startsWith(`Raise it (the raise argument of ${CONTEXT_TOOL}) only if`), "the note names the tool and the argument for the model's own move");
});

// Claude Code 2.1.332 keys modelSettings by canonical model: an alias, [1m], dated, Bedrock and Vertex spellings and case all match,
// the key spelled exactly as the canonical name wins wherever it sits, else the first key that resolves to the model.
test("a modelSettings key the way Claude Code reads it: aliases and other spellings match, the exact id wins, else the first", () => {
  const M = 1_000_000;
  const of = (byModel, model = "claude-opus-5-6") => windowFrom(M, undefined, model, byModel, undefined);
  assert.equal(of({ opus: { autoCompactWindow: 300_000 } }), 300_000);
  assert.equal(of({ "Opus[1m]": { autoCompactWindow: 300_000 } }), 300_000);
  assert.equal(of({ opus: { autoCompactWindow: 300_000 } }, "claude-opus-5-6[1m]"), 300_000);
  assert.equal(of({ "claude-opus-5-6-20261101": { autoCompactWindow: 300_000 } }), 300_000);
  assert.equal(of({ "us.anthropic.claude-opus-5-6-20261101-v1:0": { autoCompactWindow: 300_000 } }), 300_000);
  assert.equal(of({ "claude-opus-5-6@20261101": { autoCompactWindow: 300_000 } }), 300_000);
  assert.equal(of({ opus: { autoCompactWindow: 400_000 }, "claude-opus-5-6": { autoCompactWindow: 300_000 } }), 300_000, "the exact id wins though it comes later");
  assert.equal(of({ opus: { autoCompactWindow: 300_000 }, "opus[1m]": { autoCompactWindow: 400_000 } }), 300_000, "else the first that matches");
  assert.equal(of({ "claude-opus-5-6": { effortLevel: "high" }, opus: { autoCompactWindow: 300_000 } }), 300_000, "an entry with no autoCompactWindow takes no part");
  const AUTO = 400_000;
  assert.equal(of({ opus: { autoCompactWindow: "auto" } }), AUTO);
  assert.equal(of({ opusplan: { autoCompactWindow: 300_000 } }, "claude-sonnet-5-6"), 300_000, "opusplan is Sonnet outside plan mode");
  assert.equal(of({ sonnet: { autoCompactWindow: 300_000 } }), AUTO, "another model's alias");
  assert.equal(of({ "claude-opus-5-60": { autoCompactWindow: 300_000 } }), AUTO, "a longer name is another model");
});

test("the checkpoint note starts at half of where Claude Code compacts", async () => {
  const { isHalf, CHECKPOINT_NOTE } = await import("../../../plugin/hooks/lib/compaction.mjs");
  assert.equal(isHalf(133_000, 300_000), false);
  assert.equal(isHalf(134_000, 300_000), true);
  assert.match(CHECKPOINT_NOTE, /checkpoint/);
});
