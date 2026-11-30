import { test } from "node:test";
import assert from "node:assert/strict";
import { frontmatter } from "./frontmatter.mjs";

test("block scalars, quoted values and lines it cannot read", () => {
  const bad = [];
  const text = ["---", "name: x", "description: >", "  Two lines,", "  folded.", 'quoted: "say \\"hi\\""', "single: 'it''s'", "  stray", "---", "body"].join("\r\n");
  assert.deepEqual(frontmatter(text, (line) => bad.push(line)), { name: "x", description: "Two lines, folded.", quoted: 'say "hi"', single: "it's" });
  assert.deepEqual(bad, ["stray"]);
  assert.equal(frontmatter("no frontmatter"), null);
});
