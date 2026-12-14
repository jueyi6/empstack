### Runtime forensics

Diagnose from the live process, not from source.

1. Capture the live signal by driving the real thing (`../references/build.md`): a CPU profile for a spinning process, a heap snapshot for a leak, a CDP trace for a visual glitch.
2. Reduce it to the smoking gun: the hot-path function, the retainer chain from the leaked object to a GC root, the loop firing without input. Parse a large capture in a subagent whose brief carries `Switch: artifact parser`, and keep only the reduced finding in the main thread.
3. Prove the mechanism on the running process before you believe it: inject instrumentation via CDP eval, or hotfix the live code without reloading.
4. Map the finding to source: file, symbol, and the line that allocates or schedules.

**Reply:** the signal captured, the reduced finding, how you proved the mechanism, the source location, capture paths. No fix unless asked.

**Next:** the **Bug fix** or **Perf issue** playbook when the user asks for the fix.
