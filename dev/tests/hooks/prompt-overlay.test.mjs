import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyRules, aroundOf, overlay, parseRules, sections, seenOf, sendOverlaid, shrinkOf } from "../../../plugin/hooks/lib/prompt-overlay.mjs";
import { withContexts } from "../../tools/overlay-table.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");

test("sections split at headings and top-level tags, keeping text before the first", () => {
  const got = sections("intro\n# Tone\nbe brief\n<env>\ncwd: x\n</env>\n## Git\nno force");
  assert.deepEqual(got.map((s) => s.title), ["(start)", "Tone", "env", "Git"]);
  assert.equal(got[1].text, "# Tone\nbe brief");
});

test("sections joined with a newline give the block back byte for byte", () => {
  for (const text of ["", "\n\n", "intro\n# Tone\nbe brief\n", "\n\n# A\r\nx\r\n<env>\ncwd\n</env>\n\n", "no headings at all"])
    assert.equal(
      sections(text)
        .map((s) => s.text)
        .join("\n"),
      text,
    );
});

const BILLING = "x-anthropic-billing-header: cc_version=1; cch=0;";
const block = "You are Claude.\n# Tone\nbe brief and kind\n# Git\nnever force push";
const body = () => ({
  model: "m",
  system: [
    { type: "text", text: BILLING },
    { type: "text", text: block, cache_control: { type: "ephemeral" } },
  ],
  tools: [
    {
      name: "Ask",
      description: "Asks the user a long question.",
      input_schema: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            description: "Questions to ask.",
            items: { type: "object", properties: { label: { type: "string", description: "The label shown." }, other: { type: "string", description: "kept" } } },
          },
          description: { type: "string", description: "What this does." },
        },
      },
    },
    { name: "web_search", type: "web_search_20250305" },
  ],
  messages: [{ role: "user", content: "hi" }],
});

// A patch for `text`'s lines at `at`.
const patch = (at, text, to, more = {}) => ({ at, lines: text.split("\n").map(hash), to, ...more });
const table = (...patches) => ({ patches });

test("the shipped table holds no line of the text it replaces, moved ones included", () => {
  const { patches } = JSON.parse(readFileSync(new URL("../../../plugin/hooks/lib/prompt-overlay.json", import.meta.url), "utf8"));
  const original = new Set(patches.flatMap((p) => p.lines));
  const texts = (p) => [p.to, p.move?.text].filter((t) => typeof t === "string").flatMap((t) => t.split("\n"));
  const copied = patches.flatMap((p, n) => texts(p).filter((line) => line && original.has(hash(line))).map((line) => `${n}: ${line.slice(0, 40)}`));
  assert.deepEqual(copied, []);
});

test("a move with no text of its own takes the lines along as they are", async () => {
  const from = { system: "Base.\nHow to start one.\nWait for it.\nEnd.", tools: [{ name: "Start", description: "Starts." }] };
  const got = await overlay(from, table(patch("system", "How to start one.\nWait for it.", null, { move: { tool: "Start" } })));
  assert.equal(got.body.system, "Base.\nEnd.");
  assert.equal(got.body.tools[0].description, "Starts.\n\nHow to start one.\nWait for it.");
});

test("overlay rewrites the runs of lines the table knows in system blocks, tool descriptions and param descriptions", async () => {
  const input = body();
  const got = await overlay(
    input,
    table(
      patch("system", "# Tone\nbe brief and kind", "# Tone\nbrief"),
      patch("tool Ask", "Asks the user a long question.", "Asks."),
      patch("tool Ask questions", "Questions to ask.", "Qs."),
      patch("tool Ask questions.label", "The label shown.", "Label."),
      patch("tool Ask description", "What this does.", "Does."),
    ),
  );
  assert.equal(got.applied, 5);
  assert.equal(got.body.system[1].text, "You are Claude.\n# Tone\nbrief\n# Git\nnever force push");
  assert.deepEqual(got.body.system[1].cache_control, { type: "ephemeral" });
  assert.equal(got.body.system.length, 2);
  const ask = got.body.tools[0];
  assert.equal(ask.description, "Asks.");
  assert.equal(ask.input_schema.properties.questions.description, "Qs.");
  assert.equal(ask.input_schema.properties.questions.items.properties.label.description, "Label.");
  assert.equal(ask.input_schema.properties.questions.items.properties.other.description, "kept");
  assert.equal(ask.input_schema.properties.description.description, "Does.");
  assert.deepEqual(got.body.tools[1], input.tools[1]);
  assert.equal(got.body.messages, input.messages);
  assert.deepEqual(input, body());
});

test("the billing header block is never rewritten, even when a patch names it", async () => {
  const got = await overlay(body(), table(patch("system", BILLING, "x")));
  assert.equal(got.applied, 0);
  assert.equal(got.body.system[0].text, BILLING);
});

test("a line that differs from the patch's (a setting or engine change) goes as is, and other patches still apply", async () => {
  const input = body();
  input.system[1].text = block.replace("never force push", "never force push to main");
  const got = await overlay(input, table(patch("system", "# Git\nnever force push", "# Git\nno force"), patch("system", "You are Claude.", "Claude.")));
  assert.equal(got.applied, 1);
  assert.equal(got.body.system[1].text, "Claude.\n# Tone\nbe brief and kind\n# Git\nnever force push to main");
});

test("a patch applies to its whole run of lines or not at all", async () => {
  const input = body();
  input.system[1].text = "You are Claude.\n# Tone\nnew line\nbe brief and kind\n# Git\nnever force push";
  const got = await overlay(input, table(patch("system", "# Tone\nbe brief and kind", "# Tone\nbrief")));
  assert.equal(got.applied, 0);
  assert.equal(got.body.system[1].text, input.system[1].text);
});

test("a patch with `around` applies only where the two non-blank lines on each side are as reviewed", async () => {
  const text = "a\nb\n\nc\nd\ne\nf\ng";
  const lines = text.split("\n");
  const patch = { at: "system", lines: [hash("d")], to: "D", around: [await aroundOf(lines, lines.map(hash), 4, 5)] };
  const run = async (t) => (await overlay({ system: t }, { patches: [patch] })).body.system;
  assert.equal(await run(text), "a\nb\n\nc\nD\ne\nf\ng");
  assert.equal(await run(text.replace("b", "B")), text.replace("b", "B"), "the second line before was reworded");
  assert.equal(await run(text.replace("f", "F")), text.replace("f", "F"), "the second line after was reworded");
  assert.equal(await run(text.replace("a", "A")), "A\nb\n\nc\nD\ne\nf\ng", "the third line before is outside");
  assert.equal(await run(text.replace("g", "G")), "a\nb\n\nc\nD\ne\nf\nG", "the third line after is outside");
  assert.equal(await run(text.replace("c\nd", "c\n\nd")), "a\nb\n\nc\n\nD\ne\nf\ng", "blank lines do not count");
});

test("a patch with `if` applies only when every line it names is somewhere in the request's system or tools", async () => {
  const p = (line) => table(patch("system", "# Git\nnever force push", null, { if: [hash(line)] }));
  assert.equal((await overlay(body(), p("Asks the user a long question."))).body.system[1].text, "You are Claude.\n# Tone\nbe brief and kind");
  assert.equal((await overlay(body(), p("a line nowhere"))).applied, 0);
});

test("a null `to` deletes the lines", async () => {
  const got = await overlay(body(), table(patch("system", "# Tone\nbe brief and kind", null)));
  assert.equal(got.body.system[1].text, "You are Claude.\n# Git\nnever force push");
});

test("where two patches overlap, the earlier one in the table wins", async () => {
  const a = patch("system", "be brief and kind\n# Git", "A");
  const b = patch("system", "# Git\nnever force push", "B");
  assert.equal((await overlay(body(), table(a, b))).body.system[1].text, "You are Claude.\n# Tone\nA\nnever force push");
  assert.equal((await overlay(body(), table(b, a))).body.system[1].text, "You are Claude.\n# Tone\nbe brief and kind\nB");
});

test("a patch is scoped to its place: the same text in another tool, a param or the system prompt is untouched", async () => {
  const input = body();
  input.tools.push({ name: "Other", description: "Asks the user a long question.", input_schema: { type: "object", properties: { q: { type: "string", description: "Asks the user a long question." } } } });
  input.system[1].text += "\nAsks the user a long question.";
  const got = await overlay(input, table(patch("tool Ask", "Asks the user a long question.", "Asks.")));
  assert.equal(got.applied, 1);
  assert.equal(got.body.tools[2].description, "Asks the user a long question.");
  assert.equal(got.body.tools[2].input_schema.properties.q.description, "Asks the user a long question.");
  assert.ok(got.body.system[1].text.endsWith("\nAsks the user a long question."));
});

test("a `move` patch takes its lines into the named tool's description when that tool is in the request, else uses `to` in place", async () => {
  const move = patch("system", "# Git\nnever force push", "# Git\nno force", { move: { tool: "Ask", text: "Git: no force." } });
  const moved = await overlay(body(), table(move));
  assert.equal(moved.body.system[1].text, "You are Claude.\n# Tone\nbe brief and kind");
  assert.equal(moved.body.tools[0].description, "Asks the user a long question.\n\nGit: no force.");
  const input = body();
  input.tools = input.tools.filter((t) => t.name !== "Ask");
  const stayed = await overlay(input, table(move));
  assert.equal(stayed.body.system[1].text, "You are Claude.\n# Tone\nbe brief and kind\n# Git\nno force");
});

test("the overlaid system and tools depend only on the request's system and tools, byte for byte", async () => {
  const t = table(patch("system", "# Tone\nbe brief and kind", "# Tone\nbrief"), patch("tool Ask", "Asks the user a long question.", "Asks."));
  const once = await overlay(body(), t);
  const twice = await overlay(body(), t);
  const longer = body();
  longer.messages.push({ role: "assistant", content: "hello" }, { role: "user", content: "more" });
  const later = await overlay(longer, t);
  assert.equal(JSON.stringify(once.body), JSON.stringify(twice.body));
  assert.equal(JSON.stringify([later.body.system, later.body.tools]), JSON.stringify([once.body.system, once.body.tools]));
});

test("requests sent together hash each line once", async (t) => {
  const digest = t.mock.method(crypto.subtle, "digest");
  const body = { system: [{ type: "text", text: "one line of these three\nanother line of these three\nthe third line of these three" }] };
  await Promise.all([1, 2, 3].map(() => overlay(body, { patches: [{ at: "system", lines: ["0"], to: "x" }] })));
  assert.equal(digest.mock.callCount(), 3);
});

test("an empty or missing table changes nothing", async () => {
  for (const t of [undefined, { patches: [] }]) {
    const got = await overlay(body(), t);
    assert.equal(got.applied, 0);
    assert.equal(JSON.stringify(got.body), JSON.stringify(body()));
  }
});

test("a system prompt sent as one string is overlaid the same way", async () => {
  const got = await overlay({ ...body(), system: block }, table(patch("system", "# Tone\nbe brief and kind", "# Tone\nbrief")));
  assert.equal(got.body.system, "You are Claude.\n# Tone\nbrief\n# Git\nnever force push");
});

const reply = (status) => ({ value: { status } });

test("sendOverlaid sends the overlaid request, and after a 400 the original once, refusing only when the original goes through", async () => {
  const run = async (statuses) => {
    const sent = [];
    const refusals = [];
    const got = await sendOverlaid(
      async (req) => (sent.push(req), reply(statuses[sent.length - 1])),
      "original",
      "overlaid",
      () => refusals.push(1),
    );
    return { sent, refused: refusals.length, status: got.value.status };
  };
  assert.deepEqual(await run([200]), { sent: ["overlaid"], refused: 0, status: 200 });
  assert.deepEqual(await run([400, 200]), { sent: ["overlaid", "original"], refused: 1, status: 200 });
  assert.deepEqual(await run([400, 400]), { sent: ["overlaid", "original"], refused: 0, status: 400 }, "a 400 the original also gets is not the overlay's");
  const denied = { deny: "no" };
  assert.equal(await sendOverlaid(async () => denied, "original", "overlaid", () => assert.fail()), denied);
});

test("user rules: a find fence and a replace fence each; prose around them is ignored, an empty replace deletes", () => {
  const text = [
    "# My overlay", "", "Shorter shell advice.", "", "find:", "````", "Use ```bash``` blocks", "and quote paths.", "````",
    "replace:", "```", "Quote paths.", "```", "", "find:", "~~~text", "Never guess.", "~~~", "replace:", "~~~", "~~~",
  ].join("\n");
  assert.deepEqual(parseRules(text), {
    rules: [{ find: "Use ```bash``` blocks\nand quote paths.", replace: "Quote paths." }, { find: "Never guess.", replace: "" }],
    errors: [],
  });
  assert.deepEqual(parseRules(text.replaceAll("\n", "\r\n")), parseRules(text), "a file Notepad saved reads the same");
});

test("user rules: a find with no replace, an empty find, a replace with no find, or an unclosed fence is reported, not applied", () => {
  const { rules, errors } = parseRules(["find:", "```", "a", "```", "find:", "```", "```", "replace:", "```", "b", "```", "find:", "```", "c"].join("\n"));
  assert.deepEqual(rules, []);
  assert.equal(errors.length, 4);
});

test("user rules apply to system blocks and tool texts after the table, never to the billing header; applied counts the rules that matched", () => {
  const body = {
    system: [{ type: "text", text: "x-anthropic-billing-header: cc_version=1; Be brief." }, { type: "text", text: "Be brief. Be brief.", cache_control: { type: "ephemeral" } }],
    tools: [{ name: "Bash", description: "Runs a command. Be brief.", input_schema: { type: "object", properties: { command: { type: "string", description: "Be brief." } } } }],
    messages: [{ role: "user", content: "Be brief." }],
  };
  const got = applyRules(body, [{ find: "Be brief.", replace: "Short." }, { find: "absent", replace: "" }]);
  assert.equal(got.applied, 1);
  assert.equal(got.body.system[0].text, body.system[0].text);
  assert.equal(got.body.system[1].text, "Short. Short.");
  assert.deepEqual(got.body.system[1].cache_control, { type: "ephemeral" });
  assert.equal(got.body.tools[0].description, "Runs a command. Short.");
  assert.equal(got.body.tools[0].input_schema.properties.command.description, "Short.");
  assert.equal(got.body.messages, body.messages);
  assert.equal(body.system[1].text, "Be brief. Be brief.", "the input is not changed");
});

test("shrinkOf gives the characters of the system prompt and of each tool, before and after", () => {
  const before = { system: [{ type: "text", text: "abcdef" }], tools: [{ name: "Bash", description: "long text" }, { name: "Read", description: "r" }] };
  const after = { system: [{ type: "text", text: "abc" }], tools: [{ name: "Bash", description: "short" }, { name: "Read", description: "r" }] };
  const got = shrinkOf(before, after);
  assert.deepEqual(got.system, [JSON.stringify(before.system).length, JSON.stringify(after.system).length]);
  assert.deepEqual(got.tools.Bash, [JSON.stringify(before.tools[0]).length, JSON.stringify(after.tools[0]).length]);
  assert.equal(got.tools.Read[0], got.tools.Read[1]);
  assert.deepEqual(shrinkOf({}, {}), { system: [2, 2], tools: {} });
});

test("seenOf keeps the request that carried the system prompt, not a thread's later billing-only ones", () => {
  const billing = { type: "text", text: "x-anthropic-billing-header: cc_version=2" };
  const full = { system: [billing, { type: "text", text: "You are Claude Code. ".repeat(200) }], tools: [{ name: "Bash", description: "Run a command. ".repeat(50) }] };
  const cut = { system: [billing, { type: "text", text: "You are Claude Code." }], tools: [{ name: "Bash", description: "Run a command." }] };
  const later = { system: [billing], messages: [] };
  const once = seenOf({}, full, cut, cut);
  assert.ok(once.fullest.saved > 500);
  assert.deepEqual(once.main, shrinkOf(full, cut));
  assert.equal(seenOf(once, later, later, later), once);
  assert.deepEqual(seenOf({}, later, later, later), {});
});

test("a reviewed line's patch applies beside lines the review never read, unless the line was rewritten two ways", async () => {
  const line = "Use the search tool for niche facts.";
  const reviewed = { system: [{ type: "text", text: `Intro.\n${line}\nOutro.` }], tools: [] };
  const table = await withContexts({ patches: [{ at: "system", lines: [hash(line)], to: "Search niche facts." }] }, [reviewed], { isByLine: true });
  const live = { system: [{ type: "text", text: `Intro.\nA setting added this.\n${line}\nOutro.` }], tools: [] };
  assert.equal((await overlay(live, table)).body.system[0].text, "Intro.\nA setting added this.\nSearch niche facts.\nOutro.");
  const twice = { system: [{ type: "text", text: `a\n${line}\nb\n\nc\n${line}\nd` }], tools: [] };
  const two = await withContexts({ patches: ["A.", "B."].map((to) => ({ at: "system", lines: [hash(line)], to })) }, [twice], { isByLine: true });
  assert.ok(two.patches.every((patch) => patch.around?.length > 0));
});

// The desktop app's start_session params (v19.39161): empstack's raise makes "anything higher is ignored" untrue.
const startTool = () => ({
  name: "mcp__ccd_session__start_session",
  description: "Start a session.",
  input_schema: {
    type: "object",
    properties: {
      model: { type: "string", description: `"fresh" only, optional: a cheaper model id for mechanical or read-only pieces (e.g. a Sonnet or Haiku id). Same family or cheaper than yours; anything higher is ignored. Omit for yours, or the user's cheaper subagent model.` },
      effort: { type: "string", description: `"fresh" only, optional: reasoning effort at or below yours. Omit to inherit.` },
    },
  },
});

test("start_session's model and effort texts go, the rest of the request as it was", async () => {
  const lib = await import("../../../plugin/hooks/lib/prompt-overlay.mjs");
  const original = { system: [{ type: "text", text: block }], tools: [startTool(), body().tools[0]], messages: [] };
  const sent = lib.applyRules(original, lib.RAISE_RULES ?? []).body;
  const [start, ask] = sent.tools;
  assert.deepEqual([start.input_schema.properties.model.description, start.input_schema.properties.effort.description], ["", ""]);
  assert.deepEqual([sent.system, ask, sent.messages], [original.system, body().tools[0], original.messages]);
});

test("empstack:slim asks before hard-to-undo actions except on the models Claude Code itself no longer tells to", async () => {
  const lib = await import("../../../plugin/hooks/lib/prompt-overlay.mjs");
  const slim = readFileSync(new URL("../../../plugin/agents/slim.md", import.meta.url), "utf8");
  const table = JSON.parse(readFileSync(new URL("../../../plugin/hooks/lib/prompt-overlay.json", import.meta.url), "utf8"));
  const sent = async (model) => lib.applyRules((await lib.overlay({ model, system: [{ type: "text", text: slim }] }, table)).body, lib.rulesFor?.(model) ?? []).body.system[0].text;
  for (const model of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-6[1m]", "us.anthropic.claude-sonnet-5-6-v1:0"]) {
    assert.doesNotMatch(await sent(model), /Ask before actions/, model);
    assert.match(await sent(model), /^- (Commit or push only when asked\. )?Look at a target before deleting or overwriting it\.$/m, model);
  }
  for (const model of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-haiku-5-5", undefined]) assert.match(await sent(model), /^- Ask before actions that are hard to undo/m, String(model));
});
