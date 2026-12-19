#!/usr/bin/env node
// What empstack changed in its TokenEconomizer: a unified diff of upstream at the
// commit dev/UPSTREAM.json pins, laid out as plugin/te/ is, against plugin/te/.
//
//   node dev/tools/te-drift.mjs [--stat] [--commit <sha>]   upstream (pin or <sha>) vs plugin/te/
//   node dev/tools/te-drift.mjs --upstream <old> <new> [--stat]
//                                                       upstream's own change, to port by meaning
//   node dev/tools/te-drift.mjs --merge <old> <new>     merges that change into plugin/te/, empstack's own lines kept;
//                                                       a file it conflicts in is named and holds the markers
//   node dev/tools/te-drift.mjs --test [--commit <sha>]     upstream's pytest suite against plugin/te/,
//                                                       less the tests KNOWN lists
//
// The Claude Code bundle (scripts/build_plugin.py) is a plain copy: plugin/scripts and the
// tokeneconomizer package, which dev/UPSTREAM.json's `vendor` map lays out as plugin/te/ has them.
// The files its `ported` map names run as JavaScript, in the file it gives: the first form leaves them
// out, `--upstream` shows their changes like any other, and `--test` runs upstream's own copy of them
// on plugin/te/'s store, settings and fold.
// Exports are cached under the system temp folder. Set GITHUB_TOKEN ($(gh auth token)) on 403s.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const pluginRoot = join(root, "plugin");
const te = JSON.parse(readFileSync(join(root, "dev", "UPSTREAM.json"), "utf8")).tokeneconomizer;
const cache = join(tmpdir(), "empstack-te-upstream");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const after = (name, n = 1) => {
  const i = args.indexOf(name);
  return i < 0 ? [] : args.slice(i + 1, i + 1 + n);
};

async function exportAt(ref) {
  const dir = join(cache, ref.replace(/[^\w.-]/g, "_"));
  if (/^[0-9a-f]{40}$/.test(ref) && existsSync(join(dir, "pyproject.toml"))) return dir;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const headers = process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  const res = await fetch(`https://api.github.com/repos/${te.repo}/tarball/${ref}`, { headers });
  if (!res.ok) throw new Error(`${te.repo}@${ref}: HTTP ${res.status}${res.status === 403 ? " (set GITHUB_TOKEN=$(gh auth token))" : ""}`);
  writeFileSync(join(dir, "src.tgz"), Buffer.from(await res.arrayBuffer()));
  // Relative names: GNU tar reads "C:\..." as a remote host.
  execFileSync("tar", ["-xzf", "src.tgz", "--strip-components=1"], { cwd: dir });
  rmSync(join(dir, "src.tgz"));
  return dir;
}

const skip = (name) => name === "__pycache__" || name === ".pytest_cache" || name.endsWith(".pyc");

function copyText(from, to) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (skip(entry.name)) continue;
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) copyText(src, dst);
    else {
      mkdirSync(dirname(dst), { recursive: true });
      const data = readFileSync(src);
      writeFileSync(dst, data.includes(0) ? data : data.toString("utf8").replace(/\r\n/g, "\n"));
    }
  }
}

function layOut(src, dir) {
  for (const [from, to] of Object.entries(te.vendor)) copyText(join(src, from), join(dir, to));
}

function diff(a, b, cwd) {
  const r = spawnSync("git", ["-c", "core.quotepath=false", "diff", "--no-index", "--no-prefix", "--no-color", ...(flag("--stat") ? ["--stat=200"] : []), a, b], { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status > 1) throw new Error(r.stderr);
  process.stdout.write(r.stdout);
}

// Upstream tests that empstack's own changes in plugin/te/ break on purpose, each with
// why. --test leaves them out, so it fails only on what a port broke. A port
// that changes one of these behaviors updates this list.
const KNOWN = {
  "tests/test_history_import.py::test_the_next_live_fold_under_auto_holds_nothing_that_rests_on_history": "auto holds a list resting on history too; fold keeps Claude Code's built-in tools",
  "tests/test_local_model.py::test_a_local_stuck_verdict_at_the_floor_redirects_with_a_local_nudge": "the writer's redirect comes in <redirect> tags",
  "tests/test_history_import.py::test_by_default_a_session_start_reads_no_history_and_an_import_by_hand_does": "history_import is on by default",
  "tests/test_live_safety.py::test_the_background_te_imports_nothing_the_repository_carries": "a background te starts in its state folder, not the repository (a folder that is a process's working directory cannot be moved on Windows)",
  "tests/test_feedback.py": "`feedback` is off by default",
  "tests/test_single_pass_judge.py::test_default_mode_runs_two_calls_without_with_nudge": "the writer's redirect comes in <redirect> tags",
  "tests/test_single_pass_judge.py::test_single_pass_enabled_skips_second_call_or_falls_back_when_empty": "the writer's redirect comes in <redirect> tags",
  "tests/test_single_pass_judge.py::test_split_local_judge_route_disables_single_pass": "the writer's redirect comes in <redirect> tags",
  "tests/test_spawn_cwd.py::test_a_live_checkout_spawns_from_the_checkout": "a background te starts in its state folder, not the repository",
  "tests/test_dsh.py::test_the_plugin_folds_sessions_and_puts_the_learned_fact_in_its_section": "fails on upstream too where Windows' code page is not UTF-8",
  "tests/test_dsh.py::test_a_redirect_is_appended_to_the_tool_result_the_model_reads": "fails on upstream too where Windows' code page is not UTF-8",
  "tests/test_plugin_package.py::test_pi_completes_te_as_its_parser_declares_it": "`te upkeep` and `te repomap for-prompt` are empstack's, and it carries no pi extension",
};

const ported = Object.keys(te.ported);

async function test(src) {
  const work = mkdtempSync(join(tmpdir(), "empstack-te-test-"));
  try {
    const tree = join(work, "tree");
    cpSync(src, tree, { recursive: true });
    // conftest.py puts the checkout first on sys.path, so plugin/te/ replaces the package in it.
    for (const [from, to] of [...Object.entries(te.vendor), ["plugin/lib/tokeneconomizer", "te/lib/tokeneconomizer"]]) {
      rmSync(join(tree, from), { recursive: true, force: true });
      cpSync(join(pluginRoot, to), join(tree, from), { recursive: true, filter: (p) => !skip(p.split(/[\\/]/).pop()) });
    }
    for (const file of ported) cpSync(join(src, file), join(tree, file));
    for (const file of ported.filter((f) => f.startsWith("tokeneconomizer/"))) cpSync(join(src, file), join(tree, "plugin/lib", file));
    // tests/test_dead_code.py lists the checkout's files with git.
    for (const git of [["init", "-q"], ["-c", "core.autocrlf=false", "add", "-A"]]) execFileSync("git", git, { cwd: tree, stdio: "ignore" });
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(work, "pycache") };
    const r = spawnSync(pytestPython(), ["-m", "pytest", "-q", "-p", "no:cacheprovider", ...Object.keys(KNOWN).flatMap((id) => ["--deselect", id]), "tests"], { cwd: tree, env, stdio: "inherit" });
    return r.status ?? 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function pytestPython() {
  const has = (py) => spawnSync(py, ["-c", "import pytest"], { stdio: "ignore" }).status === 0;
  const base = process.env.PYTHON || "python";
  if (has(base)) return base;
  const venv = join(cache, "venv");
  const py = join(venv, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (!has(py)) {
    execFileSync(base, ["-m", "venv", venv], { stdio: "inherit" });
    execFileSync(py, ["-m", "pip", "install", "-q", "pytest"], { stdio: "inherit" });
  }
  return py;
}

// A three-way merge per file. A file of the `ported` map goes by hand into its JavaScript, so its name is printed.
function merge(work) {
  const base = join(work, "a");
  const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)));
  const own = new Set(ported.map((f) => normalize(Object.entries(te.vendor).reduce((path, [from, to]) => (path.startsWith(`${from}/`) ? to + path.slice(from.length) : path), f))));
  let conflicts = 0;
  for (const file of new Set([...files(base), ...files(join(work, "b"))])) {
    const [was, next, here] = [join(base, file), join(work, "b", file), join(pluginRoot, file)];
    const text = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
    if (text(was) === text(next)) continue;
    const say = (what) => console.log(`${what.padEnd(9)} ${file.replaceAll("\\", "/")}`);
    if (own.has(file)) say("by hand");
    else if (!existsSync(next)) {
      rmSync(here, { force: true });
      say("removed");
    } else if (!existsSync(was)) {
      mkdirSync(dirname(here), { recursive: true });
      cpSync(next, here);
      say("added");
    } else {
      const { status } = spawnSync("git", ["merge-file", "-L", "empstack", "-L", "old", "-L", "new", here, was, next]);
      if (status) conflicts++;
      say(status ? "CONFLICT" : "merged");
    }
  }
  return conflicts ? 1 : 0;
}

if (flag("--merge")) {
  const [old, now] = after("--merge", 2);
  if (!old || !now) throw new Error("usage: --merge <old> <new>");
  const work = mkdtempSync(join(tmpdir(), "empstack-te-drift-"));
  layOut(await exportAt(old), join(work, "a"));
  layOut(await exportAt(now), join(work, "b"));
  process.exitCode = merge(work);
  rmSync(work, { recursive: true, force: true });
} else if (flag("--upstream")) {
  const [old, now] = after("--upstream", 2);
  if (!old || !now) throw new Error("usage: --upstream <old> <new>");
  const work = mkdtempSync(join(tmpdir(), "empstack-te-drift-"));
  layOut(await exportAt(old), join(work, "a"));
  layOut(await exportAt(now), join(work, "b"));
  diff("a", "b", work);
  rmSync(work, { recursive: true, force: true });
} else {
  const src = await exportAt(after("--commit")[0] ?? te.commit);
  if (flag("--test")) process.exit(await test(src));
  const work = mkdtempSync(join(tmpdir(), "empstack-te-drift-"));
  layOut(src, join(work, "a"));
  for (const [from, to] of Object.entries(te.vendor))
    for (const file of ported.filter((f) => f.startsWith(`${from}/`))) rmSync(join(work, "a", to + file.slice(from.length)));
  copyText(join(pluginRoot, "te"), join(work, "b", "te"));
  diff("a", "b", work);
  rmSync(work, { recursive: true, force: true });
}
