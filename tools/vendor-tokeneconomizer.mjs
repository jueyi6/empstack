#!/usr/bin/env node
// Copies TokenEconomizer's Claude Code runtime into vendor/tokeneconomizer/,
// unmodified: scripts/ (the launchers and te_bootstrap.py) and lib/ (the package).
//
// Build the bundle first, in a clean export of the upstream commit:
//   python scripts/build_plugin.py --out <bundle>
//   node tools/vendor-tokeneconomizer.mjs <bundle>/tokeneconomizer
// Then record the commit in UPSTREAM.json.
import { cpSync, existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
if (!source || !existsSync(join(source, "scripts", "te_bootstrap.py")) || !existsSync(join(source, "lib", "tokeneconomizer")))
  throw new Error("usage: node tools/vendor-tokeneconomizer.mjs <bundle>/tokeneconomizer");

const target = fileURLToPath(new URL("../vendor/tokeneconomizer", import.meta.url));
const skip = new Set(["__pycache__", ".pytest_cache", ".DS_Store"]);
rmSync(target, { recursive: true, force: true });
for (const part of ["scripts", "lib"])
  cpSync(join(source, part), join(target, part), {
    recursive: true,
    filter: (path) => !skip.has(basename(path)) && !path.endsWith(".pyc"),
  });
console.log(`vendored ${source} -> ${target}`);
