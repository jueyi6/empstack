#!/usr/bin/env node
// Type-checks plugin/hooks/*.ts and *.tsx against dev/types/claude-code.d.ts, a
// stub of the 'claude-code' module (why a stub: its header). Every hook runs
// through those files, and the node tests import none of them; the one test
// that loads them needs the claude binary, which CI lacks.
//   node dev/tools/hooks-typecheck.mjs [--hooks <folder>]
// Needs tsc: `npm ci --ignore-scripts` in plugin/skills/empstack/scripts.
// dev/types/hooks-known-errors.txt lists the errors the tree already has, one per
// line as `<file> <TS code> <message>`; they pass, and any other error fails.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { isMain, root } from "./measure.mjs";

export const TSC = join(root, "plugin", "skills", "empstack", "scripts", "node_modules", "typescript", "lib", "tsc.js");
export const STUB = join(root, "dev", "types", "claude-code.d.ts");
export const KNOWN = join(root, "dev", "types", "hooks-known-errors.txt");

// One error per tsc line that starts a file(line,col) report; the lines after it are its detail.
export function parseErrors(output) {
  return [...output.matchAll(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/gm)].map((m) => ({
    file: m[1].replace(/\\/g, "/"),
    line: Number(m[2]),
    code: m[4],
    message: m[5],
  }));
}

export const keyOf = (e) => `${e.file} ${e.code} ${e.message}`;

export const knownErrors = (file = KNOWN) =>
  existsSync(file)
    ? readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"))
    : [];

// Each known line excuses one error, so a second copy of the same error still fails.
export function unexcused(errors, known) {
  const left = new Map();
  for (const k of known) left.set(k, (left.get(k) ?? 0) + 1);
  return errors.filter((e) => {
    const n = left.get(keyOf(e)) ?? 0;
    if (n) left.set(keyOf(e), n - 1);
    return !n;
  });
}

// { skipped } when tsc is not installed, else { errors } with the ones the known file does not excuse.
export function hooksTypecheck(hooks = join(root, "plugin", "hooks"), known = knownErrors()) {
  if (!existsSync(TSC)) return { skipped: "tsc is not installed (npm ci --ignore-scripts in plugin/skills/empstack/scripts)" };
  // tsc names files relative to its cwd, which the OS gives as the real path: macOS's /var is a link to
  // /private/var, and a linked path would name module.tsx as ../../var/.../module.tsx, which no known line matches.
  hooks = realpathSync(hooks);
  const scratch = mkdtempSync(join(tmpdir(), "empstack-hooks-types-"));
  try {
    const config = join(scratch, "tsconfig.json");
    writeFileSync(config, JSON.stringify({
      compilerOptions: {
        target: "es2023", lib: ["es2023"], types: [], module: "esnext", moduleResolution: "bundler",
        // The engine is typed any, so a callback's parameters cannot be inferred from it.
        strict: true, noImplicitAny: false, noEmit: true, skipLibCheck: true,
        jsx: "react", jsxFactory: "h", jsxFragmentFactory: "Fragment",
      },
      include: [STUB, join(hooks, "*.ts"), join(hooks, "*.tsx")].map((p) => p.replace(/\\/g, "/")),
    }));
    const run = spawnSync(process.execPath, [TSC, "-p", config, "--pretty", "false"], { cwd: hooks, encoding: "utf8", maxBuffer: 1 << 26 });
    const output = `${run.stdout}${run.stderr}`;
    const errors = parseErrors(output);
    // tsc failed without a report we can read, e.g. a bad config.
    if (run.status !== 0 && !errors.length) return { errors: [{ file: "tsc", line: 0, code: "", message: output.trim().slice(0, 500) }] };
    return { errors: unexcused(errors, known) };
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function main() {
  const { values } = parseArgs({ options: { hooks: { type: "string" } } });
  const result = hooksTypecheck(values.hooks && resolve(values.hooks));
  if (result.skipped) {
    console.error(`hooks typecheck not run: ${result.skipped}`);
    process.exit(2);
  }
  for (const e of result.errors) console.log(`${e.file}(${e.line}): ${e.code} ${e.message}`);
  console.log(result.errors.length ? `\n${result.errors.length} type error(s) in plugin/hooks` : "ok: plugin/hooks type-checks");
  process.exit(result.errors.length ? 1 : 0);
}

if (isMain(import.meta.url)) main();
