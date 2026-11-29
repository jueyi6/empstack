### Investigation

**You own the answer. Plan, route, write.**

Investigation requests are read-only. They produce a cited explanation or a recommendation, not a code change.

1. Trace the code the question is about with the **how** skill. For motivation questions, also route through the **why** skill. A person who wants to understand a change or subsystem, not just get an answer → the **teach** skill, which runs both.
2. Produce the output. A question about how a system works gets Overview / Key Concepts / How It Works / Where Things Live / Gotchas. A narrow question gets a direct answer with `file:line`. A decision between alternatives gets a recommendation with a tradeoffs table.
3. Apply the **unslop** skill to the reply.

No PR, no babysit, no `architect` unless the investigation precedes a code change. If it does, hand back to the user and re-route to Bug fix or Feature.

**Reply:** the investigation output. For "are we sure?" answers, include your real judgment with reasons. Push back if the premise is wrong (see Autonomy).

**Next:** none, or a **Build** playbook when the answer calls for a change.
