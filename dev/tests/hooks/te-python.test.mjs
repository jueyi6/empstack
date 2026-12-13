// Fixes empstack made in the TokenEconomizer Python it vendors (plugin/te/), each marked there with `empstack:`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsTe, te } from "./python.mjs";

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-te-py-"));
  const home = join(dir, "te");
  mkdirSync(home, { recursive: true });
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const env = { ...process.env, EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: home, CLAUDE_CONFIG_DIR: join(dir, "claude"), TE_DISABLE: "" };
  const run = (...args) => spawnSync("sh", [te, "--cwd", repo, ...args], { env, encoding: "utf8" });
  return { dir, home, repo, env, run };
}

const BOM = "\ufeff";
const mine = { microskills: "on", toolprune_protect: ["mcp__keep__*"], repomap: "on" };

test("te config set and unset keep a config.json that has a BOM, and refuse one that does not parse", needsTe, () => {
  for (const [what, set] of [["set", ["config", "set", "--global", "loopguard=off"]], ["unset", ["config", "unset", "--global", "repomap"]]]) {
    const { home, run } = lab();
    const file = join(home, "config.json");
    writeFileSync(file, BOM + JSON.stringify(mine));
    assert.equal(run(...set).status, 0, what);
    const after = JSON.parse(readFileSync(file, "utf8").replace(BOM, ""));
    assert.equal(after.toolprune_protect?.[0], "mcp__keep__*", `${what} dropped the protect list`);
    assert.equal(after.microskills, "on", `${what} dropped microskills`);
    writeFileSync(file, '{ "toolprune_protect": ["mcp__keep__*"], }');
    const broken = readFileSync(file, "utf8");
    const r = run(...set);
    assert.notEqual(r.status, 0, `${what} wrote over a file that does not parse`);
    assert.match(r.stdout, /config\.json/);
    assert.equal(readFileSync(file, "utf8"), broken, what);
  }
});

test("a config.json with a BOM is read by te config show", needsTe, () => {
  const { home, run } = lab();
  writeFileSync(join(home, "config.json"), BOM + JSON.stringify({ loopguard_aggr: "aggressive" }));
  assert.equal(JSON.parse(run("config", "show").stdout).loopguard.loopguard_aggr, "aggressive");
});
