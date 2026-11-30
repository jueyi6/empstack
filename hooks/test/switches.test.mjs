import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSwitches, switchLine, valueFor } from "../lib/switches.mjs";

const BOARD = [
  "# empstack switches. auto: empstack picks. Pin with \"<model> <effort>\".",
  "mode: balanced            # solo | focused | balanced | swarm",
  "approval: on",
  "nested subagents: off",
  "side fixes: all",
  "pane: off                 # on: the pane opens by itself",
  "",
  "default: auto",
  "bug-fix: sonnet high      # bug-fix playbook",
  "`Feature`: opus",
  "hillclimb: inherit",
  "arena runners: opus high, sonnet high",
  "swarm workers: opus-9 high",
  "watcher: opus extreme",
].join("\n");

const DEFAULTS = { mode: "balanced", approval: "off", nestedSubagents: "autopilot", sideFixes: "goal", pane: "on" };

const brief = (line) => `Read /x/worker.md before anything else.\n\nGoal: fix it.\n${line}\nTask: the rest.`;

test("the delegation settings read from the board, and a missing board gives the defaults", () => {
  const { models, ...settings } = parseSwitches(BOARD);
  assert.deepEqual(settings, { mode: "balanced", approval: "on", nestedSubagents: "off", sideFixes: "all", pane: "off" });
  const { models: none, ...defaults } = parseSwitches("");
  assert.deepEqual(defaults, DEFAULTS);
  assert.equal(none.size, 0);
});

test("a setting with a value it does not know keeps its default", () => {
  const { models, ...settings } = parseSwitches("mode: turbo\napproval: maybe\nnested subagents: all\nside fixes: some\npane: hidden\n");
  assert.deepEqual(settings, DEFAULTS);
});

test("switch values: pinned, model only, inherit, a panel list, and rejected values as auto", () => {
  const { models } = parseSwitches(BOARD);
  assert.deepEqual(models.get("bug-fix"), { model: "sonnet", effort: "high" });
  assert.deepEqual(models.get("feature"), { model: "opus" });
  assert.equal(models.get("hillclimb"), "inherit");
  assert.deepEqual(models.get("arena runners"), [{ model: "opus", effort: "high" }, { model: "sonnet", effort: "high" }]);
  assert.equal(models.get("swarm workers"), "auto");
  assert.equal(models.get("watcher"), "auto");
});

test("a brief's Switch line names its switch, and prose that mentions a switch does not", () => {
  assert.equal(switchLine(brief("Switch: `Autopilot  Owner`.")), "autopilot owner");
  assert.equal(switchLine(brief("Switch: arena runners 2")), "arena runners 2");
  assert.equal(switchLine("Goal: fix it. This Switch: bug-fix is prose."), undefined);
  assert.equal(switchLine(undefined), undefined);
});

test("a Switch line resolves by name and seat, and anything else falls back to default", () => {
  const { models } = parseSwitches(BOARD);
  assert.deepEqual(valueFor(models, brief("Switch: `Bug-fix`.")), { model: "sonnet", effort: "high" });
  assert.deepEqual(valueFor(models, brief("Switch: arena runners 2")), { model: "sonnet", effort: "high" });
  assert.equal(valueFor(models, brief("Switch: arena runners 3")), "auto");
  assert.equal(valueFor(models, brief("Switch: arena runners")), "auto");
  assert.equal(valueFor(models, brief("Switch: deploy")), "auto");
  assert.equal(valueFor(models, undefined), "auto");
  const pinned = parseSwitches("default: opus medium\nperf-issue: auto\n").models;
  assert.deepEqual(valueFor(pinned, "Goal: look around."), { model: "opus", effort: "medium" });
  assert.deepEqual(valueFor(pinned, brief("Switch: deploy")), { model: "opus", effort: "medium" });
  assert.equal(valueFor(pinned, brief("Switch: perf-issue")), "auto", "a switch set to auto is not the default");
  assert.equal(valueFor(parseSwitches("default: opus high, sonnet high\n").models, undefined), "auto");
});
