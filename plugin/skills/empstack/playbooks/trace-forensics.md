### Trace forensics

The capture already exists: read it, don't re-run it.

1. Load it with the tool for its format: a DevTools or trace parser for cpuprofile and `.json.gz`, heap tooling for a heapsnapshot, a text editor for a spindump. Parse a large capture in a subagent whose brief carries `Switch: artifact parser`, and keep only the reduced finding in the main thread.
2. Dump it into sqlite, one row per sample, frame or node, and query for the cause: the frames holding the most time and the call tree down to the hot path, the retainer chain from a leaked object to a GC root, or the spindump thread stuck on-CPU or blocked and its wait reason.
3. Map the hot frame to file, symbol and line via the capture's own symbols. An unmapped frame is not yet a diagnosis: resolve the symbols, or say plainly the capture does not carry them.
4. With a paired capture, diff before against after to confirm. Without one, call the finding the strongest hypothesis the capture supports, not a confirmed cause.

**Reply:** the capture and its format, the reduced finding, the source location, the capture paths, and whether a paired capture confirmed it. Hand back the diagnosis, no fix unless asked.

**Next:** the **Bug fix** or **Perf issue** playbook when the user asks for the fix.
