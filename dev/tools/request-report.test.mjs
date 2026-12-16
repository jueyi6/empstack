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

test("html escapes text and shows a checkbox per row", () => {
  const page = html([{ name: "c.json", capture: { model: "m", system: "<b>&", tools: [] } }]);
  assert.match(page, /&lt;b&gt;&amp;/);
  assert.match(page, /type="checkbox" value="system 1.1 b"/);
});
