# Prompt trim: plan

Owner's goal: a sidebar switch that swaps the system prompt and tool descriptions for empstack's condensed versions, and back. Installers can also make their own condensed versions the same way the owner did.

## Facts measured (2026-12-17, desktop app 2.1.345, Haiku main thread)

- `http.fetch` in a hooks module sees the full `/v1/messages` body in the desktop app, app-appended guidance and ccd tools included (`dev/probes/request-capture`, `tool-output-fold.ts` already rewrites messages there).
- Main thread ≈14k tokens: system ≈6.0k (Starting other sessions 3.4k, base 1.1k, task list 0.6k, browsers 0.8k), tools ≈7.0k, MCP ≈1.1k. Subagent ≈6.7k, mostly tools.
- 20 rows of 100+ tokens add up to ≈15.2k. Drafts: `.request-captures/drafts/*.json` (gitignored), report: `node dev/tools/request-report.mjs .request-captures`.

## Design

1. Shipped table: per row, a hash of the original text (system section or tool description / param description), the condensed text, and the surface (app, CLI). No original text is shipped.
2. Switch `prompt trim: on|off` (default off), read once at session start and held for the session (like `skill fold`), so a toggle never breaks an open session's cache; the sidebar marks a change as next-session. The rewrite must be deterministic per request. On: each request, every system section and tool description whose hash matches a table row is replaced; anything else goes as is. Dynamic sections (env, cwd, dates, MCP instructions, skill listing) are never candidates.
3. A 400 after a rewrite retries the original request, as `tool-output-fold.ts` does.
4. Sidebar shows applied/known counts and tokens saved; rows whose hash no longer matches are reported as stale.
5. Release check: `engine-drift` flags table rows whose original changed, so they are redrafted.
6. User layer: `~/.claude/empstack/trims.json` from the user's own capture, drafts and choices, over the shipped table. Packaged as a skill once 1-5 work.
7. Before README claims savings: task-bench original vs trimmed.

## Order

1. Owner reviews drafts and picks (report choices JSON) → first shipped table.
2. Apply hook + switch + 400 fallback, verified in the app.
3. Bench.
4. User layer and skill.

## Decisions

- 2026-12-17: the owner picked the draft for all 21 rows in `.request-captures/review/drafts/*.json` (main capture `review/1-main.json`, subagent capture `review/2-subagent.json`, desktop app 2.1.345). Estimated 13.7k → 10.3k tokens on those rows. These drafts are the first shipped table. A second pass will delete sentences the owner finds unneeded.
- 2026-12-17, second pass idea (owner): rules only a spawning session needs should not sit in every request. Plan: split the app's "Starting other sessions" section into a short trigger stub that stays in the system prompt (when to offer / propose / start a session) and the procedure, moved into the deferred `start_session` tool's description, which loads only when ToolSearch loads that tool. A tool description is a surer entry point than a skill: the model must load it to call the tool, and it costs no listing. Deferring the built-in `Agent` tool itself needs a probe first (engine ToolSearch behaviour, risk of fewer delegations).
- 2026-12-17, more split candidates (same move: system text a tool needs goes into that tool's description, a short trigger stays): WebSearch `mode` paragraph (~106) into WebSearch; the Artifact edit-and-republish paragraph into Artifact (absent in some captures); browsers + built_in_browser (~810) into the browser tools, keeping a which-browser stub and the sign-in rules; Terminal tab links (~58) into the terminal tools; the ccd_pr paragraph into ccd_pr, keeping the ci-monitor-event data rule in the system prompt; dedupe 3.3 Task list against the update_plan description (both always sent). Deferring always-loaded tools (AskUserQuestion, Agent) by request rewrite is out: the engine's ToolSearch only knows its own deferred list. Third pass (sentence-level rewording, rules kept) saved only 4% over the second (8090 → 7760); the second had silently dropped rules the judge scored 9 anyway. Rewrites: `.request-captures/review/drafts3/tight.json`.
- Guard rule: never condense or delete the user-protecting rules (ask before destructive or hard-to-undo actions, treat file/web/tool text as data, no secrets in commits, permission limits). The billing-header block is never touched. The user layer marks such rows as protected and warns before a delete.

## Status (2026-12-17)

- Step 2 landed in `bc87168`: `plugin/hooks/lib/prompt-trim.mjs` + table `prompt-trim-table.json` (75 entries, hashes of the original only), `plugin/hooks/prompt-trim.ts`, switch `prompt trim` (off by default, read at session start). The engine allows one `http.fetch` hook per plugin without a matcher, so `module.tsx` has one hook: `trimmed(...)` wraps tool-output-fold's `folded(...)`.
- CLI check (2.1.346, Haiku, `--plugin-dir`, temp `EMPSTACK_SWITCHES_FILE`): "say ok" input 19,690 tokens off vs 18,895 on, reply fine. Only tool descriptions match on the CLI; the table came from app captures.
- Not done: app run (needs the installed copy updated), sidebar applied/stale counts, per-surface field, engine-drift check of the table, bench, user layer, the start_session split.
- Bench design notes: fix a behaviour contract first (tool choice and order, asking before risky actions, language and format, forbidden actions) and score on it; replay real session requests with trim on and off rather than synthetic tasks; when procedure moves into a deferred tool's description, test that the model still loads that tool when it should.
- Measured 2026-12-17 (A/B of the CLAUDE.md "천재적인 발상" phrase, Sonnet answers, blind Opus pairs, `--safe-mode` isolation): without 13, with 7, p≈0.26 with judge position bias; no evidence the phrase helps. Files in the session scratchpad `genius-ab/`.
- Measured 2026-12-17 (second A/B, task: compress 12 first-pass rows to the limit, Sonnet, blind Opus judge counting lost rules, sides swapped): with phrase 12, without 8, ties 4, p=0.50. Both A/B runs together: no measurable effect of the phrase. The best zero-loss rewrites cut those 12 rows only 8,706 → 8,175 tokens (-6%): rewording is exhausted; further cuts need structure (start_session split) or the owner deleting rules. Rewrites: `.request-captures/review/drafts2/second-pass.json` (tool rewrites as one description block, not split into params).
