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

const OWN_LIST = "on Claude Code the tools left out are in empstack's own list: no settings file is written, so no list waits for one";
const COMMANDS = "a text names empstack's slash commands, `/empstack:te-...`";
const VALUES = "a learned fact names the variable and never keeps its value";
const LAPSES = "a signed-out pause lapses an hour after the last refusal, and the test writes one dated 1970";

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
  "tests/test_history_import.py::test_an_import_ignores_and_keeps_the_deny_list_in_place": OWN_LIST,
  "tests/test_live_hooks.py::test_a_deny_list_that_waited_a_day_is_written_even_if_sessions_never_pause": OWN_LIST,
  "tests/test_live_hooks.py::test_a_pending_deny_list_is_dropped_once_toolprune_is_no_longer_auto": OWN_LIST,
  "tests/test_live_hooks.py::test_a_pending_deny_list_leaves_out_what_was_given_back_meanwhile": OWN_LIST,
  "tests/test_live_hooks.py::test_a_protected_tool_is_never_left_out_and_a_rule_already_written_comes_back": OWN_LIST,
  "tests/test_live_hooks.py::test_a_session_still_writing_its_log_keeps_the_deny_list_waiting": OWN_LIST,
  "tests/test_live_hooks.py::test_a_settings_file_the_plugin_creates_is_kept_out_of_git": OWN_LIST,
  "tests/test_live_hooks.py::test_a_tool_protected_after_the_list_formed_is_not_written": OWN_LIST,
  "tests/test_live_hooks.py::test_a_tool_that_appears_after_a_deny_list_is_written_joins_the_catalog": OWN_LIST,
  "tests/test_live_hooks.py::test_apply_and_restore_touch_only_the_plugins_own_rules": OWN_LIST,
  "tests/test_live_hooks.py::test_by_default_a_deny_list_waits_until_the_repositorys_sessions_have_been_idle": OWN_LIST,
  "tests/test_live_hooks.py::test_by_default_unused_tools_are_removed_from_the_next_session_and_it_says_so": OWN_LIST,
  "tests/test_live_hooks.py::test_restore_takes_back_a_rule_whichever_write_of_apply_failed": OWN_LIST,
  "tests/test_live_hooks.py::test_the_fold_leaves_one_detached_waiter_and_a_second_one_leaves": OWN_LIST,
  "tests/test_live_hooks.py::test_the_web_is_never_proposed_and_an_old_deny_rule_for_it_is_given_back": OWN_LIST,
  "tests/test_live_hooks.py::test_tools_given_back_stay_back_until_named_again": OWN_LIST,
  "tests/test_live_safety.py::test_a_settings_file_that_does_not_parse_is_refused_not_overwritten": OWN_LIST,
  "tests/test_live_safety.py::test_a_symlink_at_the_temporary_name_is_not_written_through": OWN_LIST,
  "tests/test_live_safety.py::test_a_symlinked_settings_directory_is_refused[claude-.claude]": OWN_LIST,
  "tests/test_live_safety.py::test_a_symlinked_settings_file_is_refused_and_its_target_untouched": OWN_LIST,
  "tests/test_status_explain.py::test_applied_rules_belong_to_the_selected_checkout[True]": "`te status` calls it a list recorded as applied, no deny rules",
  "tests/test_live_hooks.py::test_micro_skills_is_off_by_default_and_learns_nothing": COMMANDS,
  "tests/test_live_hooks.py::test_with_propose_unused_tools_are_proposed_but_nothing_changes_until_applied": COMMANDS,
  "tests/test_live_repos.py::test_a_session_start_says_once_what_carrying_state_over_moved": COMMANDS,
  "tests/test_live_repos.py::test_te_repos_says_which_checkouts_tool_pruning_left_tools_out_of": COMMANDS,
  "tests/test_plugin_package.py::test_toolprune_note_after_refresh_catalog": COMMANDS,
  "tests/test_history_import.py::test_a_moved_checkouts_logs_are_matched_by_their_exact_folder": "a folder's name alone imports no session: two projects can share it",
  "tests/test_envfacts.py::test_history_fact_forms_only_when_probes_return_nothing": "no fact says that a repository has no remote: one cheap command shows it, and a repository gets one",
  "tests/test_envfacts.py::test_refused_hosts_form_a_boundary_fact_and_a_reachable_host_does_not": "a host that answers leaves the fact, which stays for the others",
  "tests/test_envfacts_args.py::test_a_value_set_in_the_code_counts_too": VALUES,
  "tests/test_envfacts_args.py::test_an_environment_variable_the_code_asks_for_and_its_working_value_become_a_fact": VALUES,
  "tests/test_status_explain.py::test_paused_model_calls_are_reported_without_exposing_the_error": LAPSES,
  "tests/test_status_explain.py::test_paused_proposer_does_not_hide_facts_that_can_still_be_injected": LAPSES,
  "tests/test_live_core.py::test_a_unittest_failure_is_known_by_its_traceback": "a traceback's first line names no failure, so where the exception is cut off the lines around it do",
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
    // Set inside a Claude Code session, where it names the `claude` a test expects not to find.
    const { CLAUDE_CODE_EXECPATH, ...outside } = process.env;
    const env = { ...outside, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: join(work, "pycache") };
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
