---
name: principle-guard-the-context-window
description: Before context fills up, weigh reading here, a subagent, or compacting by what each costs.
disable-model-invocation: true
---

# Guard the Context Window

Context overflow degrades reasoning, loses detail to compaction, and halts progress. Each way of handling bulk has a cost; pick by it.

- **Read it here.** It stays in context and is re-read every turn until compaction. Cheapest for something small or needed again soon.
- **Route it to a subagent.** The main thread keeps only the summary. Each subagent pays its own start (about 1k tokens of empstack instructions, measured) and its brief, and the summary drops detail you may need later. It pays off for large outputs, long files and repeated reads whose answer is all you need.
- **Compact.** When the next request doesn't build on what is in context, compacting with what to keep (adaptive autocompact) costs less than carrying it.
- **Count before fan-out.** When planning phases or fan-out, count what each mechanism costs in context.
