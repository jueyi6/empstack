---
name: show-me-your-work
description: Log each decision in long unattended work so a reviewer can audit it.
disable-model-invocation: true
---

# Show me your work

Keep one canonical decision log per task.

## The format

A single TSV file, one row per decision. Cells stay single-line. Evidence is a pointer, not prose. `references/decision-log-template.tsv` holds the header row.

- **ts.** ISO8601 timestamp.
- **phase.** The phase or workstream.
- **decision.** What was chosen or done, one line.
- **why.** The reason in plain words. If a principle drove it, say it plainly, not as a jargon tag.
- **evidence.** A link or path that proves it: commit SHA, PR number, `file:line`, or a trace, screenshot or other output path. Never a paragraph.
- **result.** The outcome or predicate state: `tests green`, `reverted`, `pixel-diff 0`, `INCONCLUSIVE`, `open`.

Example:

```
ts	phase	decision	why	evidence	result
2026-05-24T09:02:00Z	frame	counted the work first, about 100 components and roughly 75 hours	wanted to know the size before starting a long run	commit 3a9f1c2	found 5 things to sort out before starting
2026-05-24T09:40:00Z	baseline	took screenshots of the old version before changing anything	so we can compare old against new and catch any visual change	scripts/snapshot.sh, baseline/	saved 120 reference screenshots
2026-05-24T11:15:00Z	widget	moved the widget styles over without changing how it looks	keep the change small and the result identical	commit 7c21e0a, pixel-diff 0	looks identical, tests pass
2026-05-24T12:30:00Z	widget	threw out a subagent's work because its screenshots were blank	checked the real files instead of trusting its summary	worktree reset	reverted, tightened the instructions for next time
```

## Start the log

1. Keep it uncommitted at `.empstack/<task-slug>.tsv`, which git ignores.
   - The work is ambitious enough that a reviewer needs the trail to trust the result → keep it at a tracked path from its first row, such as `decisions.tsv` in the work dir, and commit it.
2. Copy the template there for a clean log, or let `scripts/log.sh` write the header on first use.

## Log a row

1. Log decision points and checkpoints, not every action: a fork chosen, a unit completed with its verification result, a pivot or revert with its trigger, a blocker found, a gate fixed. A loop run logs one row per iteration. Skip the trivial and self-evident.
2. Write each entry the way you'd tell a teammate what you did: plain words, concrete actions (the **unslop** skill applies to log text).
3. Prefer evidence that committed scripts produce over hand-made one-offs (the **encode-lessons-in-structure** principle skill).
4. Append with `scripts/log.sh <logfile> <phase> <decision> <why> <evidence> <result>`. It stamps `ts`, writes the header on first use, strips stray tabs and newlines, and prefixes any cell starting with `=`, `+`, `-` or `@` with a single quote. A bare `printf` works too, if it cleans cells from generated or user-supplied text the same way.

The log is append-only. A wrong call gets a new row that supersedes it, and history stays as written.

## Runs and `start` rows

A run is one agent conversation, its later turns and any summary of it included. A pickup, a replacement agent or a new chat starts a new run.

1. Each time a run comes back to a log in a later turn, it first reads the log's last rows to see whether another run wrote since.
2. A run's first row in a log that already has rows has phase `start`, and so does its first row after another run's `start` row.
3. A `start` row names the `ts` range of the rows before it that this run did not write, and its evidence names this run, such as its agent id. Phase `start` means nothing else.

## Audit the log against the transcript

At the end of the run, before handing back, check that the log told the truth.

1. Read this run's transcript in this workspace's transcript folder, found as `../recall/references/reading-history.md` says.
2. Walk this run's rows against what actually happened. Each stretch of them begins at one of this run's `start` rows, or at the first row if this run created the log, and ends at the next `start` row of another run. Check that every row maps to a real decision or action, and that each row's evidence resolves and shows what the row claims.
3. Add a row for each fork, pivot or abandoned approach that shaped the work but isn't logged.
4. Correct the log, not the story. When a row records neither a real decision nor a real action, or its claim or evidence is wrong, add a row that supersedes it with what actually happened and a pointer that resolves. The audit leaves every existing row in place, an invented one included.
   - A row outside this run's stretches → not audited. If this run's own work shows one is wrong, supersede it like any wrong call.

## Review the trail

1. Before handing back, spawn a subagent with `Switch: trail reviewer`. Self-review is not a substitute. It reads the trail and the run's transcript and flags what the user should pay attention to, without redoing the work:
   - decisions logged with weak or absent evidence
   - verification skipped, or claimed without proof in the transcript
   - choices that look risky in hindsight (premature, scope-creeping, papering over a symptom)
   - gaps the user would otherwise miss on a casual skim
2. End every reply for a run that produced a trail with an "Attention" section. Its first line is the reviewer's model on its own (`reviewed by <model>`), then each flag, pointing to specific rows or moments. "No flags" is a valid list of flags. The model line is always there.

## Reading the trail

Read top to bottom, follow the evidence pointers, spot-check. `column -s$'\t' -t <logfile>` renders it in a terminal.
