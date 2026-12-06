---
name: principle-guard-the-context-window
description: Before context fills up, send large outputs and long reads to subagents and keep only summaries.
disable-model-invocation: true
---

# Guard the Context Window

Context overflow degrades reasoning, loses detail to compaction, and halts progress.

- **Route bulk to subagents.** Send large outputs, long files, and repeated reads to a subagent that returns a summary. The main thread keeps the summary, not the raw payload.
- **Size phases and cap scope.** When planning phases or fan-out, limit files per phase, set turn budgets, and count what each mechanism costs in context.
