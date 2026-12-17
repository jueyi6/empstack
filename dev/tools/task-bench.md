# Task bench: empstack against Claude Code alone

Written 2026-12-14, before any task was picked. The rules below do not change once a task has run. A change starts a new bench with its own date.

## Question

With empstack installed, does a frontier model finish real bug fixes as often as Claude Code alone, and at lower cost?

## Sides

- **off**: Claude Code alone.
- **on**: Claude Code with this checkout's plugin (`--plugin-dir`) and the line setup writes, `"agent": "empstack:slim"` (`--settings`), so the main session runs as `empstack:slim`.

Both sides run `claude -p --setting-sources project,local --strict-mcp-config --permission-mode bypassPermissions`. That means no user settings and no MCP servers. Each session gets its own empstack state folder, and empstack's language and switchboard files are absent, as on a fresh install. Before any task, each side runs one uncounted warm-up session, so neither side pays for writing its prompt into the cache on a counted task.

Model: Opus 5.5 at `--effort medium`. Each task runs once per side.

## Tasks

The tasks come from [`npm/node-semver`](https://github.com/npm/node-semver). It has no runtime dependencies, runs its tests with tap, and has nothing to do with empstack, so no answer can reach a session through the plugin. The spec is `task-bench.node-semver.json`.

`pick` walks back from the `main` commit it records as `head`. It takes the first 10 commits that meet all three rules below, in order, without hand-picking:

1. The subject starts with `fix:` or `fix(...)`.
2. The commit changes at least one test file and edits one to three existing source files, adding none. Dependency, documentation and CI files are not source files.
3. The fix commit's tests fail on its parent and pass on the fix.

**Memory probe** (added 2026-12-17, after the pilot ran, so this starts a new bench and the pilot's results are dropped). node-semver is famous, and a model that already knows a fix passes on both sides, which hides any difference. Once the prompts are written, `probe` sends each prompt to the run's model with no tools, no code and one turn, and asks for the fix as a diff. Its score is the share of the fix's added source lines, whitespace aside and 10 characters or longer, that the answer holds. At half or more the task is recalled: from memory, or from the report alone, and either way it measures no work on the code. `run` leaves recalled tasks out and refuses a task with no probe on its model. If fewer than 10 tasks are kept, `pick` runs again with a higher `--count`, which keeps the written prompts and probes, and the new tasks get prompts and a probe.

## Prompts

Each task's prompt is one or two sentences, written like a user's bug report from the commit message and any linked issue. A prompt may name the public function or option a user calls. It never names the test, the file to change, or the fix. The prompts are committed in the spec before the first run.

## Grading

A session works in a copy of the parent commit, which is the commit before the fix. The spec's `setup` installs the dependencies without running their scripts. A dependency can bring in a later release of the project itself, which already has the fix, so that copy under `node_modules` is replaced by the parent commit's own code.

After the session ends, every test file is set as the fix commit has it. A test file the fix commit lacks is removed, whether the fix deleted it or the session added it. Then the whole suite runs. The command is the spec's `test`, `npx tap --no-coverage`. Exit 0 passes. If another test breaks, the task fails, even when the fix's own test passes.

## Reading the result

`judge` reads the results by these rules.

- **Passes.** Count the tasks that only one side passed. A side counts as better only when that split is 6:0 or more.
- **Cost, turns, tokens and context.** A side counts as lower only when it is lower in at least 8 of the 10 paired tasks.
- **Failed runs.** A run with no result, or one that ended on an error (a crash, a timeout, a usage limit, a sign-in failure), is run again, and the rerun replaces it. Nothing is judged until every pair is complete.
- **One setup.** Runs from different plugin files, models or efforts are never judged together. The plugin is identified by a hash of its files, so a commit that leaves `plugin/` unchanged keeps earlier runs.
- **Anything less.** If a measure misses its rule, it is reported as no difference.

## What the README may say

The README gets a task-cost claim only when the on side is cheaper in at least 8 of 10 tasks and does not lose on passes 6:0. Otherwise the README keeps only its first-request token table, and the result is used to find which procedure costs more than it returns.

## Recorded for each run

For each run, the bench records:

- whether it passed;
- its cost, turns and seconds, where turns are the main session's API calls (Claude Code's `num_turns` also counts the message a skill call adds, so it gives empstack one more);
- its tokens, split into input, cache writes, cache reads and output;
- its context: the prompt tokens of the main session's last API call (what it carried at the end) and of its largest;
- the session's diff and its stream;
- the hash of the plugin files it ran, and the checkout's commit.

## Running it

```
git clone https://github.com/npm/node-semver <clone>
node dev/tools/task-bench.mjs pick --spec dev/tools/task-bench.node-semver.json --repo <clone>
node dev/tools/task-bench.mjs probe --spec dev/tools/task-bench.node-semver.json --repo <clone> --model opus --effort medium
node dev/tools/task-bench.mjs run --spec dev/tools/task-bench.node-semver.json --repo <clone> --model opus --effort medium --only t01,t02 --out <run>
node dev/tools/task-bench.mjs run --spec dev/tools/task-bench.node-semver.json --repo <clone> --model opus --effort medium --only t03,t04,t05,t06,t07,t08,t09,t10 --out <run>
node dev/tools/task-bench.mjs judge --results <run>/results.jsonl
```

Write the prompts, run `probe`, and commit the spec before the first run.

The pilot runs t01 and t02 on both sides into the same `--out` folder as the full run, which then adds the other tasks with `--only t03,...,t10`. The pilot's results count only if nothing in the tool, the spec or the command changes after it. If anything changes, the pilot's results are dropped and all ten tasks run.
