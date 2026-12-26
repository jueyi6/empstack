// The Python that TokenEconomizer's launcher would take, for tests that run both sides of a rule JavaScript and its Python share.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import "../temp.mjs";

// Run by the path it reports: on Windows `python3` can be the Store stub, which exits 9009.
export const pythonAt = ([cmd, ...args]) => {
  const r = spawnSync(cmd, [...args, "-c", "import sys\nif sys.version_info >= (3, 10): print(sys.executable)"], { encoding: "utf8", windowsHide: true });
  const path = r.status === 0 ? r.stdout.trim() : "";
  return path && existsSync(path) ? path : undefined;
};
export const python = [[process.env.TE_PYTHON], ["python3"], ["python"], ["py", "-3"]].filter(([cmd]) => cmd).reduce((found, candidate) => found ?? pythonAt(candidate), undefined);

// EMPSTACK_REQUIRE_TE=1: a machine that cannot run these tests fails them instead of skipping them.
const unless = (runs) => ({ skip: !runs && process.env.EMPSTACK_REQUIRE_TE !== "1" && "needs python 3.10+ (EMPSTACK_REQUIRE_TE=1 fails instead)" });
export const needsPython = unless(python);

export const te = fileURLToPath(new URL("../../../plugin/te/scripts/te", import.meta.url));
const help = spawnSync("sh", [te, "--help"], { encoding: "utf8", windowsHide: true });
// Why `te` does not run here, if it does not.
export const teFailure = help.status === 0 ? undefined : String(help.error ?? help.stderr);
export const needsTe = unless(!teFailure);

export function runPython(args, options) {
  assert.ok(python, "no Python 3.10 or newer");
  const env = { ...process.env, PYTHONPATH: fileURLToPath(new URL("../../../plugin/te/lib", import.meta.url)), PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1", ...options?.env };
  return spawnSync(python, args, { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28, ...options, env });
}
// What `code` prints as JSON, given `input` as JSON on stdin.
export function inPython(code, input) {
  const r = runPython(["-c", code], { input: JSON.stringify(input) });
  assert.equal(r.status, 0, `${python}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}
