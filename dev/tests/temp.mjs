// Imported by a test file that makes temp folders and does not delete them all: they go into one folder,
// deleted when the file ends. A killed file's folder goes at the next dev/tools/check.mjs, by its name.
// Only in the test file itself: a process it starts takes its TEMP, and may leave there what the test reads.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (/\.test\.mjs$/.test(process.argv[1] ?? "")) {
  const dir = mkdtempSync(join(tmpdir(), `empstack temp-${process.pid}-`));
  Object.assign(process.env, { TMPDIR: dir, TEMP: dir, TMP: dir });
  process.on("exit", () => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  });
}
