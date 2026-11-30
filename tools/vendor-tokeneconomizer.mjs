#!/usr/bin/env node
// Copies TokenEconomizer's Claude Code runtime into te/:
// scripts/ (the launchers and te_bootstrap.py) and lib/ (the package). Then it
// applies the patch list in UPSTREAM.json, and fails when a patch no longer
// matches, so a new upstream release shows which one to redo.
//
// Build the bundle first, in a clean export of the upstream commit:
//   python scripts/build_plugin.py --out <bundle>
//   node tools/vendor-tokeneconomizer.mjs <bundle>/tokeneconomizer
// Then record the commit in UPSTREAM.json.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
if (!source || !existsSync(join(source, "scripts", "te_bootstrap.py")) || !existsSync(join(source, "lib", "tokeneconomizer")))
  throw new Error("usage: node tools/vendor-tokeneconomizer.mjs <bundle>/tokeneconomizer");

const root = fileURLToPath(new URL("..", import.meta.url));
const target = join(root, "te");
const skip = new Set(["__pycache__", ".pytest_cache", ".DS_Store"]);
rmSync(target, { recursive: true, force: true });
for (const part of ["scripts", "lib"])
  cpSync(join(source, part), join(target, part), {
    recursive: true,
    filter: (path) => !skip.has(basename(path)) && !path.endsWith(".pyc"),
  });

const { patch = [] } = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).tokeneconomizer;
// A bundle built from a checkout with CRLF endings has them in its files. git
// stores te/ with LF, as the patches are written, so a patched file gets LF.
for (const { file, from, to } of patch) {
  const text = readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n");
  if (text.split(from).length !== 2) throw new Error(`${file}: the patch's "from" text must appear once; update UPSTREAM.json`);
  writeFileSync(join(root, file), text.replace(from, () => to));
}
console.log(`vendored ${source} -> ${target}, ${patch.length} patch(es) applied`);
