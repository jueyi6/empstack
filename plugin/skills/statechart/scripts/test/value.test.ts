import assert from "node:assert/strict";
import { test } from "node:test";
import { readMarks } from "../frontends/marks.ts";
import { parseValue } from "../frontends/value.ts";

test("a record printed with keys TLC leaves unquoted is read, whatever the key holds", () => {
  for (const key of ["주문", "Alice Smith", "a-b", "x.y", "Alice  Smith 2"]) {
    assert.deepEqual(parseValue(`[${key} |-> 0, b |-> TRUE]`), {
      kind: "function",
      printedAs: "record",
      keys: [key, "b"],
      values: [0, true],
    });
  }
  assert.deepEqual(parseValue("[]"), { kind: "function", printedAs: "record", keys: [], values: [] });
  assert.deepEqual(parseValue("[r |-> [주문 |-> <<1, 2>>]]"), {
    kind: "function",
    printedAs: "record",
    keys: ["r"],
    values: [{ kind: "function", printedAs: "record", keys: ["주문"], values: [{ kind: "function", printedAs: "tuple", keys: [1, 2], values: [1, 2] }] }],
  });
});

test("a model value that starts with a digit is one value, and numbers and intervals still read", () => {
  assert.deepEqual(parseValue("2PC"), { kind: "model", name: "2PC" });
  assert.deepEqual(parseValue("{2PC, 3PC}"), { kind: "set", members: [{ kind: "model", name: "2PC" }, { kind: "model", name: "3PC" }] });
  assert.equal(parseValue("-12"), -12);
  assert.deepEqual(parseValue("1..5"), { kind: "interval", lo: 1, hi: 5 });
});

test("a value that cannot be read names where, even when it ends too soon", () => {
  assert.throws(() => parseValue("[a |-> "), /cannot read TLA\+ value at "\|->/);
  assert.throws(() => parseValue("<<1, "), /cannot read TLA\+ value at ", "/);
  assert.throws(() => parseValue("[a 1]"), /cannot read TLA\+ value/);
});

test("a mark whose state holds a Korean record key or a model value like 2PC is read", () => {
  const [mark] = [...readMarks(['<<"M", <<[주문 |-> 0, Alice Smith |-> 1], 2PC>>, {"Rule"}>>'], "M")];
  assert.deepEqual(mark.broken, ["Rule"]);
  assert.deepEqual(mark.values, [
    { kind: "function", printedAs: "record", keys: ["주문", "Alice Smith"], values: [0, 1] },
    { kind: "model", name: "2PC" },
  ]);
});
