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

### Intentional UI or design-system visual changes

- Confidence: candidate
- Dismiss when: The PR description, screenshots, design review, or nearby code makes the visual change explicit, and the review bot comment is only restating that a shared visual default changed.
- Do not dismiss when: The comment points to accessibility, focus visibility, keyboard navigation, color contrast, or a component API contract that the PR did not intentionally change.
- Example signal: Comments about focus outlines, button sizes, spacing, or shared component visual defaults where the PR author replies "intentional" or "intended".

### Upstack or stack-local usage the bot cannot see

- Confidence: candidate
- Dismiss when: the review bot flags an export, component, helper, or file as unused, and the active forge's PR list and diffs, upper-stack diffs, or PR context show it is used by a later PR in the stack.
- Do not dismiss when: The current PR is not part of a stack, the symbol is public API, or the supposed upstack use cannot be verified.
- Example signal: "Exported component is never used" with a human reply like "used upstack".

### Temporary duplication during parallel implementation

- Confidence: candidate
- Dismiss when: The PR intentionally duplicates a small amount of code to keep a new path parallel to an old path that is being deleted, replaced, or proven out.
- Do not dismiss when: The duplicated code changes security, billing, data access, API behavior, or a long-lived shared abstraction would clearly reduce risk.
- Example signal: "Significant duplication" or "duplicated validation logic" where the PR author explains the old path will be deleted or the duplicate logic is intentionally local.

### Existing framework or component invariant covers the warning

- Confidence: candidate
- Dismiss when: The concern is already guaranteed by a shared component, framework contract, type invariant, or single source of truth visible in the current diff or nearby code.
- Do not dismiss when: The invariant is assumed but not enforced, depends on timing, or crosses async/state boundaries where values can diverge.
- Example signal: Comments about missing max-height on an inner popover when the shared popover enforces viewport bounds, or nullable values where the local checked value and passed value share the same source.

### Author-declared follow-up or deferred cleanup

- Confidence: candidate
- Dismiss when: The PR's human author explicitly says the issue is a known follow-up, the behavior is not made worse by the current PR, and the comment is not about a high-risk area.
- Do not dismiss when: The agent is acting without the human author's input, the issue is medium/high severity product behavior, or deferring would merge a new regression.
- Example signal: "I'll worry about that later" or "we'll delete this eventually".

### Self-withdrawn or explicit false-positive rule comments

- Confidence: recurring
- Dismiss when: The comment body or a later reply from the review bot explicitly says the finding is withdrawn, compliant, or a false positive, and the agent can verify the relevant rule locally.
- Do not dismiss when: The only evidence is a human saying "false positive" on a high-risk issue without explanation.
- Example signal: A file-naming rule comment whose body says the file is already compliant.

### Widening a deliberately narrow error condition would mask the real error

- Confidence: candidate
- Dismiss when: The finding asks to broaden a narrow error condition (a specific `errno`, error code, or status class) into a catch-all, and that narrowness encodes a real distinction. Retrying on any non-zero exit would hide the true error behind the fallback's.
- Do not dismiss when: The narrow condition misses a case in the SAME category (another "binary unusable" errno such as `EACCES`, another transport-level failure), the unhandled path loses data or leaves partial state, or the retry is idempotent AND the original error is still reported.
- Example signal: "only retries when X fails with ENOENT … never tries the fallback even when a working Y exists", pointing at code whose fallback exists for a missing dependency rather than a failed operation.
