import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { switchLine } from "../../../plugin/hooks/lib/switch-line.mjs";
import { agentSize, currentName, guestOf, currentValue, isAgentTypeName, isSeat, MODEL_IDS, parseSwitches, SETTING_NAMES, SETTING_OPTIONS, settingLines, sizeName, valueFor } from "../../../plugin/hooks/lib/switchboard.mjs";

const BOARD = [
  "# empstack switches. auto: empstack picks. Pin with \"<model> <effort>\".",
  "mode: balanced            # solo | focused | balanced | swarm",
  "subagent approval: on",
  "nested subagents: off",
  "autonomous scope: nearby",
  "sidebar: off              # on: the sidebar opens by itself",
  "adaptive autocompact: on",
  "prose check: off",
  "serial reads: off",
  "file collisions: off",
  "bug review: off",
  "skill pruning: off",
  "tool output fold: off",
  "claude fallback: off",
  "system prompt overlay: on",
  "",
  "default: auto",
  "bug-fix: sonnet high      # bug-fix playbook",
  "`Feature`: opus",
  "hillclimb: inherit",
  "arena runners: opus high, sonnet high",
  "swarm workers: opus-9 high",
  "watcher: opus extreme",
  "verifier: haiku 150k",
  "auditor: sonnet high 200k",
  "explorer: auto 150k",
  "contrarian: inherit 1M",
  "interrogate reviewers: opus high 150k, sonnet",
  "pr-review: opus 90k",
  "investigator: auto high",
  "trail reviewer: opus 150k high",
].join("\n");

const AUTO = { model: "auto" };

const DEFAULTS = { mode: "balanced", approval: "off", nestedSubagents: "autopilot", nestedSessionStarts: "forbid", sessionStartsAnyTurn: "off", autonomousScope: "goal", sidebar: "start", sidebarLanguage: "auto", adaptiveAutocompact: "on", adaptiveIdle: "off", proseCheck: "on", serialReads: "on", fileCollisions: "on", bugReview: "on", skillPruning: "on", skillCheck: "on", skillCheckModel: "opus", skillCheckEffort: "medium", secretMasking: "on", toolOutputFold: "on", claudeFallback: "on", promptOverlay: "on", memory: "off", cliUpdate: "on" };

const brief = (line) => `Read /x/worker.md before anything else.\n\nGoal: fix it.\n${line}\nTask: the rest.`;

test("the delegation settings read from the board, and a missing board gives the defaults", () => {
  const { models, autocompact, agentAutocompact, guestModel, imageModel, mcpIdle, mcpIdleKeep, skillPruningSessions, memoryCheckDays, unreadable, ...settings } = parseSwitches(BOARD);
  assert.deepEqual(settings, { mode: "balanced", approval: "on", nestedSubagents: "off", nestedSessionStarts: "forbid", sessionStartsAnyTurn: "off", autonomousScope: "nearby", sidebar: "off", sidebarLanguage: "auto", adaptiveAutocompact: "on", adaptiveIdle: "off", proseCheck: "off", serialReads: "off", fileCollisions: "off", bugReview: "off", skillPruning: "off", skillCheck: "on", skillCheckModel: "opus", skillCheckEffort: "medium", secretMasking: "on", toolOutputFold: "off", claudeFallback: "off", promptOverlay: "on", memory: "off", cliUpdate: "on" });
  const { models: none, autocompact: noAutocompact, agentAutocompact: noSub, guestModel: noGuest, imageModel: noImage, mcpIdle: noIdle, mcpIdleKeep: noKeep, skillPruningSessions: noFold, memoryCheckDays: noDays, unreadable: none2, ...defaults } = parseSwitches("");
  assert.deepEqual([noImage, noIdle, noKeep, none2.size], [undefined, undefined, [], 0]);
  assert.deepEqual([noAutocompact, noSub, noGuest], [{}, new Map(), {}]);
  assert.deepEqual(defaults, DEFAULTS);
  assert.equal(none.size, 0);
});

test("skill security check holds on or off, the model and the effort in one line, each optional", () => {
  const read = (value) => {
    const { skillCheck, skillCheckModel, skillCheckEffort, unreadable } = parseSwitches(`skill security check: ${value}`);
    return [skillCheck, skillCheckModel, skillCheckEffort, unreadable.size];
  };
  assert.deepEqual(read("on opus medium"), ["on", "opus", "medium", 0]);
  assert.deepEqual(read("off Sonnet high"), ["off", "sonnet", "high", 0]);
  assert.deepEqual(read("off"), ["off", "opus", "medium", 0]);
  assert.deepEqual(read("haiku"), ["on", "haiku", "medium", 0]);
  for (const bad of ["on gpt", "on opus max", "on high opus", "maybe"]) assert.deepEqual(read(bad), ["on", "opus", "medium", 1], bad);
});

test("a setting with a value it does not know keeps its default", () => {
  const { models, autocompact, agentAutocompact, guestModel, imageModel, mcpIdle, mcpIdleKeep, skillPruningSessions, memoryCheckDays, unreadable, ...settings } = parseSwitches("mode: turbo\napproval: maybe\nnested subagents: all\nside fixes: some\nsidebar: hidden\nadaptive autocompact: auto\nprose check: maybe\nserial reads: some\nfile collisions: never\nbug review: sometimes\nskill pruning: maybe\nsystem prompt overlay: maybe\n");
  assert.deepEqual(settings, DEFAULTS);
  assert.deepEqual(unreadable, new Map([["mode", "turbo"], ["subagent approval", "maybe"], ["nested subagents", "all"], ["autonomous scope", "some"], ["sidebar", "hidden"], ["adaptive autocompact", "auto"], ["prose check", "maybe"], ["serial reads", "some"], ["file collisions", "never"], ["bug review", "sometimes"], ["skill pruning", "maybe"], ["system prompt overlay", "maybe"]]));
});

test("switch values: pinned, model only, inherit, a panel list, and rejected values as auto", () => {
  const { models } = parseSwitches(BOARD);
  assert.deepEqual(models.get("bug-fix"), { model: "sonnet", effort: "high" });
  assert.deepEqual(models.get("feature"), { model: "opus" });
  assert.deepEqual(models.get("hillclimb"), { model: "inherit" });
  assert.deepEqual(models.get("default"), AUTO);
  assert.deepEqual(models.get("arena runners"), [{ model: "opus", effort: "high" }, { model: "sonnet", effort: "high" }]);
  assert.deepEqual(models.get("swarm workers"), AUTO);
  assert.deepEqual(models.get("watcher"), AUTO);
});

test("a seat's last token may set its autocompact size, and a size under 100k or out of place reads the whole seat as auto", () => {
  const { models } = parseSwitches(BOARD);
  assert.deepEqual(models.get("verifier"), { model: "haiku", autocompact: 150_000 });
  assert.deepEqual(models.get("auditor"), { model: "sonnet", effort: "high", autocompact: 200_000 });
  assert.deepEqual(models.get("explorer"), { model: "auto", autocompact: 150_000 });
  assert.deepEqual(models.get("contrarian"), { model: "inherit", autocompact: 1_000_000 });
  assert.deepEqual(models.get("interrogate reviewers"), [{ model: "opus", effort: "high", autocompact: 150_000 }, { model: "sonnet" }]);
  assert.deepEqual(models.get("pr-review"), AUTO);
  assert.deepEqual(models.get("investigator"), AUTO, "an effort needs a model");
  assert.deepEqual(models.get("trail reviewer"), AUTO);
  assert.deepEqual(parseSwitches("x: 150k\ny: opus default\n").models, new Map([["x", AUTO], ["y", AUTO]]));
  assert.deepEqual(valueFor(models, brief("Switch: interrogate reviewers 1")), { model: "opus", effort: "high", autocompact: 150_000 });
});

test("a size reads back as a switch writes it", () => {
  assert.deepEqual([150_000, 1_000_000, 1_500_000, 150_500].map(sizeName), ["150k", "1M", "1500k", "150500"]);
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
  assert.deepEqual(valueFor(models, brief("Switch: arena runners 3")), AUTO);
  assert.deepEqual(valueFor(models, brief("Switch: arena runners")), AUTO);
  assert.deepEqual(valueFor(models, brief("Switch: deploy")), AUTO);
  assert.deepEqual(valueFor(models, undefined), AUTO);
  const pinned = parseSwitches("default: opus medium\nperf-issue: auto\n").models;
  assert.deepEqual(valueFor(pinned, "Goal: look around."), { model: "opus", effort: "medium" });
  assert.deepEqual(valueFor(pinned, brief("Switch: deploy")), { model: "opus", effort: "medium" });
  assert.deepEqual(valueFor(pinned, brief("Switch: perf-issue")), AUTO, "a switch set to auto is not the default");
  assert.deepEqual(valueFor(parseSwitches("default: opus high, sonnet high\n").models, undefined), AUTO);
});

test("an agent type's autocompact line reads a size, auto or no line as none, and a bad value as no line, marked unreadable", () => {
  const board = parseSwitches(
    [
      "haiku autocompact: 200k",
      "worker autocompact: 150K   # empstack's subagents",
      "AAA-agent autocompact: 120k",
      "reviewer autocompact: auto",
      "explorer autocompact: 90k",
      "haiku subagent autocompact: 150k",
    ].join("\n"),
  );
  assert.deepEqual(board.agentAutocompact, new Map([["worker", 150_000], ["aaa-agent", 120_000]]));
  assert.deepEqual(board.autocompact, { haiku: 200_000 }, "it never sets a model's own size");
  assert.equal(board.unreadable.get("explorer autocompact"), "90k");
  assert.deepEqual([...board.models.keys()], [], "none is a switch; the dropped per-model line reads as nothing");
  assert.deepEqual(parseSwitches("aaa-agent autocompact: 150k\nAAA-agent autocompact: auto\n").agentAutocompact, new Map(), "a later auto puts it back");
});

test("the worker's old line, poteto-agent autocompact, still sizes it until a worker line says otherwise", () => {
  assert.deepEqual(parseSwitches("poteto-agent autocompact: 150k\n").agentAutocompact, new Map([["worker", 150_000]]));
  assert.deepEqual(parseSwitches("worker autocompact: 200k\npoteto-agent autocompact: 150k\n").agentAutocompact, new Map([["worker", 200_000]]));
  assert.deepEqual(parseSwitches("poteto-agent autocompact: 150k\nworker autocompact: auto\n").agentAutocompact, new Map());
  assert.equal(parseSwitches("poteto-agent autocompact: 90k\n").unreadable.get("worker autocompact"), "90k");
});

test("a subagent's size: worker's seat's, else its type's line, whatever its case; else none", () => {
  const board = parseSwitches("worker autocompact: 150k\nAAA-agent autocompact: 120k\nverifier: haiku 300k\nfeature: haiku high\n");
  assert.equal(agentSize(board, "worker", brief("Switch: verifier")), 300_000, "a seat's size wins");
  assert.equal(agentSize(board, "worker", brief("Switch: feature")), 150_000);
  assert.equal(agentSize(board, "worker", brief("Goal: none.")), 150_000);
  assert.equal(agentSize(board, "AAA-agent", brief("Switch: verifier")), 120_000, "a seat sizes worker only");
  assert.equal(agentSize(board, "reviewer", brief("Switch: feature")), undefined);
  assert.equal(agentSize(parseSwitches("verifier: haiku 300k\n"), "worker", brief("Switch: feature")), undefined);
});

test("a model's autocompact line reads a size or auto, never joins the model switches, and a bad value reads as no size", () => {
  const board = parseSwitches(
    [
      "mode: solo",
      "haiku autocompact: 200k   # where a Haiku session compacts",
      "Sonnet Autocompact: AUTO",
      "opus autocompact: 1M",
      "fable autocompact: 90k",
      "reviewer autocompact: 200k",
      "verifier: haiku 150k",
    ].join("\n"),
  );
  assert.deepEqual(board.autocompact, { haiku: 200_000, sonnet: "auto", opus: 1_000_000 });
  assert.deepEqual([...board.models.keys()], ["verifier"], "no autocompact line joins the model switches");
  assert.deepEqual(board.agentAutocompact, new Map([["reviewer", 200_000]]), "a name other than a model's is an agent type's");
  assert.deepEqual(parseSwitches("haiku autocompact: 200k\nhaiku autocompact: huge\n").autocompact, {}, "a later line decides even when it does not read, as for every switch");
  assert.deepEqual(parseSwitches("haiku autocompact: 200k\nhaiku autocompact: Default\n").autocompact, { haiku: "auto" }, "default, the sidebar's word, is auto");
  assert.deepEqual(parseSwitches("reviewer autocompact: 200k\nreviewer autocompact: default\n").agentAutocompact, new Map(), "default on an agent type is no size, as auto is");
  assert.deepEqual(valueFor(board.models, brief("Switch: haiku autocompact")), AUTO, "a brief cannot name an autocompact line as its switch");
  assert.deepEqual(MODEL_IDS, { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-6", opus: "claude-opus-5-6", fable: "claude-fable-5-2" });
});

test("a model's autocompact line that does not read is no size, marked unreadable, over a legacy or an earlier line too", () => {
  for (const before of ["", "haiku window: 300k\n", "haiku autocompact: 300k\nhaiku window: 200k\n"]) {
    const board = parseSwitches(`${before}haiku autocompact: 20만\n`);
    assert.deepEqual([board.autocompact, board.unreadable], [{}, new Map([["haiku autocompact", "20만"]])], before);
  }
  assert.equal(parseSwitches("haiku autocompact: 50k\nhaiku autocompact: 300k\n").unreadable.size, 0);
});

test("a line named like an Object property reads as a switch, not a crash", () => {
  for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.deepEqual([...parseSwitches(`${name}: opus\n`).models.keys()], [name.toLowerCase()], name);
  }
  assert.equal(parseSwitches("autonomous scope: constructor\n").autonomousScope, "goal");
  assert.equal(currentValue("constructor", "x"), undefined);
  assert.equal(currentValue("autonomous scope", "constructor"), undefined);
});

test("an agent type gets a line only when its name fits one: one word, no colon or markup, not a model, not a setting", () => {
  for (const type of ["reviewer", "Code-Reviewer", "c++", "a.b", "worker"]) assert.equal(isAgentTypeName(type), true, type);
  for (const type of ["my agent", "plugin:agent", "x*y", "`x`", "haiku", "Opus", "", "adaptive", "Adaptive"]) assert.equal(isAgentTypeName(type), false, type);
});

test("an adaptive autocompact line is the setting, never an agent type's size, whatever its value", () => {
  for (const value of ["off", "150k", "bogus"]) {
    const board = parseSwitches(`adaptive autocompact: ${value}\n`);
    assert.deepEqual([...board.agentAutocompact], [], value);
    assert.equal(board.adaptiveAutocompact, value === "off" ? "off" : "on", value);
  }
});

test("legacy `<model> window` and `pane` lines still read, and the new line wins over them wherever each stands", () => {
  const board = parseSwitches("haiku window: 200k\nSonnet Window: auto\nopus autocompact: 300k\nopus window: 500k\nfable window: 400k\nfable autocompact: auto\npane: off\n");
  assert.deepEqual(board.autocompact, { haiku: 200_000, sonnet: "auto", opus: 300_000, fable: "auto" });
  assert.equal(board.sidebar, "off");
  assert.equal(board.models.size, 0, "a legacy line is no switch");
  assert.equal(parseSwitches("sidebar: on\npane: off\n").sidebar, "start");
  assert.equal(parseSwitches("pane: off\nsidebar: on\n").sidebar, "start");
});

test("the legacy `side fixes: all` reads as autonomous scope nearby, and is not marked unreadable", () => {
  const board = parseSwitches("side fixes: All   # all: an autonomous run also fixes what it finds off the goal\n");
  assert.equal(board.autonomousScope, "nearby");
  assert.equal(board.unreadable.size, 0);
  assert.equal(currentValue("autonomous scope", " all "), "nearby");
  assert.equal(currentValue("autonomous scope", "nearby"), undefined, "a current value has nothing to become");
  assert.equal(parseSwitches("autonomous scope: all\n").autonomousScope, "nearby");
});

test("the legacy `approval` and `side fixes` lines read as subagent approval and autonomous scope; a line with the new name wins wherever each stands", () => {
  assert.deepEqual([currentName("approval"), currentName("side fixes"), currentName("subagent approval"), currentName("mode")], ["subagent approval", "autonomous scope", undefined, undefined]);
  const legacy = parseSwitches("approval: on\nside fixes: nearby\n");
  assert.deepEqual([legacy.approval, legacy.autonomousScope], ["on", "nearby"]);
  const both = parseSwitches("subagent approval: off\napproval: on\nautonomous scope: goal\nside fixes: nearby\n");
  assert.deepEqual([both.approval, both.autonomousScope], ["off", "goal"]);
  assert.deepEqual([...parseSwitches("approval: maybe\n").unreadable], [["subagent approval", "maybe"]]);
});

test("the legacy `skill fold` lines read as skill pruning; a line with the new name wins", () => {
  const legacy = parseSwitches("skill fold: off\nskill fold sessions: 8\n");
  assert.deepEqual([legacy.skillPruning, legacy.skillPruningSessions, legacy.unreadable.size], ["off", 8, 0]);
  const both = parseSwitches("skill pruning: on\nskill fold: off\nskill pruning sessions: 5\nskill fold sessions: 8\n");
  assert.deepEqual([both.skillPruning, both.skillPruningSessions], ["on", 5]);
});

test("gpt and gemini take a line for what each name alone stands for", () => {
  const board = parseSwitches("gpt model: GPT-5.6-Luna\ngemini model: auto\n");
  assert.deepEqual(board.guestModel, { gpt: "gpt-5.6-luna" });
  assert.deepEqual([board.agentAutocompact.size, board.models.size, board.unreadable.size], [0, 0, 0], "neither is an agent type's size or a switch");
  for (const wrong of ["gemini-helium", "gpt", "gpt-6 high", "sonnet"]) {
    const read = parseSwitches(`gpt model: ${wrong}\n`);
    assert.deepEqual([read.guestModel, read.unreadable], [{}, new Map([["gpt model", wrong]])], wrong);
  }
});

test("a guest model is one of GPT's, or one of the Gemini API's, Gemma included", () => {
  assert.deepEqual(["gpt", "gpt-6-luna", "gemini", "gemini-helium", "gemma-4-31b-it", "gemma", "opus", "gptx"].map(guestOf), ["gpt", "gpt", "gemini", "gemini", "gemini", undefined, undefined, undefined]);
  assert.deepEqual(parseSwitches("feature: gemma-4-31b-it\ngemini model: gemma-4-31b-it\n").guestModel, { gemini: "gemma-4-31b-it" });
});

test("each setting lists every value it takes, its fallback among them", () => {
  assert.deepEqual(SETTING_OPTIONS, {
    mode: ["solo", "focused", "balanced", "swarm"],
    approval: ["on", "off"],
    nestedSubagents: ["on", "autopilot", "off"],
    nestedSessionStarts: ["allow", "forbid"],
    sessionStartsAnyTurn: ["on", "off"],
    autonomousScope: ["goal", "nearby"],
    sidebar: ["start", "off"],
    sidebarLanguage: ["auto", "english", "korean"],
    adaptiveAutocompact: ["on", "off"],
    adaptiveIdle: ["on", "off"],
    proseCheck: ["on", "off"],
    serialReads: ["on", "off"],
    fileCollisions: ["on", "off"],
    secretMasking: ["on", "off"],
    bugReview: ["on", "off"],
    skillPruning: ["on", "off"],
    skillCheck: ["on", "off"],
    toolOutputFold: ["on", "off"],
    claudeFallback: ["on", "off"],
    promptOverlay: ["on", "off"],
    memory: ["on", "off"],
    cliUpdate: ["on", "off"],
  });
  const defaults = parseSwitches("");
  for (const [key, options] of Object.entries(SETTING_OPTIONS)) assert.ok(options.includes(defaults[key]), key);
});

test("a seat or setting value that does not read is marked unreadable with the value as written; one that reads is not", () => {
  const { unreadable } = parseSwitches(BOARD);
  assert.deepEqual(unreadable, new Map([
    ["swarm workers", "opus-9 high"],
    ["watcher", "opus extreme"],
    ["pr-review", "opus 90k"],
    ["investigator", "auto high"],
    ["trail reviewer", "opus 150k high"],
  ]));
  // A later line that reads clears an earlier one that did not.
  assert.equal(parseSwitches("feature: opus 높게\nfeature: opus high\n").unreadable.size, 0);
  assert.deepEqual(parseSwitches("arena runners: auto, sonnet hi\n").unreadable, new Map([["arena runners", "auto, sonnet hi"]]));
});

test("mcp idle: a time or off, absent or unreadable leaves the desktop app alone, and keep lists servers", () => {
  const read = (line) => parseSwitches(line).mcpIdle;
  assert.deepEqual(["mcp idle: 60m", "mcp idle: 90", "mcp idle: 2h", "mcp idle: OFF", "mcp idle: 1.5h"].map(read), ["60m", "90m", "2h", "off", "90m"]);
  assert.equal(read("mode: solo\n"), undefined);
  assert.equal(read("# mcp idle: 60m\n"), undefined);
  const bad = parseSwitches("mcp idle: soon\n");
  assert.equal(bad.mcpIdle, undefined);
  assert.deepEqual(bad.unreadable, new Map([["mcp idle", "soon"]]));
  const { mcpIdleKeep, models } = parseSwitches("mcp idle: 60m\nmcp idle keep: windows-mcp, comfy\n");
  assert.deepEqual(mcpIdleKeep, ["windows-mcp", "comfy"]);
  assert.equal(models.size, 0, "neither line is a model seat");
});

test("sidebar takes start or off, an older empstack or on reads as start, and no line opens it at session start", () => {
  assert.equal(parseSwitches("sidebar: start\n").sidebar, "start");
  assert.equal(parseSwitches("sidebar: on\n").sidebar, "start");
  assert.equal(parseSwitches("sidebar: empstack\n").sidebar, "start");
  assert.equal(parseSwitches("").sidebar, "start");
});

test("memory check reads days or off, else stays 7 and is named unreadable", () => {
  assert.equal(parseSwitches("").memoryCheckDays, 7);
  for (const [raw, days] of [["3 days", 3], ["1 day", 1], ["14", 14], ["30d", 30], ["off", 0]]) assert.equal(parseSwitches(`memory check: ${raw}`).memoryCheckDays, days, raw);
  for (const bad of ["0", "weekly", "-3", "1.5 days", "1000"]) {
    const read = parseSwitches(`memory check: ${bad}`);
    assert.equal(read.memoryCheckDays, 7, bad);
    assert.equal(read.unreadable.get("memory check"), bad);
  }
});

test("skill pruning sessions reads a whole number from 1 to 200, else stays 20 and is named unreadable", () => {
  assert.equal(parseSwitches("").skillPruningSessions, 20);
  assert.equal(parseSwitches("skill pruning sessions: 5").skillPruningSessions, 5);
  for (const bad of ["0", "201", "2.5", "ten"]) {
    const read = parseSwitches(`skill pruning sessions: ${bad}`);
    assert.equal(read.skillPruningSessions, 20, bad);
    assert.equal(read.unreadable.get("skill pruning sessions")?.trim(), bad);
  }
});

test("a leftover bulk reads line is ignored, as the switch is gone", () => {
  const read = parseSwitches("bulk reads: off\n");
  assert.equal("bulkReads" in read, false);
  assert.equal(read.unreadable.has("bulk reads"), false);
});

test("any switch takes a GPT model as it takes a Claude one: alone, with an effort, with a size, in a panel", () => {
  const board = parseSwitches("feature: GPT-6.2-Sol\ndefault: gpt high 150k\ninterrogate reviewers: opus high, gpt low\nbad: gpt ultra\nworse: gpt-a;b\n");
  assert.deepEqual(board.models.get("feature"), { model: "gpt-6.2-sol" });
  assert.deepEqual(board.models.get("default"), { model: "gpt", effort: "high", autocompact: 150000 });
  assert.deepEqual(board.models.get("interrogate reviewers"), [{ model: "opus", effort: "high" }, { model: "gpt", effort: "low" }]);
  assert.deepEqual([...board.unreadable], [["bad", "gpt ultra"], ["worse", "gpt-a;b"]]);
  assert.deepEqual(parseSwitches("feature: gemini-4-neon high\ndefault: gemini\n").models.get("feature"), { model: "gemini-4-neon", effort: "high" });
  assert.equal(isSeat("gemini"), true);
  assert.equal(isSeat("geminid"), false);
  assert.equal(isSeat("gpt high"), true);
  assert.equal(isSeat("gpt-"), false);
});

test("a board with no bug reviewer line keeps the verifier's pin for it", () => {
  const prompt = brief("Switch: bug reviewer");
  assert.deepEqual(valueFor(parseSwitches("verifier: opus high\ndefault: haiku\n").models, prompt), { model: "opus", effort: "high" });
  assert.deepEqual(valueFor(parseSwitches("verifier: opus high\nbug reviewer: auto\n").models, prompt), AUTO);
  assert.deepEqual(valueFor(parseSwitches("default: haiku\n").models, prompt), { model: "haiku" });
});

test("the image model is one of Google's, the one in Codex, or none; auto and what does not read leave it unset", () => {
  const read = (value) => parseSwitches(`image model: ${value}\n`);
  assert.deepEqual(["GPT", "off", "gemini-nano-banana-3", "auto", "gemini", "gpt-6-luna", "opus"].map((value) => read(value).imageModel), ["gpt", "off", "gemini-nano-banana-3", undefined, undefined, undefined, undefined]);
  assert.deepEqual([read("opus").unreadable, read("auto").unreadable.size, read("gpt").models.size], [new Map([["image model", "opus"]]), 0, 0]);
});

test("setup writes a line only for the settings it asks about, so a default that changes later reaches everyone else", () => {
  const setup = readFileSync(new URL("../../../plugin/skills/setup/SKILL.md", import.meta.url), "utf8").replace(/\r/g, "");
  const shape = /```\n(# empstack switchboard[\s\S]*?)```/.exec(setup)[1];
  const written = settingLines(shape).map((line) => line.slice(0, line.indexOf(":"))).filter((name) => SETTING_NAMES.includes(name) || name === "memory check");
  const asked = [...setup.matchAll(/\*\*`([^`]+)`: /g)].map(([, name]) => name).filter((name) => SETTING_NAMES.includes(name));
  assert.deepEqual(written, asked);
  for (const name of SETTING_NAMES) assert.ok(setup.includes(`\n${name}: `), `setup no longer explains "${name}"`);
});
