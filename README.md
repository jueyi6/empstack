# empstack for Claude Code

English | [한국어](README.ko.md)

One plugin, installed once, that makes Claude Code work through a full engineering workflow and costs fewer tokens doing it. You change no settings.

- [pstack](https://github.com/cursor/plugins) by Lauren Tan does the work: the playbooks, 24 principles, verification, review panels, PR handling.
- [Matt Pocock's skills](https://github.com/mattpocock/skills) do the planning: the interview, wayfinding (a map of decision tickets for work too big for one session), the spec, the tickets, the glossary and ADRs, cited research.
- [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) by Microsoft cuts what each session costs: it learns which tools a repository never uses and stops loading them, and it redirects a turn stuck in a loop.
- empstack's own hooks keep the work honest and short: a loop guard, finish checks, compaction handoffs, model routing, and a git-ignored `.empstack/` folder for throwaway files.

> **Early version.** Checked on one Windows PC only. macOS, Linux and each skill's behavior are not checked yet. Please report anything odd as an issue.

## What you get

Once it is installed, Claude Code works this way.

- **Every task gets a playbook.** The entry skill names one of five stages (Wayfind, Decide, Decompose, Build, Ship) and opens the one of 24 playbooks that fits. Each playbook ends by naming the next. A bug fix starts from a reproduction, and a UI or CLI change is proved by driving the real app.
- **Prompts stay small.** Tools few tasks call are listed by name only, which takes a CLI request from about 39,800 prompt tokens to 18,000. The skill listing shows 5 of 70 skills, and the other 65 cost nothing until a step opens one.
- **Each repository learns from its own sessions.** TokenEconomizer stops loading the tools a repository leaves unused over several sessions, and gives one back in the same session when the model searches for it. A failure that repeats across sessions becomes a fact told at session start, up to 4 facts and 150 tokens.
- **Loops get caught early.** A call that failed 3 times in a row with the same input is refused on the next try, with no model call. After about 18 tool calls, a judge model looks for a larger loop and redirects the turn once.
- **Unfinished work goes back.** A turn that ends with open plan items is sent back once with the list. So are a subagent report with no `Status:` line, and an edit that changed a definition while the files that use it went unopened.
- **Each subagent runs on the model its job needs.** At `auto`, the agent that starts a subagent picks the model and effort for that job. A switch you pin in `~/.claude/empstack/switches.md` overrides the pick.
- **Compaction keeps the plan.** The summary is written as a handoff, and afterward the model is told which skills and playbooks to reread and where the full transcript is.
- **It is tested where people run it.** `tools/check.mjs` holds every always-loaded text to a size budget, and on every pull request and every push to `main` it runs the tests on Ubuntu, Windows and macOS. The tests run with home paths that hold a space and Korean letters, and with git settings changed from their defaults.

The details are under [What runs on its own](#what-runs-on-its-own).

## Install

Requires Claude Code 2.1.287 or newer, Node.js 22.18 or newer, and Python 3.10 or newer (for TokenEconomizer; without Python everything else still works).

```
/plugin marketplace add jueyi6/empstack
/plugin install empstack@empstack
```

Then run `/empstack:setup` once. It checks Python and, when Python is missing, older than 3.10 or past end of life, offers to install the current stable release (`winget`, `brew` or your distribution's package), checks that Node.js is 22.18 or newer, and writes the switchboard, `~/.claude/empstack/switches.md`, where you can pin the model and effort wherever empstack starts a subagent. Skip it and every default applies.

When you set `CLAUDE_CONFIG_DIR`, read each `~/.claude/` path in this README as that folder. empstack then keeps its files in `$CLAUDE_CONFIG_DIR/empstack/`.

Uninstall these first if you have them: `mpstack`, `pstack`, Matt Pocock's skills, or the TokenEconomizer plugin. empstack carries its own copy of each, and two copies conflict.

It works in Claude Code only, not in Cursor or with other vendors' models.

## Use

Ask for engineering work as usual. A session-start hook sends every non-trivial task through the `empstack:empstack` skill, which first names the stage the task is at and the playbook it takes.

- **Wayfind.** The work is more than one session can hold and you do not know where to start. The Wayfinder playbook writes a map of decision tickets and resolves one per session, by interview, prototype or research, until nothing is left to decide.
- **Decide.** What to build is still open. The Interview playbook asks one round of questions at a time, each with a recommended answer, and looks up facts itself. A choice an experiment can settle gets a prototype, and a question about how the code works gets an investigation.
- **Decompose.** What to build is settled but takes more than one PR. The Decomposition playbook splits it into tickets with blocking edges and a Proof line each, on your tracker or as local files.
- **Build.** A change to make. It matches a playbook (bug fix, feature, refactoring, perf issue, and 6 more) and follows it through verification.
- **Ship.** A change to land. It opens the PR, watches it to green, lands a verified stack, or runs the whole queue on autopilot.

Each playbook ends by naming the one that comes next. Session pickup, Pause safely, Autonomous run and Worktree cleanup work at any stage.

`/empstack:<name>` runs any skill by hand. `/empstack:help` answers questions about empstack. `/empstack:language <language>` turns on the reply-language check below.

## What runs on its own

- **Loop guard**, in two stages. Stage 1: a call that failed 3 times with the same input, with no successful tool call in between, is refused on the next try, at once and with no model call. Stage 2: after about 18 tool calls, TokenEconomizer's judge looks for a larger loop (the same edits and failures over and over) and redirects the turn once. It never stops a turn.
- **Tool pruning.** A tool a repository leaves unused over several sessions is no longer loaded there. When the model later searches for it or calls it, a hook gives it back in the same session and says pruning, not the user, had refused it. A built-in tool Claude Code keeps listed under a rule is never pruned, since the rule would save nothing. Each session starts with one line naming what was left out, an MCP server for its tools: about 460 tokens where the names took about 6,300.
- **Repeat reads.** A Read of a file the same agent already read, with the same offset and limit and the same text back, is answered with a one-line note pointing to the earlier result while that result is still in the agent's context. The lead and each subagent count apart, and a compaction or a rewind starts the count over.
- **Deferred tools.** Tools few tasks call, such as `Artifact`, `PowerShell` and `Workflow` and the desktop app's browser, artifacts and docs tools, are listed by name only, and ToolSearch loads one when the model needs it. A CLI request drops from about 39,800 prompt tokens to 18,000.
- **Color diagrams.** Asked for a picture, the model writes Mermaid text and the `diagram` skill draws it as a color SVG that follows the light or dark theme. The desktop app shows it in the file pane, and a terminal opens it in the browser. The renderer, Pele, installs on first use into `~/.claude/empstack/diagram` (2.3 MB from npm). The desktop app's file-sending tool is told that a `.mmd` file shows as plain text.
- **Repository facts.** A failure that repeats across sessions (say `pytest` is missing but `python -m pytest` works) becomes a fact told at session start, at most 4 facts and 150 tokens, with no model calls. On a repository's first session, its earlier Claude Code sessions are read once, so learning does not start from zero.
- **Finish checks.** A turn that ends with open plan items, or a subagent that ends with an empty report or no `Status:` line, is sent back to finish. So is one whose edits changed a definition (a signature, a rename, a removal) while files that use the name went unopened that turn. It gets the list once and checks each file or says why it is unaffected.
- **Compaction.** The summary is written as a handoff, and after it the model is told which skills and playbooks to reread and where the full transcript is.
- **Delegation approval.** By default the lead states its delegation plan in one sentence and spawns. With `approval: on` in the switchboard, the first subagent waits for your yes after the plan.
- **Model routing.** Every subagent brief names its switch on a `Switch:` line. A switch you pinned sets that subagent's model, and its effort when the pin names one, whatever the call asked for. At `auto`, the AI that starts the subagent picks the model and effort itself, with the ladder as a starting point.
- **Spawn guard.** By default only autopilot's PR owners may start agents of their own. The `nested subagents` setting changes that.
- **Linked sessions.** In the desktop app, a session the lead starts must get the worker rules on its brief's first line, or a hook refuses it. So it decides what can be undone, and does not stop on a question nobody sees.
- **Side fixes.** An autonomous run fixes only what blocks its goal and lists the rest as follow-ups. With `side fixes: all` it fixes everything it finds that supports the goal, each in its own PR.
- **Reply-language check.** With a language set (Korean, Japanese, Chinese, Russian and others not written in Latin letters), a reply that comes out mostly English is sent back once to be written again in that language. Notes between tool calls are checked as the turn runs: an English one gets a reminder to write the rest of the turn in that language. With none set, writing in such a language and getting English back makes Claude offer to set it up. The check only corrects: which language to answer in is a line in your own memory (`CLAUDE.md`), which the command offers to add.
- **empstack pane.** The first skill or playbook a session opens puts an empstack pane beside the chat, minimized where the app allows. It shows the workflow the task is in: the stage and playbook, the playbook's steps or the session's task list with the step in progress, each subagent with its switch, model and effort under the step it started in, the playbooks the session has moved through and the next one. Below that are what this turn opened and, folded, every playbook and skill by group. The app decides where the pane sits, and `/empstack-panel` opens it again after you close it. With `pane: off` in the switchboard it opens only by that command. After `/reload-plugins` or in a resumed session it rebuilds from the conversation. It adds nothing to the model's context. With Korean set as the reply language, the pane is in Korean.

Commands for TokenEconomizer: `/empstack:te-status`, `te-config`, `te-toolprune`, `te-microskills`, `te-repos`.

## Small by design

The model's skill listing shows five skills: the entry skill, plus `help`, `recall`, `ketchup` and `diagram` for requests made outside a task. The other 65 skills and commands cost nothing until a step opens one. A few of them start only when you type them, such as `setup` and the TokenEconomizer commands, and `tools/check.mjs` fails on a skill that nothing starts. It also holds every always-loaded text to a size budget: the entry skill (9,500 characters), each listed skill's description (150), each agent description (250) and the session-start note (560).

## How it is built

- **pstack first.** Where pstack and Matt's skills overlap, pstack's skill ships. Matt's overlapping skills are left out.
- **One track.** Matt's wayfinder, spec and ticket skills became playbooks beside pstack's, so every task goes through one catalog of stages and each playbook names the next. Wayfinder's tickets are resolved with pstack's tools, and a finished map is settled input to what follows.
- **Claude only.** Every agent runs on a Claude model. Cursor-only tools and paths are replaced with what Claude Code has.
- **TokenEconomizer, patched in one place.** Its Claude Code runtime is copied into `te/`, and the patch list in `UPSTREAM.json` is applied on top. empstack's glue lives in `hooks/handlers/te.mjs`.

## Layout

| Path | Purpose |
| --- | --- |
| `skills/empstack/` | The entry skill, its playbooks, `worker.md`, PR scripts. |
| `skills/<name>/` | Every other skill and command. |
| `agents/` | `poteto-agent` (subagent for any work) and `comment-sicko` (comment review). |
| `hooks/` | `guard.mjs` and its handlers, the hooks module `module.tsx` (with `tools.ts` and the pane's `panel.ts`), and the hook tests. |
| `te/` | TokenEconomizer, with the patches `UPSTREAM.json` lists. |
| `UPSTREAM.json` | The upstream versions and commits this tree comes from. |
| `tools/upstream.mjs` | Read-only check: what changed upstream since the pins. |
| `tools/check.mjs` | Lint, size budgets and the hook tests. |
| `tools/playbook-graph.mjs` | The routing checks in `tools/check.mjs`. They follow every path from the entry skill's stages through each playbook's **Next:** line. |
| `tools/port.mjs` | The mechanical substitutions, as an aid for a hand port of pstack and Matt's skills. |
| `tools/vendor-tokeneconomizer.mjs` | Copies a TokenEconomizer bundle into `te/` and applies its patches. |
| `tools/tool-cost.mjs` | What each tool's schema costs per request, and what `hooks/tools.ts` saves. |
| `tools/bench-reach.mjs` | Times the finish check on one long synthetic transcript, for this tree and a git revision, and says whether both give the same answer. |
| `tools/routing/` | Benchmarks that a judge model runs on the skill and agent descriptions, the entry skill's stages, and which listed skill a real session starts and which file it opens first. |

## Updating

For users: a release is a new `version` in `.claude-plugin/plugin.json`. The version is the pstack version empstack is ported from, such as `0.15.49`, and it moves only when pstack's does. Claude Code updates the plugin only when the version changes. With marketplace auto-update on, Claude Code fetches it, or run `claude plugin marketplace update empstack` and `claude plugin update empstack@empstack`. It applies to new sessions.

A fix that lands between pstack versions goes to new installs at once. An existing install gets it with the next pstack version, or sooner if you reinstall with `claude plugin uninstall empstack@empstack --keep-data` and `claude plugin install empstack@empstack`. `--keep-data` keeps empstack's session state.

For maintainers: `skills/update-empstack/SKILL.md` is the runbook. `node tools/upstream.mjs` shows what changed, pstack and Matt's skills are merged by meaning, TokenEconomizer is rebuilt, copied and patched with `tools/vendor-tokeneconomizer.mjs`, then `node tools/check.mjs`, a smoke test, `version` set to the pstack version, and a push. `CHANGELOG.md` records each port.

## Credits and license

pstack is © Lauren Tan, Matt Pocock's skills are © Matt Pocock, and TokenEconomizer is © Microsoft, all MIT. Their license texts are in `licenses/`. The merge, the rewrites, the hooks and the tools are © jueyi6, MIT. See `LICENSE`.
