import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { trim } from "../../plugin/hooks/lib/prompt-trim.mjs";
import { tableOf } from "./trim-table.mjs";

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

test("the table keys each replacement by the sha256 of the text it replaces and holds no original text", () => {
  const table = tableOf(captures, drafts);
  assert.deepEqual(table.entries, {
    [hash("# Sessions\nhow to start a long session")]: "# Sessions\nstart one",
    [hash("Subagent base. cc_is_subagent=true")]: "Sub base.",
    [hash("Asks the user a long question.")]: "Asks.",
    [hash("The label shown.")]: "Label.",
    [hash("Searches file contents.")]: "Greps.",
  });
  assert.deepEqual(Object.keys(table.entries), Object.keys(table.entries).toSorted());
  assert.deepEqual(table.captured, ["claude-desktop 2.1.345.647"]);
  const shipped = JSON.stringify(table);
  for (const original of ["how to start", "Subagent base", "long question", "label shown", "Searches file"]) assert.doesNotMatch(shipped, new RegExp(original));
});

test("trimming a capture with its table gives the drafts", async () => {
  const table = tableOf(captures, drafts);
  const got = (await trim(main, table)).body;
  assert.equal(got.system[1].text, "Base prompt.\n# Sessions\nstart one");
  assert.equal(got.tools[0].input_schema.properties.questions.items.properties.options.items.properties.label.description, "Label.");
  assert.equal((await trim(subagent, table)).body.system[1].text, "Sub base.");
});

test("a draft that names no row, a param path that leads nowhere, or two replacements for one text stop the build", () => {
  assert.throws(() => tableOf(captures, [{ id: "tool Gone", draft: { description: "x" } }]), /tool Gone/);
  assert.throws(() => tableOf(captures, [{ id: "tool Ask", draft: { description: "x", params: { "questions.nope": "y" } } }]), /questions\.nope/);
  const twice = { ...subagent, tools: [{ name: "Find", description: "Searches file contents." }, { name: "Grep", description: "Searches file contents." }] };
  assert.throws(() => tableOf([twice], [{ id: "tool Find", draft: { description: "a" } }, { id: "tool Grep", draft: { description: "b" } }]), /two replacements/);
});
