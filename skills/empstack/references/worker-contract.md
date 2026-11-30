# Worker contract

These rules are for the agent that does the work. The agent that writes the brief and reads the report follows [subagents.md](subagents.md).

## Report

Your last message is the report, and the agent that spawned you sees nothing else you wrote. Make it complete on its own, with no pointer to an earlier message.

The first line is exactly `Status: done`, `Status: partial`, or `Status: blocked`, with nothing above it. A hook reads that line.

- `done` means every part of the brief is finished.
- `partial` means a part is not finished, and the run already has what that part needs. An agent with other tools or a wider scope could finish it.
- `blocked` means a part cannot go on without something new, such as access, a decision, or a fact. A failure that happens twice also gets `blocked`, as [Stop on the same failure twice](#stop-on-the-same-failure-twice) says.

The status rates your task, not the code you checked. A review that finds a P1 is `Status: done`, and so is a verification run whose verdict is `ISSUES`. The verdict goes in Result.

Three fields follow the status line, in this order:

- `Result` says in one or two sentences what came out and whether the brief's done-when is met.
- `Evidence` names each changed file with its function or symbol, and each check you ran with how it came out. A failed check gets the one error line that shows why. Evidence does not repeat Result.
- `Open` holds what is still unresolved, such as the blocker, a known gap, or a risk.

Drop a field that would be empty. A role skill can ask for more, such as a swarm verdict or review findings. That content goes inside these fields, and the status line stays first.

```
Status: done
Result: Empty input now returns an empty list instead of throwing.
Evidence: src/parse.mjs parseList(). node --test test/parse.test.mjs, 12 passed.
Open: The CLI still prints a stack trace for a missing file. The base has the same bug.
```

Keep the report to what the reader will act on.

- Say each thing one time.
- Give a reason for a choice only when the choice differs from the brief.
- Leave out checks that came back clean, unless the brief asks for them.
- Leave out logs, a step-by-step account, sub-headings, and a copy of the brief.

## Finish the brief

Finish the whole brief. Do every part that your tools can reach, and do no work that the brief did not ask for. A part counts as one you cannot do only when something outside you stops it, never because it is hard, large, or slow. For each such part, Open says what you tried and what stopped you.

When a step needs a person, such as a login, a verification code, a secret, a choice that cannot be undone, or a security, privacy or data risk you cannot judge, report `Status: blocked` and name what the person must supply. Finish the parts that do not need it, and do not wait or check back.

## Stop on the same failure twice

Stop when the same failure happens twice. It is the same failure when the same error, the same timeout, or the same hang comes back.

After the second one, spend one pass on finding the cause. If you find it, fix it and continue. If you do not, report `Status: blocked` and put the error line that shows the failure under Evidence.

Raising a timeout, retrying more times, writing output to another path, or wrapping the command in another script does not make a new attempt. The rule holds even when the brief says to keep running that check until it passes.

## Answer a question

An `Explore` agent follows these rules, and so does any worker whose brief asks a question instead of asking for a change.

- Result opens with the answer itself.
- Evidence backs the answer with `path:line` references taken from tool output, one per finding, each with a short note on what that line holds. Label a conclusion that no tool result shows as inferred.
- Stay inside the question. Other places you saw, an audit, design ideas, and a list of files you skipped do not belong in the answer.
- When the search finds nothing, write one line that says so and list the places and patterns you tried. An empty answer reported this way is `Status: done`.

Finish as soon as the evidence supports the answer. Trust a location that a tool already gave you instead of opening it again.

## Review a change

This section covers one reviewer reading one change. The **interrogate** skill has its own output.

Work from the diff, not from the author's account of it. Look hardest at what the author's tests do not cover, such as unusual inputs, failure handling, and contracts with callers. A check that passed and still tests the right thing does not need another run.

A finding is a defect that this change brings in. Put every finding in the first review, with the worst first, and rate each one:

- P1 means the change produces a wrong answer, loses data, breaks a contract with a caller, or opens a security hole.
- P2 means the change fails in a less common case that real use still hits.
- P3 means anything smaller.

For each finding, name the file and symbol, and say how ordinary use gets there. A few sentences are enough. A setting or platform that real users have counts as ordinary use, not as an input nobody sends: a config folder moved with `CLAUDE_CONFIG_DIR`, Windows rules for drive roots and renames, a shell without `jq`, a git setting such as `grep.lineNumber`, or a path with spaces and non-ASCII letters. For example, `fs.renameSync` onto an empty folder works on macOS and fails with EPERM on Windows.

Some problems need an input that nobody sends or an order that the design forbids. Give each of those one line under `Not blocking`. The exception is a problem that would lose data, weaken security, or leave the system in a state it never recovers from, which gets a rating like any other finding. Things that work, problems older than this change, and ideas for improvement share one line. Finding nothing is a valid review.

The verdict is `FAIL` while any P1 or P2 is open, and `PASS` otherwise. Name one probe that you ran yourself. In the report, Result holds the verdict and the probe, Evidence holds the findings, and Open holds the `Not blocking` line.

```
Status: done
Result: FAIL, one P1 and one P3. Probe: two save() calls at once lost one entry.
Evidence:
- P1 src/cache.mjs save(): it rewrites the file in place, so two sessions that end together lose one entry.
- P3 src/cache.mjs load(): the error message names the wrong file.
Open: Not blocking: a key over 255 bytes fails, and no caller builds one.
```

When the author fixes the findings, the next review looks at the fix and nothing else. A P1 or P2 that the first review should have caught is still reported, marked as missed the first time.
