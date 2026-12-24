#!/usr/bin/env node
// Installs empstack the way a new user does and checks what lands, with no API key.
//
//   node dev/tools/install-smoke.mjs          install HEAD into an empty config and check it
//   node dev/tools/install-smoke.mjs --keep   leave the scratch folder for a look
//
// HEAD is cloned first, so only committed, tracked files take part, as from GitHub:
// a directory marketplace copies the working tree, ignored files included. The scratch
// folder name has a space and Hangul, as many home folders do. CLAUDE_CONFIG_DIR points
// at an empty folder and claude runs in the scratch folder, so neither this machine's
// user settings nor this repo's .claude/ take part.
// The hooks module is not run: it waits for a rollout flag that only a signed-in
// claude fetches. Its calls are checked against the released Claude Code's own declarations
// instead: `claude plugin validate` prints a misspelled or removed one as a warning and exits 0.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { KNOWN, validateErrors } from "./engine-drift.mjs";
import { knownErrors, unexcused } from "./hooks-typecheck.mjs";
import { isMain, root } from "./measure.mjs";
import { claudeSync } from "./routing/lib.mjs";

export function listedPlugin(listJson, id) {
  let list;
  try {
    list = JSON.parse(listJson);
  } catch {
    return undefined;
  }
  return Array.isArray(list) ? list.find((p) => p.id === id) : undefined;
}

export function trackedPluginFiles(lsFilesZ) {
  return lsFilesZ.split("\0").filter(Boolean).map((f) => f.slice("plugin/".length));
}

// The files under dir, or the error code when dir cannot be read.
export function filesUnder(dir) {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join("/"));
  } catch (e) {
    return { error: e.code ?? e.message };
  }
}

// `files` is what filesUnder gave for entry.installPath.
export function entryProblems(entry, { id, version, tracked, files }) {
  if (!entry) return [`claude plugin list does not show ${id}`];
  const problems = [];
  if (!entry.enabled) problems.push(`${id} is installed but not enabled`);
  if (entry.version !== version) problems.push(`${id} installed at ${entry.version}, plugin.json says ${version}`);
  if (!entry.installPath) problems.push(`claude plugin list gives no installPath for ${id}`);
  if (!tracked.length) problems.push("git ls-files plugin listed nothing");
  if (files?.error) problems.push(`could not read the installed copy at ${entry.installPath}: ${files.error}`);
  else if (files) {
    const have = new Set(files);
    const missing = tracked.filter((f) => !have.has(f));
    if (missing.length) problems.push(`${missing.length} tracked file(s) missing from the installed copy:\n${missing.slice(0, 20).join("\n")}`);
  }
  return problems;
}

// `run` is what `claude plugin validate` gave for the plugin.
export function typeProblems(run, known) {
  try {
    return unexcused(validateErrors(run), known).map((e) => `plugin/hooks/${e.file}:${e.line} ${e.code} ${e.message} (not in dev/types/engine-known-errors.txt)`);
  } catch (e) {
    return [e.message];
  }
}

function tail(text, lines = 15) {
  return (text ?? "").trim().split(/\r?\n/).slice(-lines).join("\n");
}

function main() {
  const { values: opts } = parseArgs({ options: { keep: { type: "boolean" } } });
  const scratch = mkdtempSync(join(tmpdir(), "install-smoke-"));
  const src = join(scratch, "클로드 src");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(scratch, "클로드 config") };
  const problems = [];
  const run = (label, args) => {
    const r = claudeSync(args, { cwd: scratch, env, encoding: "utf8", timeout: 180_000 });
    if (r.status !== 0) problems.push(`${label} exited ${r.status ?? r.error?.code}:\n${tail(r.stdout + "\n" + r.stderr)}`);
    return r;
  };

  try {
    const clone = spawnSync("git", ["clone", "--quiet", root, src], { encoding: "utf8" });
    if (clone.status !== 0) throw new Error(`git clone failed: ${clone.stderr}`);
    const market = JSON.parse(readFileSync(join(src, ".claude-plugin", "marketplace.json"), "utf8"));
    const { version } = JSON.parse(readFileSync(join(src, "plugin", ".claude-plugin", "plugin.json"), "utf8"));
    const id = `${market.plugins[0].name}@${market.name}`;
    console.log(`install smoke: ${id} ${version} from a clone of HEAD in ${scratch}`);

    run("claude plugin validate <marketplace>", ["plugin", "validate", src]);
    run("claude plugin marketplace add", ["plugin", "marketplace", "add", src]);
    if (!problems.length) run(`claude plugin install ${id}`, ["plugin", "install", id]);
    if (!problems.length) {
      const entry = listedPlugin(run("claude plugin list --json", ["plugin", "list", "--json"]).stdout, id);
      const ls = spawnSync("git", ["-c", "core.quotePath=false", "ls-files", "-z", "plugin"], { cwd: src, encoding: "utf8" });
      const tracked = ls.status === 0 ? trackedPluginFiles(ls.stdout) : [];
      const files = entry?.installPath ? filesUnder(entry.installPath) : undefined;
      problems.push(...entryProblems(entry, { id, version, tracked, files }));
      if (Array.isArray(files)) {
        problems.push(...typeProblems(run("claude plugin validate <installed copy>", ["plugin", "validate", entry.installPath]), knownErrors(KNOWN)));
        console.log(`installed copy: ${tracked.length} tracked files, ${files.length} files`);
      }
    }
  } finally {
    if (opts.keep) console.log(`kept ${scratch}`);
    else {
      try {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
      } catch (e) {
        console.log(`could not remove ${scratch}: ${e.code ?? e.message}`);
      }
    }
  }

  if (problems.length) {
    console.log(problems.join("\n\n"));
    console.log(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log("install smoke passed");
}

if (isMain(import.meta.url)) main();
