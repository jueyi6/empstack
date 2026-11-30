---
name: update-empstack
description: Maintainer runbook to port upstream releases into empstack.
disable-model-invocation: true
---

# Update empstack

empstack is a hand-merged copy of three upstreams, pinned in `UPSTREAM.json` at the repo root. An update ports what changed upstream since the pins. Nothing is generated. Work in a clone of the empstack repo, not in the plugin cache.

## 1. See what changed

Run `node tools/upstream.mjs`. It compares each pin with the upstream default branch and prints the changed files that empstack tracks, each with the empstack path it lands in. "Up to date" for all → report that and stop.

## 2. Port each change

For every listed file, read the upstream diff (`node tools/upstream.mjs --diff <upstream path>`) and apply its meaning to the empstack file by hand.

- **Skill bodies ported from pstack** (most of `skills/`): apply the diff, then make the new text Claude-native. `tools/port.mjs` holds the mechanical substitutions (tool names, model values, paths, skill prefixes) and can be run on a fresh checkout into a scratch folder to see what a mechanical port gives. Never overwrite the repo with its output.
- **Hand-written files**: `skills/empstack/SKILL.md`, `skills/help/SKILL.md`, `skills/setup/SKILL.md`, `skills/grill/SKILL.md`, `skills/research/SKILL.md`, `skills/setup-tracker/SKILL.md`, and the playbooks `wayfinder.md`, `decomposition.md` and `interview.md` in `skills/empstack/playbooks/`. Upstream changes to their sources (`poteto-mode`, `poteto-help`, `setup-pstack`, `grilling`, `grill-with-docs`, `research`, `setup-matt-pocock-skills`, `wayfinder`, `to-spec`, `to-tickets`) are merged by meaning. Matt's `wayfinder` lands in `playbooks/wayfinder.md`, and his `to-spec` and `to-tickets` in `playbooks/decomposition.md`. A take value in `UPSTREAM.json` that ends in `.md` names that file. Keep these files short.
- **watch-pr** (`skills/empstack/scripts/watch-pr/`): runs on Node, so upstream's Bun parts are merged by meaning. A `commander` option becomes an entry in `OPTIONS` in `cli.ts`, and a `bun:test` `expect()` becomes `node:assert` (`assertMatches` for `toMatchObject`). Upstream's `bootstrap.ts` and `bun.lock` are skipped. When `package.json` changes, run `npm install --package-lock-only` in `skills/empstack/scripts/` so CI's `npm ci` still matches it.
- **TokenEconomizer**: it is MIT, and empstack changes it only through the `patch` list under `tokeneconomizer` in `UPSTREAM.json`. Each entry names a `file`, the `from` text that must appear once, the `to` text and `why`. To change the vendored code, add an entry and apply it. Never edit `te/` any other way, since the next copy would lose the change. In a clean export of the new upstream commit run `python scripts/build_plugin.py --out <bundle>`, then `node tools/vendor-tokeneconomizer.mjs <bundle>/tokeneconomizer`, and keep the executable bit on `scripts/te` and `scripts/te-hook` (`git update-index --chmod=+x`). If its hook events or command arguments changed, update `hooks/hooks.json` and the `te-*` skills to match.
- **New upstream skill**: pstack → port it. Matt → take it only if it does a job pstack has no skill for, and say so in the report. Add it to `UPSTREAM.json` and to the table in `skills/help/SKILL.md`.
- **Removed or renamed upstream skill**: do the same here and fix every reference.

Rules that every port keeps:

- Claude only. No other vendor's model, no Cursor-only tool. A step with no Claude Code equivalent becomes `Skipped in Claude Code: <step>. <reason>.`
- pstack wins. Where a Matt skill overlaps a pstack skill or playbook, the pstack one stays and the Matt text is dropped.
- Only the `LISTED` skills in `tools/check.mjs` are model-invocable. Every other skill carries `disable-model-invocation: true` and is reached by path. A new skill gets a line in the entry skill or a playbook that names it, or a place in `MANUAL` when only the person can want what it does. The check fails until it has one.
- In `skills/empstack/SKILL.md` the stage sentence comes before any tool call, and the Interview playbook does not apply the Build rules first. Every playbook sits under one stage and ends with a **Next:** line, and the check fails until a new one has both.
- Cut filler. A sentence that repeats another file is replaced by a pointer to it.

## 3. Check

1. `node tools/check.mjs` passes.
2. Set the new `version` and `commit` in `UPSTREAM.json` and add a dated entry to `CHANGELOG.md`: upstream versions, what was ported, what was left out and why. Set `version` in `.claude-plugin/plugin.json` to the new pstack version. When pstack did not move, the version stays.
3. A port that changed a skill or agent description: `node tools/routing/descriptions.mjs --base HEAD` must route about as well as `HEAD` (99% names hidden at the last cut). A changed `skills/empstack/SKILL.md`: `node tools/routing/entry.mjs` must open the same first playbook on every task and stay as close to the reference skills as the unchanged file. A changed `LISTED` set or listed description: `node tools/routing/invoke.mjs`. A new skill needs two requests in `tools/routing/requests.jsonl`, and the check fails until it has them. Claude Code updated since the last port: `node tools/tool-cost.mjs`. A tool it lists as loaded in full that few tasks call goes into `DEFER` in `hooks/tools.ts`, and the token counts there are refreshed.
4. `node tools/routing/smoke.mjs` runs three tasks in real sessions with the working copy as the plugin, three times each, and must print 9 of 9: work too big and unclear for one session opens `playbooks/wayfinder.md`, an undecided feature opens `playbooks/interview.md`, a bug fix opens `playbooks/bug-fix.md`.

## 4. Ship

Commit, then push to `main` only on the user's yes. Claude Code updates the plugin only when `version` in `.claude-plugin/plugin.json` changes, so a push that keeps the version reaches new installs only. Existing installs get it with the next pstack version. Report to the user: upstream versions before and after, what changed for them, anything skipped.
