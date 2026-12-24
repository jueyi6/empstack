import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEME_COLORS } from "../frontends/view.ts";
import { MARK_STYLES } from "../backends/mermaid.ts";
import { CLASS_STYLES } from "../lean/backends/mermaid.ts";

test("chart.css colors every class a TLA+ or Lean chart can carry", () => {
  const css = readFileSync(new URL("../../references/chart.css", import.meta.url), "utf8");
  const classes = [...THEME_COLORS, ...Object.keys(MARK_STYLES), "bugPath", "repeats", ...Object.keys(CLASS_STYLES)];
  assert.deepEqual(classes.filter((c) => !css.includes(`.pele .${c} `)), []);
});
