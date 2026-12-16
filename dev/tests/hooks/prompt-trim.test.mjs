import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { sections, sendTrimmed, trim } from "../../../plugin/hooks/lib/prompt-trim.mjs";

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
const table = {
  entries: {
    [hash("# Tone\nbe brief and kind")]: "# Tone\nbrief",
    [hash("Asks the user a long question.")]: "Asks.",
    [hash("The label shown.")]: "Label.",
    [hash("What this does.")]: "Does.",
    [hash(BILLING)]: "never",
  },
};

test("trim swaps the sections, tool descriptions and param descriptions the table knows, and leaves the rest", async () => {
  const input = body();
  const before = JSON.stringify(input);
  const got = await trim(input, table);
  assert.equal(JSON.stringify(input), before, "the input is not changed");
  assert.equal(got.body.system[0].text, BILLING, "the billing header is never a candidate");
  assert.equal(got.body.system[1].text, "You are Claude.\n# Tone\nbrief\n# Git\nnever force push");
  assert.deepEqual(got.body.system[1].cache_control, { type: "ephemeral" });
  const [ask, search] = got.body.tools;
  assert.equal(ask.description, "Asks.");
  assert.equal(ask.input_schema.properties.questions.description, "Questions to ask.");
  assert.equal(ask.input_schema.properties.questions.items.properties.label.description, "Label.");
  assert.equal(ask.input_schema.properties.questions.items.properties.other.description, "kept");
  assert.equal(ask.input_schema.properties.description.description, "Does.", "a param named description is a param");
  assert.deepEqual(search, { name: "web_search", type: "web_search_20250305" });
  assert.equal(got.body.messages, input.messages);
  assert.deepEqual([got.applied, got.candidates], [4, 8]);
});

test("trim gives the same output for the same input, and an empty table changes nothing", async () => {
  assert.equal(JSON.stringify((await trim(body(), table)).body), JSON.stringify((await trim(body(), table)).body));
  const none = await trim(body(), { entries: {} });
  assert.equal(JSON.stringify(none.body), JSON.stringify(body()));
  assert.equal(none.applied, 0);
});

test("a system prompt sent as one string is trimmed the same way", async () => {
  const got = await trim({ system: block }, table);
  assert.equal(got.body.system, "You are Claude.\n# Tone\nbrief\n# Git\nnever force push");
});

const reply = (status) => ({ value: { status } });

test("sendTrimmed sends the trimmed request, and after a 400 the original once, refusing only when the original goes through", async () => {
  const run = async (statuses) => {
    const sent = [];
    const refusals = [];
    const got = await sendTrimmed(
      async (req) => (sent.push(req), reply(statuses[sent.length - 1])),
      "original",
      "trimmed",
      () => refusals.push(1),
    );
    return { sent, refused: refusals.length, status: got.value.status };
  };
  assert.deepEqual(await run([200]), { sent: ["trimmed"], refused: 0, status: 200 });
  assert.deepEqual(await run([400, 200]), { sent: ["trimmed", "original"], refused: 1, status: 200 });
  assert.deepEqual(await run([400, 400]), { sent: ["trimmed", "original"], refused: 0, status: 400 }, "a 400 the original also gets is not the trim's");
  const denied = { deny: "no" };
  assert.equal(await sendTrimmed(async () => denied, "original", "trimmed", () => assert.fail()), denied);
});
