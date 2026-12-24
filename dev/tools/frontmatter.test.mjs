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

test("a value that strict YAML refuses or reads as something else is a bad line", () => {
  const badOf = (value) => {
    const bad = [];
    frontmatter(`---\ndescription: ${value}\n---\n`, (line) => bad.push(line));
    return bad.length > 0;
  };
  const refused = ["Set it up: check Python", "Ends with a colon:", "Use it # often", "'it's here", "'a' b", '"a" b', "- x", "? x", "[a, b", "{a}", "*x", "&x", "!x", "%x", "@x", "`x`", "|x"];
  assert.deepEqual(refused.filter((value) => !badOf(value)), []);
  const plain = ["Read C# and a:b, at 10:30", "it's here - or not?", "-x", "'it''s: here'", '"Set it up: check"', "", "true", "[Glob, Grep]"];
  assert.deepEqual(plain.filter(badOf), []);
});
