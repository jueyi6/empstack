import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MODELS } from "./models.ts";

const statechart = path.join(import.meta.dirname, "..", "statechart.ts");
// Windows starts no script as a program, so nothing there can stand in for java.
const skip = process.platform === "win32" && !process.env.TLA2TOOLS;

type Run = { status: number | null; stdout: string; stderr: string; file: (name: string) => string | undefined; dir: string };

const checkModel = (
  name: string,
  { config, view, env = {}, node = [] }: { config: string; view?: string; env?: NodeJS.ProcessEnv; node?: string[] },
  look: (run: Run) => void,
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-tlc-"));
  try {
    fs.writeFileSync(path.join(dir, `${name}.tla`), MODELS[name].tla ?? "");
    fs.writeFileSync(path.join(dir, `${name}.cfg`), `INIT Init\nNEXT Next\n${config}`);
    if (view) fs.writeFileSync(path.join(dir, "view.mjs"), view);
    const java = path.join(dir, "java");
    const fake = path.join(import.meta.dirname, "fake-tlc.ts");
    fs.writeFileSync(java, `#!/bin/sh\nexec "${process.execPath}" --disable-warning=ExperimentalWarning "${fake}" "$@"\n`, { mode: 0o755 });
    const jar = path.join(dir, "tla2tools.jar");
    fs.writeFileSync(jar, "");
    const tools = process.env.TLA2TOOLS ? {} : { TLA2TOOLS: jar, JAVA: java, FAKE_TLC_MODEL: name };
    const run = spawnSync(
      process.execPath,
      [...process.execArgv, ...node, statechart, `${name}.tla`, "--out", "out", ...(view ? ["--view", "view.mjs"] : [])],
      { cwd: dir, encoding: "utf8", env: { ...process.env, ...tools, ...env } },
    );
    const file = (f: string) => {
      const at = path.join(dir, "out", f);
      return fs.existsSync(at) ? fs.readFileSync(at, "utf8") : undefined;
    };
    look({ status: run.status, stdout: run.stdout, stderr: run.stderr, file, dir });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test("a rule named in a second INVARIANT line is checked, and its bug shows in the report, the chart and the exit code", { skip }, () => {
  const view = `export const state = (v) => v.phase + " " + v.net;\n`;
  checkModel("Player", { config: "INVARIANT KnownPhase\nINVARIANT Quiet\n", view }, ({ status, stderr, file }) => {
    assert.equal(status, 1, stderr);
    const report = file("report.md") ?? "";
    assert.match(report, /^TLC reached 6 states and 11 steps\. The chart draws 6 states and 11 arrows\.$/m);
    assert.match(report, /## Quiet breaks\nThe shortest path has 3 steps:\n0\. idle off\n(1\. Load: loaded off\n2\. Connect: loaded on|1\. Connect: idle on\n2\. Load: loaded on)\n3\. Play: playing on\n/);
    assert.match(report, /## Rules that hold\nKnownPhase, NoDeadlock/);
    const chart = file("chart.mmd") ?? "";
    const id = (name: string) => new RegExp(`^  (s\\d+): ${name}$`, "m").exec(chart)?.[1];
    assert.match(chart, new RegExp(`^  ${id("loaded on")} --> ${id("playing on")}: Play$`, "m"));
    // TLC names one state that breaks the rule. The chart marks each.
    const marked = [...chart.matchAll(/^  class (s\d+) breaks$/gm)].map((m) => m[1]);
    assert.deepEqual(marked.sort(), [id("playing off"), id("playing on")].sort());
  });
});

test("a state nothing leads out of is a deadlock, unless the config turns that off", { skip }, () => {
  checkModel("Order", { config: "" }, ({ status, stderr, file }) => {
    assert.equal(status, 1, stderr);
    assert.match(file("report.md") ?? "", /## NoDeadlock breaks\nThe shortest path has 2 steps:\n0\. "cart"\n1\. Pay: "paid"\n2\. Refund: "refunded"$/m);
    assert.match(file("chart.mmd") ?? "", /^  class s2 breaks$/m);
  });
  checkModel("Order", { config: "CHECK_DEADLOCK FALSE\n" }, ({ status, stderr, file }) => {
    assert.equal(status, 0, stderr);
    assert.doesNotMatch(file("chart.mmd") ?? "", /breaks/);
  });
});

test("a jar or a java that is not there is named, and the spec is not blamed", { skip }, () => {
  checkModel("Order", { config: "", env: { TLA2TOOLS: "tools/tla2tools.jar" } }, ({ status, stderr, dir }) => {
    assert.equal(status, 2);
    assert.equal(stderr.trim(), `TLA2TOOLS names no file: ${path.join(fs.realpathSync(dir), "tools", "tla2tools.jar")}`);
  });
  checkModel("Order", { config: "", env: { JAVA: "./no-java" } }, ({ status, stderr }) => {
    assert.equal(status, 2);
    assert.match(stderr, /^Cannot start Java: spawn .+no-java ENOENT\nSet JAVA to a java binary \(Java 11 or later\)\.$/m);
    assert.doesNotMatch(stderr, /Order\.tla/);
  });
});

// TLC 1.7.4 reads no Korean in a spec, so the real one has nothing to show here. TLC 1.8 does.
test("Korean values stay readable, and states apart, on a Java that writes in the system's code page", { skip: skip || !!process.env.TLA2TOOLS }, () => {
  checkModel("Korean", { config: "CHECK_DEADLOCK FALSE\n", env: { FAKE_JAVA_17: "1" } }, ({ status, stderr, file }) => {
    assert.equal(status, 0, stderr);
    assert.deepEqual((file("chart.mmd") ?? "").match(/s\d+: .*$/gm), ['s0: "대기"', 's1: "결제"', 's2: "실패"', "s1: Pay", "s2: Fail"]);
  });
});

test("a view that fails on a state costs the chart, not the finished check", { skip }, () => {
  const view = `export const state = (v) => ({ idle: "Idle", loaded: "Ready" })[v.phase];\n`;
  checkModel("Player", { config: "INVARIANT KnownPhase Quiet\n", view }, ({ status, stdout, stderr, file, dir }) => {
    assert.equal(status, 2);
    assert.match(stderr, /^The view's state\(\) returned undefined for the state .*phase = "playing"/m);
    assert.deepEqual(fs.readdirSync(path.join(dir, "out")).sort(), ["report.md", "tlc.out"]);
    const report = file("report.md") ?? "";
    assert.ok(stdout.startsWith(report), stdout);
    assert.match(report, /^TLC reached 6 states and 11 steps\. The view failed, so the command drew no chart and names each state by its variables: The view's state\(\) returned undefined/m);
    assert.match(report, /## Quiet breaks\nThe shortest path has 3 steps:\n0\. net="off" phase="idle"\n[^]*\n3\. Play: net="on" phase="playing"\n/);
    assert.match(report, /## Rules that hold\nKnownPhase, NoDeadlock/);
    assert.match(file("tlc.out") ?? "", /Invariant Quiet is violated/);
  });
});

test("a model value spelled undefined is drawn without a view, and named when the view fails", { skip }, () => {
  checkModel("Unset", { config: "CHECK_DEADLOCK FALSE\n" }, ({ status, stderr, file }) => {
    assert.equal(status, 0, stderr);
    assert.match(file("chart.mmd") ?? "", /^  s0: "undefined"$/m);
  });
  checkModel("Unset", { config: "", view: "export const state = () => null;\n" }, ({ status, stderr, file }) => {
    assert.equal(status, 2);
    assert.match(stderr, /^The view's state\(\) returned null/);
    assert.match(file("report.md") ?? "", /## NoDeadlock breaks\nThe shortest path has 1 step:\n0\. "undefined"\n1\. Set: "ready"$/m);
  });
});

test("a long check says each minute how far it is", { skip: skip || !!process.env.TLA2TOOLS }, () => {
  // Makes a minute last 200 ms.
  const quick = "data:text/javascript,const every = setInterval; globalThis.setInterval = (f, ms) => every(f, ms / 300);";
  const config = "CHECK_DEADLOCK FALSE\n";
  checkModel("Order", { config, node: ["--import", quick], env: { FAKE_TLC_PAUSE: "1000" } }, ({ status, stdout, stderr }) => {
    assert.equal(status, 0, stderr);
    assert.match(stderr, /^TLC has run for \d+ min: 1,234 states generated \(1,234 s\/min\), 567 distinct states found \(567 ds\/min\), 89 states left on queue\.$/m);
    assert.doesNotMatch(stdout, /TLC has run/);
  });
  checkModel("Order", { config }, ({ stderr }) => assert.equal(stderr, ""));
});
