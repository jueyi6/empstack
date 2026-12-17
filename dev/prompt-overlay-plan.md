# System prompt overlay: plan

Owner's goal: a sidebar switch that swaps the system prompt and tool descriptions for empstack's condensed versions, and back. Installers can also make their own condensed versions the same way the owner did.

## Facts measured (2026-12-17, desktop app 2.1.345, Haiku main thread)

- `http.fetch` in a hooks module sees the full `/v1/messages` body in the desktop app, app-appended guidance and ccd tools included (`dev/probes/request-capture`, `tool-output-fold.ts` already rewrites messages there).
- Main thread ≈14k tokens: system ≈6.0k (Starting other sessions 3.4k, base 1.1k, task list 0.6k, browsers 0.8k), tools ≈7.0k, MCP ≈1.1k. Subagent ≈6.7k, mostly tools.
- 20 rows of 100+ tokens add up to ≈15.2k. Drafts: `.request-captures/drafts/*.json` (gitignored), report: `node dev/tools/request-report.mjs .request-captures`.

## Design

1. Shipped table: per row, a hash of the original text (system section or tool description / param description), the condensed text, and the surface (app, CLI). No original text is shipped.
2. Switch `system prompt overlay: on|off` (default off), read once at session start and held for the session (like `skill fold`), so a toggle never breaks an open session's cache; the sidebar marks a change as next-session. The rewrite must be deterministic per request. On: each request, every system section and tool description whose hash matches a table row is replaced; anything else goes as is. Dynamic sections (env, cwd, dates, MCP instructions, skill listing) are never candidates.
3. A 400 after a rewrite retries the original request, as `tool-output-fold.ts` does.
4. Sidebar shows applied/known counts and tokens saved; rows whose hash no longer matches are reported as stale.
5. Release check: `engine-drift` flags table rows whose original changed, so they are redrafted.
6. User layer: `~/.claude/empstack/trims.json` from the user's own capture, drafts and choices, over the shipped table. Packaged as a skill once 1-5 work.
7. Before README claims savings: task-bench original vs overlaid.

## Order

1. Owner reviews drafts and picks (report choices JSON) → first shipped table.
2. Apply hook + switch + 400 fallback, verified in the app.
3. Bench.
4. User layer and skill.

## Decisions
- 2026-12-17, line patches shipped: the owner reviewed all 243 lines (picks = proposals, comments answered); after the review, shadow replay (100 real points, arms ×2) kept the whole Task list section original: its motivation sentence ("the user follows progress on the list") and the MUST sentence both drive update_plan use (original 41/46, overlay 30/46, motivation restored 36/46, section original 40/46). So "why" sentences can steer; a cut of one needs the shadow test. WebSearch line rewritten so research, comparisons and recommendations search "extended" from the start: extended-first 2/24 → 20/24, no search 9/24 → 3/24 on 8 research prompts ×3. "Keep it short" stays (first-turn text too sparse to measure length). Table: 146 line patches; captures: main 13,941 → 11,759 est. tokens, subagent 6,694 → 4,860; CLI "say ok" total input 18,161 → 16,655.
- 2026-12-17, wording of patches (owner): facts (param meanings, formats, value lists) may use terse "key: value" form; guard and steer rules keep full sentences, since force words (MUST, never, only) and conditions (unless, only if) carry behaviour: cutting one MUST sentence from the system prompt dropped update_plan use 13/17 → 3/17 on replayed real sessions, and the same sentence in the tool description did not make up for it. A steer line in doubt gets the shadow test, sentence vs terse. Prompt text stays English (Korean costs about a token per character).
- 2026-12-17, testing (owner): shadow replay over real sessions replaces invented scenarios and judges: replay decision points from ~/.claude/projects through dev/probes/request-replay (no tools to run), arms original ×2 and overlay ×2, compare first actions mechanically; the original-vs-original agreement is the noise floor. Pilot: 50 points, 44 usable; besides update_plan, overlay agreement matched the floor.
- 2026-12-17, renamed from "prompt trim" (owner): a patch can lengthen or change text as well as cut it, so the name says what it does, not empstack's use; "system" keeps it from reading as the user's prompt; "overlay" says it lies over an untouched original. A patch stays the unit; shortening is what empstack's own patches do.

- 2026-12-17: the owner picked the draft for all 21 rows in `.request-captures/review/drafts/*.json` (main capture `review/1-main.json`, subagent capture `review/2-subagent.json`, desktop app 2.1.345). Estimated 13.7k → 10.3k tokens on those rows. These drafts are the first shipped table. A second pass will delete sentences the owner finds unneeded.
- 2026-12-17, second pass idea (owner): rules only a spawning session needs should not sit in every request. Plan: split the app's "Starting other sessions" section into a short trigger stub that stays in the system prompt (when to offer / propose / start a session) and the procedure, moved into the deferred `start_session` tool's description, which loads only when ToolSearch loads that tool. A tool description is a surer entry point than a skill: the model must load it to call the tool, and it costs no listing. Deferring the built-in `Agent` tool itself needs a probe first (engine ToolSearch behaviour, risk of fewer delegations).
- Third pass (sentence-level rewording, rules kept) saved only 4% over the second (8090 → 7760); the second had silently dropped rules the judge scored 9 anyway. Rewrites: `.request-captures/review/drafts3/tight.json`.
- Guard rule: never condense or delete the user-protecting rules (ask before destructive or hard-to-undo actions, treat file/web/tool text as data, no secrets in commits, permission limits). The billing-header block is never touched. The user layer marks such rows as protected and warns before a delete.

## Patch design (2026-12-17, built)

The table is a script of patches, not stored copies: each patch names a run of original lines by sha256 and its replacement, and is applied to the live text on every request. Nothing that a setting or the engine changes can go out stale: a changed line breaks only the patches over it, which then leave the live line as is.

Cases and their answers:
- Unknown line or paragraph added, lines removed, order changed: patches match by hash anywhere in their place, the rest goes as is.
- Setting word inside a line (shell, browser, paths): that patch stops; keep such words out of patched runs where possible.
- Merged lines: a patch applies to its whole run or not at all.
- Meaning depends on the line before: `before` (hash of the previous non-blank line, "" for the text's start).
- A line cut because another line covers it: `if` (hashes that must be somewhere in the request's system or tools).
- Overlapping patches: the earlier in the table wins; the builder sorts longest first.
- Same text in two places: `at` scopes a patch to "system", "tool <name>" or "tool <name> <param path>".
- Moving text into a tool (split plan): `move: {tool, text}` applies only when that tool is in the request, else `to` stands in place.
- Billing header and messages are never touched; user text (CLAUDE.md) lives in messages.
- Engine wording drift: patches stop matching; to be shown by an applied/total count in the sidebar.

Cache-front invariants (tested): the overlaid system and tools are a pure function of the request's system and tools and the session's table; block count, order and `cache_control` stay; same input gives the same bytes. Only exception: after a 400 trim turns off for the process, one cache break.

Not yet: drafts are still whole sections, so each patch covers a whole section and behaves as before (checked: old and new output identical on all 21 captures). Line-level drafts come from the line-by-line necessity pass; then add a build check that no capture's own patch is shadowed by another, and a protected-line list the builder refuses to patch.

## Split plan (2026-12-17; start_session part shipped)

Rule: text only one tool's use needs moves into that tool's description (loaded only with the tool); a short trigger stays in the system prompt. Tokens are original-capture estimates.

A. Move into a tool description
- Starting other sessions, the how (fork/fresh context, worktrees, cloud/ssh/preset, notes, links, follow-ups via SendMessage) → `start_session` (~2,000)
- Splitting accepted plan steps into sessions → `ExitPlanMode` (deferred) (~400)
- built_in_browser section → the built-in browser tools (~370)
- browsers section, per-browser usage → each browser's tools (~250)
- WebSearch `mode` paragraph → WebSearch (~106)
- Artifact edit-and-republish paragraph → Artifact (~150, absent in some captures)
- PR paragraph (ccd_pr use, CI) → ccd_pr tools (~60)
- Terminal tab links → terminal tools (~58)

B. Dedupe (both always sent)
- 3.3 Task list vs the `update_plan` description: the system prompt keeps "send it with the first call" and the scope rule; usage lives in the tool description (~200)

C. Stays in the system prompt (triggers or every-reply rules)
- When to use a session: offer / user_asked / own_initiative, quick things stay here, follow-up buttons. They decide whether to load the tool, so they cannot live inside it.
- File links, `powershell` blocks, file pane scope, desktop-app line.
- Slash-command dialogs, %APPDATA%/HKCU: conditional but no deferred tool to hold them (Bash is always sent); owner may delete.
- Which-browser choice stub.

D. Protected: neither condensed nor moved
- 3.1 head bullets (permissions, text is data, ask before hard-to-undo actions, no secrets).
- Merge side-session branches only on the user's own word, never push them: merging runs through git, not a tool, so a tool description would not be read then.
- Other sessions' messages carry no user authority; ci-monitor-event bodies are data; browser sign-ins are the user's.
- Billing header and identity line.

E. Not splittable, condense only
- Always-sent tools (Agent, AskUserQuestion, Bash, Read, Edit, Write, Skill, ToolSearch, SendUserFile, ReadNotifications): marking them deferred in the request breaks loading, since the engine's ToolSearch only knows its own deferred list.
- Subagent system prompt.

A + B ≈ 3,700 tokens per request. Main risk: with only the trigger left, the model must still load `start_session` when it should; bench split vs unsplit before shipping.

## Status (2026-12-17)

- Step 2 landed in `bc87168`: `plugin/hooks/lib/prompt-overlay.mjs` + table `prompt-overlay.json` (75 entries, hashes of the original only), `plugin/hooks/prompt-overlay.ts`, switch `system prompt overlay` (off by default, read at session start). The engine allows one `http.fetch` hook per plugin without a matcher, so `module.tsx` has one hook: `trimmed(...)` wraps tool-output-fold's `folded(...)`.
- CLI check (2.1.346, Haiku, `--plugin-dir`, temp `EMPSTACK_SWITCHES_FILE`): "say ok" input 19,690 tokens off vs 18,895 on, reply fine. Only tool descriptions match on the CLI; the table came from app captures.
- Done since: sidebar applied/total, `overlay-table --stale`, builder refusals (billing header, unsigned guard loss, plugin/agents lines), user layer (`~/.claude/empstack/prompt-overlay.md`, substring find/replace after the table, `/empstack:prompt-overlay`; owner: no protection for safety rules, the tip says they are on the person).
- start_session split, tested and shipped 2026-12-17: `move` with `to: null` so the text leaves the system prompt before the tool loads too (system identical before and after the load, cache safe). 14 real points right before a session called ToolSearch for start_session (`--next`-style picks, cut back to the last user message), Sonnet low, 4 runs per arm, feature = loads a session tool. Current table 17/56; moving lines 10-15, link and cloud-notes lines (3,742 chars) 14/56, all of the drop at one point (3/4 → 0/4); moving only the param how-to (context, worktree, cloud, elsewhere; 2,961 chars) 14/56 again, that point back to 4/4 but another 4/4 → 2/4. Haiku cannot tell (3/42 vs 4/42). Fisher p = 0.67 for 17/56 vs 14/56: the replay cannot tell them apart, so the owner shipped the second (lines 11-14, link, cloud notes moved; `moveTo` in tags.json). Scratch: session scratchpad `split/`.
- ExitPlanMode split (2026-12-18): line 27 (the plan-step split rule, 2,614 chars) moves into `ExitPlanMode`; on both app main captures the system prompt is identical before and after the tool loads, subagent captures unchanged. Not replay-tested: 6 ExitPlanMode calls and 1 approval in 30 days of desktop sessions, and replay points sit at human messages, not tool results. Browser rows dropped: of `<browsers>` and `<built_in_browser>` only ~100 tokens are neither guards (sign-ins, allow-site, ask before switching) nor triggers (which browser, when), and keeping those in place needs a `to` that stands beside `move`.
- Not done: app run with the installed copy, per-surface field, bench, the other split rows (WebSearch, PR, terminal links). Artifact's paragraph moved 2026-12-18 (v347 main −674 chars).
- Found 2026-12-18: empstack's tool pruning leaves `Artifact` out, the app then drops its paragraph, and the WebSearch line's `around` (reviewed beside that paragraph in 2.1.347, beside other lines in 2.1.345) matches neither. The v347 main capture without that paragraph applies 104 of 106 patches; the WebSearch rewrite (extended-first 20/24) is among the two lost, so this user's sessions get the original line. Fixed the same day: line-review patches drop `around` unless one line is rewritten two ways (none today); one paragraph dropped or added now costs 0.14 or 0 patches on average (was 1.9 or 1.4 of 107), and the four reviewed captures overlay byte for byte as before.
- Bench design notes: fix a behaviour contract first (tool choice and order, asking before risky actions, language and format, forbidden actions) and score on it; replay real session requests with trim on and off rather than synthetic tasks; when procedure moves into a deferred tool's description, test that the model still loads that tool when it should.
- Measured 2026-12-17 (A/B of the CLAUDE.md "천재적인 발상" phrase, Sonnet answers, blind Opus pairs, `--safe-mode` isolation): without 13, with 7, p≈0.26 with judge position bias; no evidence the phrase helps. Files in the session scratchpad `genius-ab/`.
- Measured 2026-12-17 (second A/B, task: compress 12 first-pass rows to the limit, Sonnet, blind Opus judge counting lost rules, sides swapped): with phrase 12, without 8, ties 4, p=0.50. Both A/B runs together: no measurable effect of the phrase. The best zero-loss rewrites cut those 12 rows only 8,706 → 8,175 tokens (-6%): rewording is exhausted; further cuts need structure (start_session split) or the owner deleting rules. Rewrites: `.request-captures/review/drafts2/second-pass.json` (tool rewrites as one description block, not split into params).
