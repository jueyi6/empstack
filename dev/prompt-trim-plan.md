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
