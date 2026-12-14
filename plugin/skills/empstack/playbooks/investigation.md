### Investigation

1. Trace the code with `../../how/SKILL.md`, plus `../../why/SKILL.md` for motivation questions. A person who wants to understand a change or subsystem, not just get an answer → `../../teach/SKILL.md`.
2. Apply `../../unslop/SKILL.md` to the reply.

- A symptom only the running process shows → diagnose it there, not from source: capture a profile, heap snapshot or trace by driving the real thing (`../references/build.md`), and before you believe a cause, prove it on that process without restarting it, by injecting instrumentation or patching the code in place.
- A capture already in hand → read it, don't re-run it. Parse a large one in a subagent whose brief carries `Switch: artifact parser`, and keep only the reduced finding. Map a hot frame to source only through the capture's own symbols; an unmapped frame is not yet a diagnosis. Without a before-and-after pair of captures, the cause is the strongest hypothesis, not a confirmed one.

**Next:** none, or a **Build** playbook when the user asks for the change.
