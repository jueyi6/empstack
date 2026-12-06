import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("diagram.mjs", import.meta.url));
const homes = [];
const tempHome = () => {
  homes.push(mkdtempSync(join(tmpdir(), "diagram-test-")));
  return homes.at(-1);
};
after(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })));
const run = (home, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, EMPSTACK_DIAGRAM_HOME: home } });

// A folder whose node_modules/pele draws a fixed SVG, or fails on "bad".
function fakePele() {
  const home = tempHome();
  const pkg = join(home, "node_modules", "pele");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), '{ "name": "pele", "main": "index.mjs" }');
  writeFileSync(join(pkg, "index.mjs"), `export const render = (text) => {
  if (text.includes("bad")) throw new Error("Parse error on line 2");
  return { svg: '<svg class="pele" viewBox="0 0 1500 300"><g class="pele-node teal"></g></svg>' };
};\n`);
  return home;
}

test("without Pele it says how to install it and exits 3", () => {
  const home = tempHome();
  const r = run(home, "a.mmd");
  assert.equal(r.status, 3);
  assert.match(r.stderr, /--install/);
  assert.ok(r.stderr.includes(home));
});

test("it writes a themed SVG next to the Mermaid file and says when it is wide", () => {
  const home = fakePele();
  const mmd = join(home, "flow.mmd");
  writeFileSync(mmd, "flowchart TB\n  A --> B\n  class A teal\n");
  const r = run(home, mmd);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /flow\.svg: 1500 x 300, wide/);
  const svg = readFileSync(join(home, "flow.svg"), "utf8");
  assert.match(svg, /\.pele \.pele-node\.teal\{--_s:#E1F5EE/);
  assert.match(svg, /@media \(prefers-color-scheme:dark\)/);
  assert.match(svg, /<rect width="100%" height="100%" fill="var\(--_bg\)"\/>/);
});

test("a Mermaid error names the file and exits 1", () => {
  const home = fakePele();
  const mmd = join(home, "broken.mmd");
  writeFileSync(mmd, "flowchart TB\n  bad\n");
  const r = run(home, mmd);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /broken\.mmd: Parse error on line 2/);
});

test("a browser that writes no PNG is a failure, even with a PNG left from an earlier run", () => {
  const home = fakePele();
  const mmd = join(home, "flow.mmd");
  writeFileSync(mmd, "flowchart TB\n  A --> B\n");
  writeFileSync(join(home, "flow.png"), "a PNG from an earlier run");
  // node stops at Chrome's first flag and writes nothing.
  const r = spawnSync(process.execPath, [script, mmd, "--png"], { encoding: "utf8", env: { ...process.env, EMPSTACK_DIAGRAM_HOME: home, EMPSTACK_DIAGRAM_BROWSER: process.execPath } });
  assert.match(r.stdout, /wrote no PNG\./);
  assert.doesNotMatch(r.stdout, /flow\.png$/m);
});
