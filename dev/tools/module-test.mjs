// Runs dev/tests/hooks/module.test.tsx, the one test that loads the hooks module
// (plugin/hooks/*.ts, *.tsx) the way Claude Code does, through `claude plugin test`.
// CI has no claude, so it runs on a maintainer's machine.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { root } from "./measure.mjs";
import { claudeSync } from "./routing/lib.mjs";
import { verdict } from "./quiet-run.mjs";

const pluginRoot = join(root, "plugin");
export const TIMEOUT_MS = 10 * 60_000; // a run takes one to four minutes, by how busy the machine is
const LOG = join(tmpdir(), "empstack-check", "module-test.log");

// `claude plugin test` runs a file's tests in turn and files side by side.
// Measured 2026-12-19 on 8 cores, alternating: 142-145 s as one file, 79-80 s as two, 60-62 s as three.
const PARTS = 3;
const PART = "const PART = { index: 0, of: 1 }";

// The module test as files that each register a share of its tests.
export function parts(source) {
  if (!source.includes(PART)) throw new Error(`module.test.tsx has no line \`${PART}\``);
  return Array.from({ length: PARTS }, (_, index) => source.replace(PART, `const PART = { index: ${index}, of: ${PARTS} }`));
}

// { skipped: <why> } where it cannot run, { failed: <why> } where it ran and did not pass, else {}.
// `claude plugin test` takes every *.test.ts under the folder it is given,
// watch-pr's node tests too, so it gets a copy holding the manifest, hooks/ and the module test.
export function moduleTest({ env = process.env, timeout = TIMEOUT_MS, log = LOG } = {}) {
  if (claudeSync(["--version"], { env, timeout: 30_000 }).status !== 0) return { skipped: "claude is not on PATH" };
  // removeLeftovers of sandbox.mjs knows this name.
  const copy = mkdtempSync(join(tmpdir(), `empstack-module-${process.pid}-`));
  try {
    cpSync(join(pluginRoot, ".claude-plugin", "plugin.json"), join(copy, ".claude-plugin", "plugin.json"));
    cpSync(join(pluginRoot, "hooks"), join(copy, "hooks"), { recursive: true });
    // The module test sits in dev/tests/hooks and reaches the hooks through
    // ../../../plugin/hooks; in the copy it sits in hooks/test, where ../ is hooks.
    const source = readFileSync(join(root, "dev", "tests", "hooks", "module.test.tsx"), "utf8").split("../../../plugin/hooks/").join("../");
    mkdirSync(join(copy, "hooks", "test"));
    parts(source).forEach((part, i) => writeFileSync(join(copy, "hooks", "test", `module-${i + 1}.test.tsx`), part));
    // stderr is read as well as shown: where settings or a policy turn hooks
    // modules off, or the rollout flag could not be fetched yet, the command exits 1
    // with "hooks modules are turned off here", which says nothing about the module.
    // On Windows the timeout ends cmd.exe, which runs claude, and not claude itself: a hung claude is left running.
    const run = claudeSync(["plugin", "test", copy], { env, timeout, stdio: ["inherit", "pipe", "pipe"], encoding: "utf8", maxBuffer: 1 << 26 });
    mkdirSync(dirname(log), { recursive: true });
    const text = `${run.stdout ?? ""}\n${run.stderr ?? ""}`.replace(/\r\n/g, "\n").trim();
    writeFileSync(log, text);
    if (run.error?.code === "ETIMEDOUT") return { failed: `claude plugin test did not finish in ${timeout / 1000} s`, verdict: `✗ module test: did not finish\nwhole log: ${log}` };
    if (run.status === 0) return { verdict: verdict("module test", 0, text, log) };
    if (/hooks modules are turned off here/.test(run.stderr ?? ""))
      return { skipped: "hooks modules are turned off here, or the rollout flag is not fetched yet (start claude once with network access and run again)" };
    return { failed: "claude plugin test failed", verdict: verdict("module test", run.status, text, log) };
  } finally {
    rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
