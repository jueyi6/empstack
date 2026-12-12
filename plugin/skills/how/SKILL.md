---
name: how
description: Explain how a subsystem works and where new code belongs. For the reasons behind it, use why.
disable-model-invocation: true
---

# How

Answer "how does X work?" from the codebase.

1. Spawn one `Explore` subagent whose brief carries `Switch: explorer`, the user's question, and the brief below. It explores and explains in one pass, with the explanation in its report's Result.

   > You are writing an architectural explanation for a senior engineer. Explore the codebase and write an explanation that a senior engineer unfamiliar with this area could read and walk away with a solid mental model. They should understand the architecture well enough to start working in it confidently, including where new code of this kind belongs. You have read-only access to the codebase.

   - The scope is ambiguous → tell the user how you read it, give the subagent that reading, and go on. The user can redirect.
2. Present its explanation without its `Status:` line or field labels. Edit lightly for clarity or for context from the conversation, and keep its substance.
