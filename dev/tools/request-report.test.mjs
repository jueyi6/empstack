import { test } from "node:test";
import assert from "node:assert/strict";
import { html, rowsOf, tokens } from "./request-report.mjs";

test("rowsOf gives system sections and tools, largest first, MCP tools apart", () => {
  const rows = rowsOf({
    system: [{ type: "text", text: "short" }, { type: "text", text: `# Big\n${"x".repeat(400)}` }],
    tools: [{ name: "Read", description: "reads", input_schema: {} }, { name: "mcp__s__t", description: "y".repeat(100) }],
  });
  assert.deepEqual(rows.map((r) => r.id), ["system 2.1 Big", "tool mcp__s__t", "tool Read", "system 1.1 (start)"]);
  assert.equal(rows[1].kind, "mcp tool");
});

test("tokens counts ASCII at four characters and other characters one each", () => {
  assert.equal(tokens("abcdabcd"), 2);
  assert.equal(tokens("한국어"), 3);
});

test("html escapes text and gives each row a choice", () => {
  const page = html([{ name: "c.json", capture: { model: "m", system: "<b>&", tools: [] } }]);
  assert.match(page, /&lt;b&gt;&amp;/);
  assert.match(page, /<select data-id="system 1.1 b"><option value="original">/);
});

test("a row with a draft offers it first and shows its translation, what it drops and its size", () => {
  const draft = { id: "tool Read", tokensBefore: 20, tokensAfter: 3, ko: "읽기", draft: { description: "Reads.", params: { path: "file" } }, draftKo: "읽음", dropped: ["예시"] };
  const page = html([{ name: "c.json", capture: { tools: [{ name: "Read", description: "x".repeat(80) }] } }], new Map([["tool Read", draft]]));
  assert.match(page, /<select data-id="tool Read"><option value="draft">/);
  assert.match(page, /20 → <b>3<\/b>/);
  assert.match(page, /<li>예시<\/li>/);
  assert.match(page, /Reads\.\n\npath: file/);
});

test("a draft in the form the header describes, with no size before, takes the row's own", () => {
  const draft = { id: "tool Read", tokensAfter: 3, ko: "읽기", draft: "Reads.", draftKo: "읽음", dropped: [] };
  assert.match(html([{ name: "c.json", capture: { tools: [{ name: "Read", description: "x".repeat(80) }] } }], new Map([["tool Read", draft]])), /축약 대상 21 → <b>3<\/b>/);
});

test("a subagent capture takes a draft named for the subagent first", () => {
  const d = (ko) => ({ tokensBefore: 2, tokensAfter: 1, ko, draft: "x", draftKo: "x", dropped: [] });
  const drafts = new Map([["system 1.1 (start)", d("메인")], ["subagent system 1.1 (start)", d("서브")]]);
  const sub = html([{ name: "s", capture: { system: [{ text: "cc_is_subagent=true" }], tools: [] } }], drafts);
  assert.match(sub, /서브/);
  assert.doesNotMatch(sub, /메인/);
});

test("Copy choices keeps each capture's own choices for a row they share", async () => {
  const page = html(["1-main.json", "2-sub.json"].map((name) => ({ name, capture: { system: "Hello", tools: [] } })));
  // The page as the button sees it: each select with its capture and row, the first set to delete.
  const selects = [...page.matchAll(/<section data-capture="([^"]*)">|<select data-id="([^"]*)"/g)].reduce((all, [, capture, id]) => {
    if (capture) all.push({ dataset: { capture }, picks: [] });
    else all.at(-1).picks.push({ dataset: { id }, value: all.length === 1 ? "delete" : "original" });
    return all;
  }, []);
  for (const one of selects) one.querySelectorAll = () => one.picks;
  let copied;
  const document = { querySelectorAll: () => selects };
  const navigator = { clipboard: { writeText: async (text) => (copied = text) } };
  await new Function("document", "navigator", /<button onclick="([^"]+)"/.exec(page)[1]).call({}, document, navigator);
  assert.deepEqual(JSON.parse(copied), { "1-main.json": { "system 1.1 (start)": "delete" }, "2-sub.json": { "system 1.1 (start)": "original" } });
});
