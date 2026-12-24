import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TSC, hooksTypecheck, keyOf, parseErrors, unexcused } from "./hooks-typecheck.mjs";
import { root } from "./measure.mjs";

const output = [
  "io.ts(3,9): error TS2305: Module '\"./x\"' has no exported member 'y'.",
  "module.tsx(10,1): error TS2339: Property 'text' does not exist on type 'A | B'.",
  "  Property 'text' does not exist on type 'B'.",
].join("\n");

test("parseErrors reads each file(line,col) report and not the detail lines under it", () => {
  assert.deepEqual(parseErrors(output).map((e) => [e.file, e.line, e.code]), [["io.ts", 3, "TS2305"], ["module.tsx", 10, "TS2339"]]);
});

test("a known line excuses one error, not a second copy of it and not another file's", () => {
  const [a, b] = parseErrors(output);
  assert.deepEqual(unexcused([a, b], [keyOf(a)]), [b]);
  assert.deepEqual(unexcused([a, a], [keyOf(a)]), [a]);
  assert.equal(unexcused([{ ...a, file: "other.ts" }], [keyOf(a)]).length, 1);
});

// The hooks run through these files and the node tests import none of them.
test("a copy of plugin/hooks type-checks, and a broken file in it does not", { skip: !existsSync(TSC) && "tsc is not installed (npm ci --ignore-scripts in plugin/skills/empstack/scripts)" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-hooks-copy-"));
  try {
    cpSync(join(root, "plugin", "hooks"), dir, { recursive: true });
    assert.deepEqual(hooksTypecheck(dir).errors, []);

    appendFileSync(join(dir, "io.ts"), "\nexport const broken = ((\n");
    assert.ok(hooksTypecheck(dir).errors.some((e) => e.file === "io.ts"), "a syntax error in io.ts");
    cpSync(join(root, "plugin", "hooks", "io.ts"), join(dir, "io.ts"));

    writeFileSync(join(dir, "events.ts"), "import { nope } from './no-such-file'\nexport const x: number = nope\n");
    assert.ok(hooksTypecheck(dir).errors.some((e) => e.file === "events.ts"), "an import of a file that is not there");
    cpSync(join(root, "plugin", "hooks", "events.ts"), join(dir, "events.ts"));

    appendFileSync(join(dir, "pretool.ts"), "\nexport const wrong: number = 'text'\n");
    assert.ok(hooksTypecheck(dir).errors.some((e) => e.file === "pretool.ts"), "a type error in pretool.ts");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// The stub check allows an implicit any, and so says nothing of a missing one; Claude Code's own check, in the install smoke, does (TS7016).
test("each lib file a hooks file imports has its declarations", () => {
  const hooks = join(root, "plugin", "hooks");
  const files = readdirSync(hooks).filter((name) => /\.tsx?$/.test(name));
  const imported = files.flatMap((name) => [...readFileSync(join(hooks, name), "utf8").matchAll(/ from '\.\/(lib\/[\w-]+)\.mjs'/g)].map((m) => m[1]));
  assert.ok(imported.length > 0);
  assert.deepEqual([...new Set(imported)].filter((lib) => !existsSync(join(hooks, `${lib}.d.mts`))), []);
});
