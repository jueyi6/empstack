import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { decl, factsOf } from "./lean-facts.ts";

const statechart = path.join(import.meta.dirname, "..", "statechart.ts");

test("a proof replayed from saved facts says in its report that Lean did not run", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(dir, "facts.json");
    fs.writeFileSync(saved, JSON.stringify(factsOf([decl("Target", [])])));
    const run = spawnSync(
      process.execPath,
      [...process.execArgv, statechart, "M.lean", "Target", "--out", "chart"],
      { cwd: dir, encoding: "utf8", env: { ...process.env, STATECHART_LEAN_REPLAY: saved } },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^Clean\./m);
    assert.ok(run.stdout.includes(`Replayed from \`${saved}\`; Lean did not run.`), run.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a theorem named in another script gets a default folder that keeps its name", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(dir, "facts.json");
    fs.writeFileSync(saved, JSON.stringify(factsOf([decl("정리", [])])));
    const run = spawnSync(process.execPath, [...process.execArgv, statechart, "M.lean", "정리"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, STATECHART_LEAN_REPLAY: saved },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["facts.json", "정리-proof"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("theorems whose names differ only in primes get default folders of their own", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(dir, "facts.json");
    for (const theorem of ["foo'", "foo''"]) {
      fs.writeFileSync(saved, JSON.stringify(factsOf([decl(theorem, [])])));
      const run = spawnSync(process.execPath, [...process.execArgv, statechart, "M.lean", theorem], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, STATECHART_LEAN_REPLAY: saved },
      });
      assert.equal(run.status, 0, run.stderr);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ["facts.json", "foo''-proof", "foo'-proof"].sort());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a spec spelled .TLA looks for its config beside it, not at the spec itself", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    fs.writeFileSync(path.join(dir, "X.TLA"), "---- MODULE X ----\n====\n");
    const run = spawnSync(process.execPath, [...process.execArgv, statechart, "X.TLA"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(run.stderr.split("\n")[0], "Cannot find the TLC config X.cfg. Pass --config FILE.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing spec stops the TLA+ run before it looks for TLC", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    fs.writeFileSync(path.join(dir, "X.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const run = spawnSync(process.execPath, [statechart, "X.tla"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(run.stderr.trim(), "Cannot find the TLA+ spec X.tla.");
    assert.deepEqual(fs.readdirSync(dir), ["X.cfg"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a Lean file spelled .LEAN is a Lean file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(dir, "facts.json");
    fs.writeFileSync(saved, JSON.stringify(factsOf([decl("Target", [])])));
    const run = spawnSync(process.execPath, [...process.execArgv, statechart, "M.LEAN", "Target", "--out", "chart"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, STATECHART_LEAN_REPLAY: saved },
    });
    // The saved facts name M.lean: what matters is that the run took the Lean path, not the TLA+ one.
    assert.doesNotMatch(run.stderr, /Give one SPEC\.tla/);
    assert.match(run.stderr, /^STATECHART_LEAN_REPLAY facts \(M\.lean Target\) do not match requested M\.LEAN Target\./m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("a missing --view file stops a TLA+ run with a plain message", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    fs.writeFileSync(path.join(dir, "X.tla"), "---- MODULE X ----\n====\n");
    fs.writeFileSync(path.join(dir, "X.cfg"), "INIT Init\nNEXT Next\n");
    const run = spawnSync(process.execPath, [statechart, "X.tla", "--view", "nope.mjs"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.equal(run.stderr.trim(), "Cannot find the view file nope.mjs.");
    assert.deepEqual(fs.readdirSync(dir).sort(), ["X.cfg", "X.tla"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("--out naming the current folder or nothing is refused before the check runs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(root, "facts.json");
    fs.writeFileSync(saved, JSON.stringify(factsOf([decl("Target", [])])));
    const work = path.join(root, "work");
    fs.mkdirSync(path.join(work, "inner"), { recursive: true });
    fs.rmdirSync(path.join(work, "inner"));
    const cases: [out: string, cwd: string, message: RegExp][] = [
      [".", work, /--out \. is the current folder/],
      ["", work, /--out needs a folder name/],
      [work, work, /is the current folder/],
      [root, work, /holds the current folder/],
    ];
    for (const [out, cwd, message] of cases) {
      const run = spawnSync(process.execPath, [...process.execArgv, statechart, "M.lean", "Target", "--out", out], {
        cwd,
        encoding: "utf8",
        env: { ...process.env, STATECHART_LEAN_REPLAY: saved },
      });
      assert.equal(run.status, 2, `--out "${out}": ${run.stderr}`);
      assert.match(run.stderr.split("\n")[0], message, `--out "${out}"`);
      assert.ok(fs.existsSync(work), `--out "${out}" left the folder`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Windows refuses to delete a folder a process runs in, and the janitor runs in the caller's. The preload makes its kill slow, as a busy machine does.
test("the command ends only after its janitor has", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-cli-"));
  try {
    const saved = path.join(dir, "facts.json");
    fs.writeFileSync(saved, JSON.stringify(factsOf([decl("Target", [])])));
    const preload = path.join(dir, "slow-kill.mjs");
    fs.writeFileSync(
      preload,
      `import { ChildProcess } from "node:child_process";
const kill = ChildProcess.prototype.kill;
ChildProcess.prototype.kill = function (signal) {
  setTimeout(() => kill.call(this, signal), 200);
  process.on("exit", () => this.exitCode === null && this.signalCode === null && console.error("a killed child still runs"));
  return true;
};
`,
    );
    const run = spawnSync(
      process.execPath,
      [...process.execArgv, "--import", pathToFileURL(preload).href, statechart, "M.lean", "Target", "--out", "chart"],
      { cwd: dir, encoding: "utf8", env: { ...process.env, STATECHART_LEAN_REPLAY: saved } },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stderr, /a killed child still runs/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
