import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { overlay } from "../../plugin/hooks/lib/prompt-overlay.mjs";
import { linesTable, stale, tableOf, withContexts } from "./overlay-table.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");

const BILLING = (entry) => ({ type: "text", text: `x-anthropic-billing-header: cc_version=2.1.345.647; cc_entrypoint=${entry}; cch=0;` });
const ask = {
  name: "Ask",
  description: "Asks the user a long question.",
  input_schema: {
    type: "object",
    properties: {
      questions: { type: "array", items: { type: "object", properties: { options: { type: "array", items: { type: "object", properties: { label: { type: "string", description: "The label shown." } } } } } } },
    },
  },
};
const main = {
  system: [BILLING("claude-desktop"), { type: "text", text: "Base prompt.\n# Sessions\nhow to start a long session" }],
  tools: [ask],
};
const subagent = {
  system: [BILLING("claude-desktop"), { type: "text", text: "Subagent base. cc_is_subagent=true" }],
  tools: [ask, { name: "Grep", description: "Searches file contents." }],
};
const captures = [main, subagent];
const drafts = [
  { id: "system 2.2 Sessions", draft: "# Sessions\nstart one" },
  { id: "subagent system 2.1 (start)", draft: "Sub base." },
  { id: "tool Ask", draft: { description: "Asks.", params: { "questions.options.label": "Label." } } },
  { id: "tool Grep", draft: { description: "Greps." } },
];

const lines = (text) => text.split("\n").map(hash);

test("the table holds one patch per original text, naming its lines by sha256, longest first, with no original text", () => {
  const table = tableOf(captures, drafts);
  assert.deepEqual(table.patches, [
    { at: "system", lines: lines("# Sessions\nhow to start a long session"), to: "# Sessions\nstart one" },
    { at: "system", lines: lines("Subagent base. cc_is_subagent=true"), to: "Sub base." },
    { at: "tool Ask", lines: lines("Asks the user a long question."), to: "Asks." },
    { at: "tool Ask questions.options.label", lines: lines("The label shown."), to: "Label." },
    { at: "tool Grep", lines: lines("Searches file contents."), to: "Greps." },
  ]);
  assert.deepEqual(table.captured, ["claude-desktop 2.1.345"], "the version without its build");
  const shipped = JSON.stringify(table);
  for (const original of ["how to start", "Subagent base", "long question", "label shown", "Searches file"]) assert.doesNotMatch(shipped, new RegExp(original));
});

test("overlaying a capture with its table gives the drafts, and the same text in another tool may get its own", async () => {
  const table = tableOf(captures, drafts);
  const got = (await overlay(main, table)).body;
  assert.equal(got.system[1].text, "Base prompt.\n# Sessions\nstart one");
  assert.equal(got.tools[0].input_schema.properties.questions.items.properties.options.items.properties.label.description, "Label.");
  assert.equal((await overlay(subagent, table)).body.system[1].text, "Sub base.");
  const both = { ...subagent, tools: [{ name: "Find", description: "Searches file contents." }, { name: "Grep", description: "Searches file contents." }] };
  const own = tableOf([both], [{ id: "tool Find", draft: { description: "Finds." } }, { id: "tool Grep", draft: { description: "Greps." } }]);
  assert.deepEqual((await overlay(both, own)).body.tools.map((t) => t.description), ["Finds.", "Greps."]);
});

test("a draft that names no row, a param path that leads nowhere, two replacements for one text in one place, or a billing header draft stop the build", () => {
  assert.throws(() => tableOf(captures, [{ id: "tool Gone", draft: { description: "x" } }]), /tool Gone/);
  assert.throws(() => tableOf(captures, [{ id: "tool Ask", draft: { description: "x", params: { "questions.nope": "y" } } }]), /questions\.nope/);
  const twice = [{ id: "tool Ask", draft: { description: "a" } }, { id: "subagent tool Ask", draft: { description: "b" } }];
  assert.throws(() => tableOf(captures, twice), /two replacements/);
  assert.throws(() => tableOf(captures, [{ id: "system 1.1 (start)", draft: "x" }]), /billing/);
});

test("a line review gives one patch per changed line, a dup cut needing its covering line, and skips empstack's own tools", () => {
  const units = [
    { n: 0, at: "system", text: "Keep it." },
    { n: 1, at: "system", text: "Said twice. Long why." },
    { n: 2, at: "tool Ask", text: "Asks the user." },
    { n: 3, at: "tool mcp__empstack__x", text: "Ours." },
    { n: 4, at: "system", text: "Gone." },
  ];
  const tags = [
    { n: 0, sentences: [{ text: "Keep it.", tag: "guard" }], proposed: "Keep it." },
    { n: 1, sentences: [{ text: "Said twice. ", tag: "dup", covers: 2 }, { text: "Long why.", tag: "why" }], proposed: null },
    { n: 2, sentences: [{ text: "Asks the user.", tag: "machine" }], proposed: "Asks." },
    { n: 3, sentences: [{ text: "Ours.", tag: "why" }], proposed: null },
    { n: 4, sentences: [{ text: "Gone.", tag: "why" }], proposed: null },
  ];
  assert.deepEqual(linesTable(units, tags).patches, [
    { at: "system", lines: [hash("Said twice. Long why.")], to: null, if: [hash("Asks the user.")] },
    { at: "tool Ask", lines: [hash("Asks the user.")], to: "Asks." },
    { at: "system", lines: [hash("Gone.")], to: null },
  ]);
});

test("a line review is refused where it drops a guard sentence not signed off as reworded", () => {
  const units = [{ n: 0, at: "system", text: "Why it is so. Never do harm." }];
  const tags = (guard) => [{ n: 0, sentences: [{ text: "Why it is so. ", tag: "why" }, { text: "Never do harm.", ...guard }], proposed: "Do no harm." }];
  assert.throws(() => linesTable(units, tags({ tag: "guard" })), /#0 .*guard.*Never do harm/);
  assert.deepEqual(linesTable(units, tags({ tag: "guard", reworded: true })).patches, [{ at: "system", lines: [hash("Why it is so. Never do harm.")], to: "Do no harm." }]);
});

test("a line review is refused where it patches empstack's own agent text with no covering line, or the billing header", () => {
  const units = [
    { n: 0, at: "system", text: "Our agent line. Long why." },
    { n: 1, at: "tool Bash", text: "Said elsewhere." },
    { n: 2, at: "system", text: "x-anthropic-billing-header: cc_version=1; cch=0;" },
  ];
  const owned = new Set(["Our agent line. Long why."]);
  const cut = (n, sentences) => ({ n, sentences, proposed: null });
  assert.throws(() => linesTable(units, [cut(0, [{ text: "Our agent line. Long why.", tag: "why" }])], owned), /#0 .*plugin\/agents/);
  assert.deepEqual(linesTable(units, [cut(0, [{ text: "Our agent line. Long why.", tag: "dup", covers: 1 }])], owned).patches, [
    { at: "system", lines: [hash("Our agent line. Long why.")], to: null, if: [hash("Said elsewhere.")] },
  ]);
  assert.throws(() => linesTable(units, [undefined, undefined, cut(2, [{ text: units[2].text, tag: "machine" }])]), /#2 .*billing/);
});

test("stale lists the patches that apply to none of the given requests, by index, so an engine rewording shows before release", async () => {
  const request = { system: [BILLING("cli"), { type: "text", text: "Kept line.\nOther line." }], tools: [ask] };
  const table = {
    patches: [
      { at: "system", lines: [hash("Kept line.")], to: "Kept." },
      { at: "system", lines: [hash("Reworded upstream.")], to: null },
      { at: "tool Ask", lines: [hash("Asks the user a long question.")], to: "Asks.", if: [hash("Not in this request.")] },
    ],
  };
  assert.deepEqual(await stale(table, [request]), [1, 2]);
  assert.deepEqual(await stale(table, [request, { ...request, system: [...request.system, { type: "text", text: "Not in this request." }] }]), [1]);
});

test("a line review's moveTo takes the line out of the system prompt into that tool's description, as proposed or unchanged", () => {
  const units = [{ n: 0, at: "system", text: "How to start one." }, { n: 1, at: "system", text: "A long how-to line." }];
  const tags = [{ n: 0, sentences: [{ text: "How to start one.", tag: "steer" }], proposed: "How to start one.", moveTo: "Start" }, { n: 1, sentences: [{ text: "A long how-to line.", tag: "why" }], proposed: "Short how-to.", moveTo: "Start" }];
  assert.deepEqual(linesTable(units, tags).patches, [
    { at: "system", lines: [hash("How to start one.")], to: null, move: { tool: "Start", text: "How to start one." } },
    { at: "system", lines: [hash("A long how-to line.")], to: null, move: { tool: "Start", text: "Short how-to." } },
  ]);
});

test("withContexts records each patch's reviewed neighbours from the captures, and a patch no capture has stops the build", async () => {
  const body = (text) => ({ system: [{ type: "text", text }] });
  const got = await withContexts({ patches: [{ at: "system", lines: [hash("two")], to: "2" }] }, [body("one\ntwo\nthree"), body("one\ntwo\nthree")]);
  assert.equal(got.patches[0].around.length, 1, "one entry per distinct context");
  assert.equal((await overlay(body("one\ntwo\nthree"), got)).body.system[0].text, "one\n2\nthree");
  assert.equal((await overlay(body("ONE\ntwo\nthree"), got)).applied, 0);
  await assert.rejects(withContexts({ patches: [{ at: "system", lines: [hash("four")], to: "4" }] }, [body("one")]), /no capture has/);
});
