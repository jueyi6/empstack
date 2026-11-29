### Bug fix

**You own this task. Plan, review, verify.** Delegate investigation and the fix to subagents as the delegation mode allows, and stay in the lead. Each brief carries `Switch: bug-fix`, per the Subagents section.

Be scientific. Every shipped line traces to runtime evidence. Belt-and-suspenders that "might help" is a hypothesis, not a fix. It does not ship. When evidence refutes a hypothesis, revert what it motivated. The smallest change the evidence justifies ships, nothing more.

1. Reproduce it yourself on the matching interface (UI, CLI, API) by driving the real thing (Non-negotiables), even when a debug or instrumentation protocol says to ask the user to reproduce. Ask the user only with a stated, specific reason the tools that drive it cannot reach the target, and only after driving it as far as it goes. If it won't reproduce directly, synthesize the trigger, tighten conditions, or instrument until it fires.
2. Binary-search the cause. Form the candidate hypotheses, then rule them out until one survives. Seed them with a trace of the affected subsystem and the **why** skill for regression history. Each pass, take the split that cuts the most remaining problem space, get runtime evidence, eliminate. When program state is unclear, add instrumentation or logging and read it as the code runs. Don't guess. Drive a long or stubborn hunt with Claude Code's `/loop` command. Confirm the surviving *mechanism* with runtime evidence before step 3's `architect` or an `interrogate` fan-out.
3. Plan the fix. If it crosses a function boundary, `architect` first. Delegate implementation as the delegation mode allows, to a subagent with a specific scope.
4. Verify on the same interface. The original repro now passes. "Inconclusive" or a run on the wrong interface is not a pass. Flag it. Unit tests show branch behavior, not bug absence. A race, retry, or state-machine bug that tests rarely reach → offer **create-formal-verification-skill**. A formal check that covers the code and still passed → run **maintain-formal-verification-skill**, which says whether the check drifted.
5. Stage the commits so the failing repro lands before the fix in git history. See the **tdd** skill for the failing-test-first cadence when the bug has a cheap local test path. Skip it when the test would be expensive, integration-heavy, or unclear.
   This is the canonical **sequence-verifiable-units** principle skill, the failing test first and the fix on top.
6. Run **Opening a PR**.

**Reply:** what was broken, root cause, fix, how you verified. Paste the failing and the passing lines of the repro output, verbatim.

**Next:** the **Opening a PR** playbook.
