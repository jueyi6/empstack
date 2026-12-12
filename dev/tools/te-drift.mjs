#!/usr/bin/env node
// What empstack changed in its TokenEconomizer: a unified diff of upstream at the
// commit dev/UPSTREAM.json pins, laid out as plugin/te/ is, against plugin/te/.
//
//   node dev/tools/te-drift.mjs [--stat] [--commit <sha>]   upstream (pin or <sha>) vs plugin/te/
//   node dev/tools/te-drift.mjs --upstream <old> <new> [--stat]
//                                                       upstream's own change, to port by meaning
//   node dev/tools/te-drift.mjs --test [--commit <sha>]     upstream's pytest suite against plugin/te/,
//                                                       less the tests KNOWN lists
//
// The Claude Code bundle (scripts/build_plugin.py) is a plain copy: plugin/scripts and the
// tokeneconomizer package, which dev/UPSTREAM.json's `vendor` map lays out as plugin/te/ has them.
// Exports are cached under the system temp folder. Set GITHUB_TOKEN ($(gh auth token)) on 403s.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
  "tests/test_live_hooks.py::test_with_propose_unused_tools_are_proposed_but_nothing_changes_until_applied": "commands are /empstack:te-*",
  "tests/test_live_hooks.py::test_by_default_unused_tools_are_removed_from_the_next_session_and_it_says_so": "commands are /empstack:te-*",
  "tests/test_live_repos.py::test_a_session_start_says_once_what_carrying_state_over_moved": "commands are /empstack:te-*",
  "tests/test_hook_queue.py::test_an_unreadable_queue_entry_is_dropped": "the drain goes through ctrl.store",
  "tests/test_hook_queue.py::test_idle_locks_go_and_a_queue_with_events_stays": "a queue with events is pruned once idle",
  "tests/test_hook_queue.py::test_the_prune_leaves_the_lock_of_a_session_older_than_idle": "idle .hot locks are pruned",
  "tests/test_store_windows_replace.py::test_windows_retries_a_read_blocked_by_another_process": "the store reads through its in-memory path",
  "tests/test_store_windows_replace.py::test_a_read_that_stays_blocked_raises_rather_than_reads_as_empty": "the store reads through its in-memory path",
  "tests/test_history_import.py::test_the_next_live_fold_under_auto_holds_nothing_that_rests_on_history": "auto holds a list resting on history too; fold keeps Claude Code's built-in tools",
  "tests/test_local_model.py::test_a_local_stuck_verdict_at_the_floor_redirects_with_a_local_nudge": "the writer's redirect comes in <redirect> tags",
  "tests/test_history_import.py::test_by_default_a_session_start_reads_no_history_and_an_import_by_hand_does": "history_import is on by default",
};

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

if (flag("--upstream")) {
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
  copyText(join(pluginRoot, "te"), join(work, "b", "te"));
  diff("a", "b", work);
  rmSync(work, { recursive: true, force: true });
}
