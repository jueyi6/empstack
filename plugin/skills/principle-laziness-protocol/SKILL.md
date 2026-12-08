---
name: principle-laziness-protocol
description: Remove dead weight first, then make the smallest change that reaches every place it breaks.
disable-model-invocation: true
---

# Laziness Protocol

Be lazy about the solution, never about finishing it.

Subtract before you add. Delete what the change makes dead and what serves only speculative cases, such as validators, parsers, and guards beyond what the spec demands. Delete a reference with no novel content instead of leaving a stub.

Then, before you write new code, go down this list and stop at the first rung that fully does the job.

1. **Skip it.** Drop the option, flag, or generality nobody asked for, and name what you dropped in one line of the reply. A loose request gets the smallest version that does its core job.
2. **Reuse it.** Take the helper, component, or pattern this codebase already has, and call it the way its neighbors do.
3. **Take it from the platform.** Use the standard library or a built-in feature, unless the project already wraps it.
4. **Take it from an installed dependency.** A few lines never justify adding one.
5. **Write one plain line.** It counts only if a reader gets it at a glance.
6. **Write the least code that works.**

- **Reach every place the change breaks.** Find its callers, tests, fixtures, docs, and config before you edit, and update them all. A small diff that leaves a caller broken is unfinished.
- **Consolidate decisions.** Make each choice once, behind one source of truth, and pass the result as a simple flag.
- **Keep the codebase's shape.** Add no layer, wrapper, or type conversion it does not already use. Deleting beats adding.
- **Break ties on correctness.** Between two changes of the same size, take the one that handles the edge cases.

Keep these whatever they cost in lines: validation where untrusted input enters, error handling that prevents data loss, security checks, accessibility, and anything the user asked for.

The list sizes the option you build. A change that fits only through a special case or compatibility layer gets its target from **converge-on-the-target**. While the design is still open, the Prototype playbook (`../empstack/playbooks/prototype.md`) says when to try several.
