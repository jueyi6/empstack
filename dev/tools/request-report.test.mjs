import { test } from "node:test";
import assert from "node:assert/strict";
import { html, rowsOf, sections, tokens } from "./request-report.mjs";

test("sections split at headings and top-level tags, keeping text before the first", () => {
  const got = sections("intro\n# Tone\nbe brief\n<env>\ncwd: x\n</env>\n## Git\nno force");
  assert.deepEqual(got.map((s) => s.title), ["(start)", "Tone", "env", "Git"]);
  assert.equal(got[1].text, "# Tone\nbe brief");
});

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

test("a subagent capture takes a draft named for the subagent first", () => {
  const d = (ko) => ({ tokensBefore: 2, tokensAfter: 1, ko, draft: "x", draftKo: "x", dropped: [] });
  const drafts = new Map([["system 1.1 (start)", d("메인")], ["subagent system 1.1 (start)", d("서브")]]);
  const sub = html([{ name: "s", capture: { system: [{ text: "cc_is_subagent=true" }], tools: [] } }], drafts);
  assert.match(sub, /서브/);
  assert.doesNotMatch(sub, /메인/);
});
