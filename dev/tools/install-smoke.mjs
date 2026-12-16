#!/usr/bin/env node
// Installs empstack the way a new user does and checks what lands, with no API key.
//
//   node dev/tools/install-smoke.mjs          install HEAD into an empty config and check it
//   node dev/tools/install-smoke.mjs --keep   leave the scratch folder for a look
//
// HEAD is cloned first, so only committed, tracked files take part, as from GitHub:
// a directory marketplace copies the working tree, ignored files included. The scratch
// folder name has a space and Hangul, as many home folders do. CLAUDE_CONFIG_DIR points
// at an empty folder, so nothing of this machine's own setup takes part.
// The hooks module is not run: it waits for a rollout flag that only a signed-in
// claude fetches.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { claudeSync } from "./routing/lib.mjs";

export function missingFiles(tracked, installed) {
  const have = new Set(installed);
  return tracked.filter((f) => !have.has(f));
}

export function listedPlugin(listJson, id) {
  let list;
  try {
    list = JSON.parse(listJson);
  } catch {
    return undefined;
  }
  return Array.isArray(list) ? list.find((p) => p.id === id) : undefined;
}

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join("/"));
}

function tail(text, lines = 15) {
  return (text ?? "").trim().split(/\r?\n/).slice(-lines).join("\n");
}

function main() {
  const { values: opts } = parseArgs({ options: { keep: { type: "boolean" } } });
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "install-smoke-"));
  const src = join(scratch, "클로드 src");
  const config = join(scratch, "클로드 config");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config };
  const problems = [];
  const run = (label, args) => {
    const r = claudeSync(args, { env, encoding: "utf8", timeout: 180_000 });
    if (r.status !== 0) problems.push(`${label} exited ${r.status ?? r.error?.code}:\n${tail(r.stdout + "\n" + r.stderr)}`);
    return r;
  };

  try {
    const clone = spawnSync("git", ["clone", "--quiet", root, src], { encoding: "utf8" });
    if (clone.status !== 0) throw new Error(`git clone failed: ${clone.stderr}`);
    const market = JSON.parse(readFileSync(join(src, ".claude-plugin", "marketplace.json"), "utf8"));
    const { version } = JSON.parse(readFileSync(join(src, "plugin", ".claude-plugin", "plugin.json"), "utf8"));
    const id = `${market.plugins[0].name}@${market.name}`;
    console.log(`install smoke: ${id} ${version} from a clone of HEAD, config ${config}`);

    run("claude plugin validate <marketplace>", ["plugin", "validate", src]);
    run("claude plugin marketplace add", ["plugin", "marketplace", "add", src]);
    if (!problems.length) run(`claude plugin install ${id}`, ["plugin", "install", id]);
    if (!problems.length) {
      const list = run("claude plugin list --json", ["plugin", "list", "--json"]);
      const entry = listedPlugin(list.stdout, id);
      if (!entry) problems.push(`claude plugin list does not show ${id}`);
      else {
        if (!entry.enabled) problems.push(`${id} is installed but not enabled`);
        if (entry.version !== version) problems.push(`${id} installed at ${entry.version}, plugin.json says ${version}`);
        const tracked = spawnSync("git", ["ls-files", "plugin"], { cwd: src, encoding: "utf8" }).stdout
          .split("\n").filter(Boolean).map((f) => f.slice("plugin/".length));
        const missing = missingFiles(tracked, filesUnder(entry.installPath));
        if (missing.length) problems.push(`${missing.length} tracked file(s) missing from the installed copy:\n${missing.slice(0, 20).join("\n")}`);
        run("claude plugin validate <installed copy>", ["plugin", "validate", entry.installPath]);
        console.log(`installed copy: ${tracked.length} tracked files, ${missing.length} missing`);
      }
    }
  } finally {
    if (opts.keep) console.log(`kept ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }

  if (problems.length) {
    console.log(problems.join("\n\n"));
    console.log(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log("install smoke passed");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
