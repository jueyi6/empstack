// tools/port.mjs writes upstream text over whatever is in its output folder, so
// it refuses a folder inside this checkout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("an output folder inside the checkout is refused before anything is written", () => {
  const upstream = mkdtempSync(join(tmpdir(), "empstack port-"));
  const out = join(root, `port-test-${process.pid}`);
  try {
    // An upstream pair the port runs through: no pstack skills, and every skill it takes from matt.
    mkdirSync(join(upstream, "pstack", "skills"), { recursive: true });
    mkdirSync(join(upstream, "pstack", "agents"));
    for (const from of Object.keys(JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).matt.take)) {
      mkdirSync(join(upstream, "matt", "skills", from), { recursive: true });
      writeFileSync(join(upstream, "matt", "skills", from, "SKILL.md"), `---\nname: ${from}\n---\n\nText.\n`);
    }
    const port = (dir) => spawnSync(process.execPath, [join(root, "tools", "port.mjs"), join(upstream, "pstack"), join(upstream, "matt"), dir], { encoding: "utf8" });

    const refused = port(out);
    assert.equal(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /inside the empstack checkout/);
    assert.equal(existsSync(out), false);

    const ok = port(join(upstream, "out"));
    assert.equal(ok.status, 0, ok.stderr);
  } finally {
    rmSync(upstream, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});
