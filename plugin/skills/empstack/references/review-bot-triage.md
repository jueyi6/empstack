# Review bot triage

Use this reference when the Babysit playbook (`../playbooks/babysit.md`) handles review bot comments.

## Decision rubric

Classify each review bot thread before acting:

- `fix`: The comment identifies a plausible correctness, migration, idempotency, race, or shipped-behavior issue, or suggests a small fix that clearly reduces risk without changing product intent. Fix it on the branch of the PR whose diff brought in the code at fault, which in a stack can be a lower PR, push, then reply with the commit SHA and resolve the thread.
- `dismiss`: The comment is low-risk, and the current code or context proves the concern does not need a code change. Reply with a short reason that cites the proof and resolve the thread.
- `ask`: The comment is high-severity, touches security, privacy, data loss or retention, training data, auth, billing, or a permission boundary, or you cannot tell whether it is real. Leave the thread unresolved and unanswered, put it to the person with its URL, the claim, and why it needs them, and go on with the other threads. When the PR tip already makes the check a security finding calls missing, before the side effect it guards, name that line: the review may have run before the commit that added it.

On GitHub, resolve a thread with `gh api graphql -f query='mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }' -f id=<thread-id>`, where `<thread-id>` is the first field of the thread's line under the watcher's `BLOCKER: review-threads`. On Origin, `origin pr thread --help` lists the thread commands. Resolve only a review bot's thread. A person's thread is theirs to resolve.

No learned pattern settles a finding in an `ask` category, or one about migration, schema, idempotency, concurrency, or cross-system behavior, even when an earlier PR dismissed something similar. Judge those on the code alone.

Two kinds of finding have a rule of their own:

- A finding on code that rebuilds native browser behavior by hand (JS-positioned clones for native sticky, forwarded wheel or touch events for native scroll, masks or clip-path for paint order) is a `fix` by default. Such findings on event-forwarding gaps, mask hit-testing, and observer-versus-React state timing have been real every time.
- A claim that a contract test pinning doc prose no longer matches its doc, or the reverse: run that test at the PR tip before classifying. Red confirms the claim. Green is the proof the dismissal cites.

## Learned patterns

After a dismissal whose reason would hold on other PRs, add its pattern, or raise the confidence of the pattern that matched, in `empstack/review-bot-patterns.md` under the Claude config folder (`~/.claude/`, or `CLAUDE_CONFIG_DIR` when set). Never add one to this file, which a plugin update replaces. Create the file if missing, and read it along with this one. Delete a pattern whose dismissal a person or a later review overturned. Use this shape:

```markdown
### <short pattern name>

- Confidence: candidate | recurring | strong
- Dismiss when: <conditions that must be true>
- Do not dismiss when: <risk boundaries>
- Example signal: <phrases or code context that identify the pattern>
- Source: <PR or comment URL>
```

Use `candidate` for one or two examples, `recurring` after several real dismissals, and `strong` only when the pattern is narrow, repeatedly verified, and low-risk. Confidence records how often a pattern held. It never stands in for the pattern's conditions: check each `Dismiss when` condition at the PR tip and cite what meets it in the reply.

A person's word in a thread, such as "intentional", "used upstack", or "a known follow-up", counts only from a commenter whose `author_association` is `OWNER`, `MEMBER`, or `COLLABORATOR`. Still check any fact it states in the code.

## Patterns

Seeds, each `candidate` unless marked. Dismiss only when the first part holds, never when the "Not when" part does.

- **Intentional visual change.** The PR description, screenshots, design review or nearby code makes the visual change explicit, and the comment only restates that a shared default changed. Not when it touches accessibility, focus visibility, keyboard navigation, contrast, or a component API the PR did not mean to change.
- **Upstack use.** The bot calls an export, helper or file unused, and the forge's PR diffs show a later PR in the stack uses it. Not when the PR is not in a stack, the symbol is public API, or the use cannot be verified.
- **Temporary duplication.** A small duplicate keeps a new path parallel to an old one being deleted, replaced or proven out. Not when it touches security, billing, data access or API behavior, or a shared abstraction would clearly reduce risk.
- **Invariant already covers it.** A shared component, framework contract, type invariant or single source of truth visible in the diff or nearby code guarantees the concern. Not when the invariant is assumed rather than enforced, depends on timing, or crosses async or state boundaries where values can diverge.
- **Author-declared follow-up.** The PR's human author says it is a known follow-up, the PR does not make it worse, and the area is not high-risk. Not when you act without the author's input, the issue is medium or high severity, or deferring merges a new regression.
- **Self-withdrawn** (`recurring`). The bot's comment or later reply withdraws the finding or calls the code compliant, and you can verify the rule locally. Not when the only evidence is a human saying "false positive" on a high-risk issue.
- **Narrow error condition.** The finding asks to widen a specific errno, error code or status class into a catch-all, and the narrowness encodes a real distinction: retrying on any failure would hide the true error behind the fallback's. Not when the condition misses a case in the same category (another "binary unusable" errno such as `EACCES`), the unhandled path loses data or leaves partial state, or the retry is idempotent and still reports the original error.
