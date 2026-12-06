import assert from "node:assert/strict";
import { test } from "node:test";
import { list } from "../ir.ts";
import { list as leanList } from "../lean/ir.ts";

test("both pipelines join names with a serial comma", () => {
  const cases: [string[], string][] = [
    [[], ""],
    [["a"], "a"],
    [["a", "b"], "a and b"],
    [["a", "b", "c"], "a, b, and c"],
  ];
  for (const [items, joined] of cases) {
    assert.equal(list(items), joined);
    assert.equal(leanList(items), joined);
  }
  assert.equal(list(["blue", "pink", "teal"], "or"), "blue, pink, or teal");
});
