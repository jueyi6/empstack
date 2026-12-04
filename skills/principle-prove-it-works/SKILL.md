---
name: principle-prove-it-works
description: Before declaring done, check the real artifact, not a proxy.
disable-model-invocation: true
---

# Prove It Works

Verify every output by checking the real thing directly: run the feature, read the actual value, inspect the diff. Proxies (file mtimes, self-reports, cached output, "it compiles") do not count. When a check fails, suspect the observation method before the system.

Script the check when you can. A deterministic script that reruns the comparison beats a one-time look. Keep its output where the human can see it, and commit it only when the trail must be auditable later.

Size a live run of Claude to what it proves. A probe that only shows whether something happens (a hook fires, a setting takes, a session compacts) proves the same on Haiku at low effort, its subagents included, for a fraction of the cost. Pay for a bigger model or effort only when the test is about how a model judges.
