// tools/vendor-tokeneconomizer.mjs on a bundle built from a CRLF checkout. It
// runs from a copy, since it replaces te/ beside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

test("a patch applies to a bundle with CRLF line endings", () => {
  const tmp = mkdtempSync(join(tmpdir(), "empstack vendor-"));
  try {
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, "tools"), { recursive: true });
    copyFileSync(join(here, "vendor-tokeneconomizer.mjs"), join(repo, "tools", "vendor-tokeneconomizer.mjs"));
    const file = "te/lib/tokeneconomizer/plugin/a.py";
    writeFileSync(join(repo, "UPSTREAM.json"), JSON.stringify({ tokeneconomizer: { patch: [{ file, from: "x = 1\ny = 2\n", to: "x = 1\ny = 3\n" }] } }));
    const bundle = join(tmp, "bundle", "tokeneconomizer");
    mkdirSync(join(bundle, "scripts"), { recursive: true });
    mkdirSync(join(bundle, "lib", "tokeneconomizer", "plugin"), { recursive: true });
    writeFileSync(join(bundle, "scripts", "te_bootstrap.py"), "pass\r\n");
    writeFileSync(join(bundle, "lib", "tokeneconomizer", "plugin", "a.py"), "# a\r\nx = 1\r\ny = 2\r\n");

    const run = spawnSync(process.execPath, [join(repo, "tools", "vendor-tokeneconomizer.mjs"), bundle], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(repo, file), "utf8"), "# a\nx = 1\ny = 3\n");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
