// Runs dev/tests/hooks/module.test.tsx, the one test that loads the hooks module
// (plugin/hooks/*.ts, *.tsx) the way Claude Code does, through `claude plugin test`.
// CI has no claude, so it runs on a maintainer's machine.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./measure.mjs";
import { claudeSync, command } from "./routing/lib.mjs";
import { quietRun } from "./quiet-run.mjs";

const pluginRoot = join(root, "plugin");
export const TIMEOUT_MS = 10 * 60_000; // a run takes one to four minutes, by how busy the machine is

// `claude plugin test` runs a file's tests in turn and files side by side.
// Measured 2026-12-31 on 8 cores (12 threads), 554 tests: 101 s as three files, 74 s as six, 71 s as ten.
const PARTS = 6;
const PART = "const PART = { index: 0, of: 1 }";

// The module test as files that each register a share of its tests.
export function parts(source) {
  if (!source.includes(PART)) throw new Error(`module.test.tsx has no line \`${PART}\``);
  return Array.from({ length: PARTS }, (_, index) => source.replace(PART, `const PART = { index: ${index}, of: ${PARTS} }`));
}

// `$` of a test raises no plugin.register, so the copy takes one as a command: its text is the refusal, empty for none.
export function withRegister(module) {
  const hook = "  on('plugin.register', ";
  if (!module.includes(hook)) throw new Error("module.tsx hooks no plugin.register");
  return module.replace(hook, `  on('command.run', { command: 'plugin.register' }, async ($, e) => ({ text: (await whyRefused($, JSON.parse(e.args))) ?? '' }))\n${hook}`);
}

// { skipped: <why> } where it cannot run, { failed: <why> } where it ran and did not pass, else {}.
// `claude plugin test` takes every *.test.ts under the folder it is given,
// watch-pr's node tests too, so it gets a copy holding the manifest, hooks/ and the module test.
export async function moduleTest({ env = process.env, timeout = TIMEOUT_MS, logDir, signal } = {}) {
  if (claudeSync(["--version"], { env, timeout: 30_000 }).status !== 0) return { skipped: "claude is not on PATH" };
  // removeLeftovers of sandbox.mjs knows this name.
  const copy = mkdtempSync(join(tmpdir(), `empstack-module-${process.pid}-`));
  try {
    cpSync(join(pluginRoot, ".claude-plugin", "plugin.json"), join(copy, ".claude-plugin", "plugin.json"));
    cpSync(join(pluginRoot, "hooks"), join(copy, "hooks"), { recursive: true });
    writeFileSync(join(copy, "hooks", "module.tsx"), withRegister(readFileSync(join(pluginRoot, "hooks", "module.tsx"), "utf8")));
    // The module test sits in dev/tests/hooks and reaches the hooks through
    // ../../../plugin/hooks; in the copy it sits in hooks/test, where ../ is hooks.
    const source = readFileSync(join(root, "dev", "tests", "hooks", "module.test.tsx"), "utf8").split("../../../plugin/hooks/").join("../");
    mkdirSync(join(copy, "hooks", "test"));
    parts(source).forEach((part, i) => writeFileSync(join(copy, "hooks", "test", `module-${i + 1}.test.tsx`), part));
    const late = AbortSignal.timeout(timeout);
    const [file, args, extra] = command(["plugin", "test", copy]);
    const run = await quietRun("module test", file, args, { env, windowsHide: true, ...extra, signal: signal ? AbortSignal.any([signal, late]) : late }, logDir);
    if (late.aborted) return { failed: `claude plugin test did not finish in ${timeout / 1000} s`, verdict: `✗ module test: did not finish\nwhole log: ${run.log}` };
    if (run.status === 0) return { verdict: run.verdict };
    // Where settings or a policy turn hooks modules off, or the rollout flag could not be fetched yet, the command
    // exits 1 with this, which says nothing about the module.
    if (/hooks modules are turned off here/.test(readFileSync(run.log, "utf8")))
      return { skipped: "hooks modules are turned off here, or the rollout flag is not fetched yet (start claude once with network access and run again)" };
    return { failed: "claude plugin test failed", verdict: run.verdict };
  } finally {
    rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
