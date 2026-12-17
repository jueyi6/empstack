---
name: prompt-overlay
description: The person's own find-and-replace rules over Claude's system prompt and tool descriptions: change, cut or add a line for their sessions.
disable-model-invocation: true
---

Asked for: $ARGUMENTS

Rules live in `~/.claude/empstack/prompt-overlay.md` (`EMPSTACK_OVERLAY_FILE` overrides the path). With `system prompt overlay: on` in `~/.claude/empstack/switches.md`, every request of a new session goes out with each rule applied; the original stays untouched.

1. Find the text in your own system prompt or tool descriptions as you see them now, and copy it exactly, whole sentences, enough of it to occur only where meant. A rule replaces every occurrence.
2. Append a rule to the file, creating it if needed:

   ````
   find:
   ```
   <exact text>
   ```
   replace:
   ```
   <new text>
   ```
   ````

   An empty replace block deletes. To add, repeat the found text in the replace with the addition. Use a longer fence (```` or ~~~) when the text holds ```. Lines outside `find:`/`replace:` blocks are notes.
3. If the switch is off, ask whether to turn it on. Tell the person the rule applies from the next session, and that the sidebar's overlay row shows `yours applied/total` there: a rule that never counts did not match, usually because the text differs on that surface (desktop app or terminal).
