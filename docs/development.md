# Development

[README](../README.md) · [한국어](development.ko.md)

## How it is built

- **pstack first.** Where pstack and Matt's skills overlap, pstack's skill ships. Matt's overlapping skills are left out.
- **One track.** Matt's wayfinder, spec and ticket skills became playbooks beside pstack's, so every task goes through one catalog of stages and each playbook names the next. Wayfinder's tickets are resolved with pstack's tools, and a finished map is settled input to what follows.
- **Claude only.** Every agent runs on a Claude model. Cursor-only tools and paths are replaced with what Claude Code has.
- **TokenEconomizer, ported by meaning.** Its Claude Code runtime lives in `plugin/te/`. Every line empstack changed there carries a `# empstack:` comment, and `node dev/tools/te-drift.mjs` lists them against the pinned upstream. What it does at each hook event runs in the hooks module instead, from `plugin/hooks/lib/te/`, on the same state files; `dev/UPSTREAM.json` names the upstream files that replaces.

## Testing

`dev/tools/check.mjs` holds every always-loaded text to a size budget, and every pull request and every push to `main` runs the tests on Ubuntu, Windows and macOS. The one test that loads the hooks module needs the `claude` binary, which CI lacks, so CI type-checks `plugin/hooks` and a maintainer runs that test by hand (`EMPSTACK_REQUIRE_MODULE_TEST=1` fails the gate where it cannot run).

## Layout

| Path | Purpose |
| --- | --- |
| `plugin/` | What Claude Code installs. The marketplace `source` points here, so `dev/` and the files outside it never reach an install. |
| `plugin/skills/empstack/` | The entry skill, its playbooks, `worker.md`, PR scripts. |
| `plugin/skills/<name>/` | Every other skill and command. |
| `plugin/agents/` | `slim` (the short main agent), `worker` (subagent for any work) and `comment-sicko` (comment review). |
| `plugin/hooks/` | The hooks module `module.tsx`: its checks on each hook event in `lib/` (TokenEconomizer's in `lib/te/`), `tools.ts`, the sidebar (`sidebar.tsx`, on the rows `panel.ts` works out), and a file for each thing the module keeps: the switchboard (`switches.ts`), Claude Code's settings (`settings.ts`), running subagents and sessions (`running.ts`), changed spawns (`spawn.ts`). |
| `plugin/mcp-proxy/` | The `mcp idle` switch: `proxy.mjs` starts a Claude desktop app MCP server on its first tool call and stops it after an idle time, and `wrap.mjs` routes the desktop configs through it by hand. The hooks module does the same at session start with `plugin/hooks/lib/mcp-idle.mjs`. See `plugin/mcp-proxy/README.md`. |
| `plugin/te/` | TokenEconomizer, with empstack's changes marked `# empstack:`. |
| `plugin/licenses/`, `plugin/GLOSSARY.md` | The upstream license texts, and the terms the skills use. |
| `docs/`, `assets/` | The pages the README links to, and its pictures. |
| `dev/` | Maintainer files that an install does not carry. |
| `dev/readme-art/` | Redraws the README's pictures of the sidebar from its code, with a made-up task: `python dev/readme-art/render.py`. Run it after the sidebar changes. `node dev/readme-art/tokens.mjs` redraws the first-request picture from the README's token table. |
| `dev/UPSTREAM.json` | The upstream versions and commits this tree comes from. |
| `dev/tests/` | The hook tests and the MCP proxy tests. |
| `dev/tools/upstream.mjs` | Read-only check: the upstream files and commits that changed since the pins. |
| `dev/tools/check.mjs` | Lint, size budgets and the tests. |
| `dev/tools/release.mjs` | A release in three steps: the version commit after `check.mjs`; the installed plugin brought to it and a PR whose checks run on three OSes; once they pass, `.github/workflows/ship.yml` fast-forwards `main` to it and tags it `v<version>`. The version commit fails where the module test cannot run. A release that changes a workflow ships by hand with `ship`. To hold a release whose PR is open, turn the PR into a draft; ready again, it lands by a rerun of the ship workflow or by `ship`. A release already out is taken back by reverting it and releasing again: only a higher version reaches users. |
| `dev/tools/hooks-typecheck.mjs` | Type-checks `plugin/hooks/*.ts` and `*.tsx` against a stub of `claude-code` (`dev/types/`), which CI can run without a claude binary. |
| `dev/tools/engine-drift.mjs` | Claude Code as an upstream: what changed in the engine since `dev/ENGINE.json` recorded it. It compares each tool, prompt section and attachment a real session sends, marking the ones empstack's hooks touch, and lists the type errors against the engine's own declarations that `dev/types/engine-known-errors.txt` does not excuse. `--write` records the engine. `--offline` runs the part that needs no sign-in and sends nothing out: those types, the parameters of the tools Claude Code serves, and what the overlay takes off a request. `.github/workflows/engine.yml` runs it every day on the newest Claude Code and fails when something empstack relies on broke, and GitHub then mails the maintainer. After a fix, or a change to the overlay table, `--offline --write` records it again. |
| `dev/tools/playbook-graph.mjs` | The routing checks in `dev/tools/check.mjs`. They follow every path from the entry skill's stages through each playbook's **Next:** line. |
| `dev/tools/tool-cost.mjs` | What each tool's schema costs per request, and what `plugin/hooks/tools.ts` saves. |
| `dev/tools/te-patterns.py` | Writes `plugin/hooks/lib/te/patterns.mjs`, the regular expressions of TokenEconomizer's loop guard, from its Python, spelled so JavaScript matches the same text. `--check` exits 1 when the file is out of date. |
| `dev/tools/te-drift.mjs` | What empstack changed in `plugin/te/` against the pinned TokenEconomizer, upstream's own change between two commits, a merge of that change, and upstream's tests run on `plugin/te/`. |
| `dev/tools/port-review.mjs` | The lead's review after a port, read from the update ledger: each upstream hunk and its note beside the empstack diff of the document it landed in, with a token row and a checklist line, and the reason for each change not taken. |
| `dev/tools/token-report.mjs` | What a change costs in tokens, per file and in the text every session or task pays for. |
| `dev/tools/hook-bench.mjs` | Times every hook per event against a git revision. |
| `dev/tools/engine-bench.mjs` | What empstack's hooks cost inside Claude Code: real Haiku sessions with and without empstack, timed per hooks module event and around each tool call from the debug log and transcript. `--base <ref>` runs empstack at that commit on the other side, so a change's before and after share one machine state. |
| `dev/tools/live-check.mjs` | Real sessions on Haiku at low effort with the host's own PATH and scratch homes: TokenEconomizer, the session-start note, hook errors, files written into the plugin folder, skills followed, the MCP proxy. |
| `dev/tools/plugin-eval.mjs` | The eval suite in `dev/evals/`, run by `claude plugin eval` on Haiku: what the skill listing shows, `recall` starting only when typed, the session-start note arriving once, the bug fix playbook opening for a bug, and nothing opening for a trivial question. `--broken` runs each case on a deliberately broken plugin, which it must fail; `--ablation` runs it without empstack too. |
| `dev/tools/install-smoke.mjs` | Installs a clone of HEAD through `claude plugin marketplace add` and `install` into an empty config folder with no API key, as a new user does, and checks the plugin is enabled at its version, no tracked file is missing, `claude plugin validate` passes, and the hooks module calls nothing the released Claude Code's own declarations lack. CI runs it on every OS. |
| `dev/tools/request-report.mjs` | Turns what the `dev/probes/request-capture` plugin saved (the system prompt and tool list of each distinct model request, as the API receives them) into one HTML page: system sections and tools sorted by estimated tokens, each opening to its full text, with checkboxes to copy picks. |
| `dev/probes/request-replay/` | Load with `--plugin-dir` for `claude -p` run with `--tools ""`: requests go out with the system prompt and tools from `<cwd>/.request-replay.json` (a capture, optionally edited) and its `messages` if given, else with the first message's `<system-reminder>` blocks swapped for the file's `prelude`; the engine has no tool to run. Tests how a model acts on an edited app prompt. |
| `dev/tools/overlay-table.mjs` | Builds `plugin/hooks/lib/prompt-overlay.json`, the system prompt overlay's patches, from reviewed captures and the drafts picked for them, or with `--lines` from a line-by-line review (one patch per changed line; a line cut as said elsewhere applies only where that line is present): each patch names the lines it replaces by sha256. `--stale <capture.json>...` lists the patches that match none of the captures, taken with the overlay off. |
| `dev/tools/overlay-drift.mjs` | Run by `release.mjs prepare`: one `claude -p` request with the overlay off goes to a local server, and it prints how many tokens the shipped overlay table takes off this machine's Claude Code, with a warning under 70% of what `dev/ENGINE.json` records. It never stops a release. The text the desktop app adds is not measured. |
| `dev/tools/shadow-replay.mjs` | Tests whether the system prompt overlay changes what the model does. `points` picks decision points (a conversation up to a human message) from real desktop-app sessions, with `--next <regex>` only those after which the session made a matching tool call; `run` replays each through `dev/probes/request-replay` under arm A (a capture's system prompt and tools) and arm B (the same with an overlay table laid over them), one `claude -p` call per point and arm, resumable; `compare` scores the first responses by mechanical features (first action, tools, language, links, fences, length) and shows agreement within an arm (the noise floor, from repeats like `A,A2,B,B2`) against between arms. |
| `dev/tools/task-bench.mjs` | Real bug fixes from another project, run in Claude Code alone and with empstack, each graded by its fix commit's tests. It picks the tasks, drops those the model writes the fix for with no tools and no code, runs both sides and reads the result by the rules `dev/tools/task-bench.md` fixed before any run. |
| `dev/tools/fold-recovery.mjs` | How often the model goes back to a tool output the fold took out, from real transcripts: folds, recoveries partial and whole, by output size and by tool. |
| `dev/tools/session-overhead.mjs` | What empstack puts in front of the model over a session, from real transcripts: what its hooks inject and the model's reads of its instruction files. |
| `dev/tools/cue-report.mjs` | How often the model followed each text empstack puts in front of it, and what the text cost, from old transcripts (`--transcripts 14`) or from a ledger empstack keeps only once you make the `ledger` folder in the plugin's data folder. |
| `dev/tools/subagent-routing.mjs` | How subagent work is split and routed, from real transcripts: per switch, model and effort, the count, cost and how often the work was redone. |
| `dev/tools/bench-reach.mjs` | Times the finish check on one long synthetic transcript, for this tree and a git revision, and says whether both give the same answer. |
| `dev/tools/routing/` | Benchmarks that a judge model runs on the skill and agent descriptions, the entry skill's stages, and which listed skill a real session starts and which file it opens first. |
| `.claude/skills/update-empstack/` | The maintainer runbook, a project skill. It is active only in a session opened in this repo and is not installed. |

## Updating from upstream

`.claude/skills/update-empstack/SKILL.md` is the runbook, a project skill that is active only in a session opened in this repo. `node dev/tools/upstream.mjs` lists the upstream files and commits that changed, subagents write a note on what each change means, and the lead decides which empstack document owns each idea and records it in a scratch ledger, `.empstack/update/<date>.md`: apply, apply adapted, or do not take, with the reason. Subagents edit those documents by meaning, TokenEconomizer included (`dev/tools/te-drift.mjs --upstream` shows upstream's change), and the lead reviews them against the ledger with `dev/tools/port-review.mjs` and `dev/tools/token-report.mjs`, then `node dev/tools/check.mjs` and the checks for what changed (`dev/tools/hook-bench.mjs`, `dev/tools/live-check.mjs`, and for the entry skill `node dev/tools/routing/smoke.mjs`, which sends a wayfinding, an unsettled feature and a bug-fix request three times each and checks that the right playbook opens first), `version` set to the pstack version, and a push on the maintainer's yes. `CHANGELOG.md` records each port, with a line for each upstream change: where it landed, or why it was not taken.
