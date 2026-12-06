---
name: principle-subtract-before-you-add
description: Before adding or rewriting, cut dead code and needless complexity first.
disable-model-invocation: true
---

# Subtract Before You Add

When evolving a system, remove complexity first, then build. Default to subtraction, and make simplification a continual investment. Leave the design slightly simpler and more capable behind the same or smaller API than you found it.

- Cut before you polish. Reach the minimum before investing in quality.
- Build for observed usage. Remove what serves only speculative edge cases, including validators, parsers, and guards beyond what the spec demands.
- Simplify prompts: remove redundant instructions and excessive templates.
- Delete a reference that has no novel content instead of leaving a stub.
