// Runs `npm run typecheck` in plugin/skills/empstack/scripts, which type-checks watch-pr and statechart.
// The node tests strip types without checking them, so a type error passes them.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { root } from "./measure.mjs";

export const SCRIPTS = join(root, "plugin", "skills", "empstack", "scripts");

// {} when it passes, { failed } with tsc's report, { skipped } when typescript is not installed.
export function scriptsTypecheck(dir = SCRIPTS) {
  if (!existsSync(join(dir, "node_modules", "typescript"))) return { skipped: `typescript is not installed (npm ci --ignore-scripts in ${dir})` };
  // npm is a .cmd shim on Windows, which only a shell runs.
  const run = spawnSync("npm", ["run", "--silent", "typecheck"], { cwd: dir, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 1 << 26 });
  return run.status === 0 ? {} : { failed: `npm run typecheck failed:\n${`${run.stdout}${run.stderr}`.trim()}` };
}
