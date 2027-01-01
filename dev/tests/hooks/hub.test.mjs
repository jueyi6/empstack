import { test } from "node:test";
import assert from "node:assert/strict";
import { autocompactIn, syncHub, withAutocompactLine, withLegacyLinesRenamed, withLine, withoutLine } from "../../../plugin/hooks/lib/hub.mjs";
import { MODEL_IDS, parseSwitches } from "../../../plugin/hooks/lib/switchboard.mjs";

const BOARD = [
  "# empstack switchboard.",
  "",
  "mode: balanced                # solo | focused | balanced | swarm",
  "adaptive autocompact: off     # on: Claude compacts early",
  "haiku autocompact: auto       # a Haiku session or subagent compacts about 33k before this size; kept in step with settings.json",
  "sonnet autocompact: auto      # a Sonnet session or subagent compacts about 33k before this size; kept in step with settings.json",
  "opus autocompact: auto        # where an Opus session compacts",
  "fable autocompact: auto       # where a Fable session compacts",
  "",
  "default: auto                 # a spawn whose brief names no switch below",
  "",
].join("\n");

const settingsOf = (sizes, more = {}) =>
  `${JSON.stringify({ ...more, modelSettings: Object.fromEntries(Object.entries(sizes).map(([id, w]) => [id, { autoCompactWindow: w }])) }, null, 2)}\n`;
const hubOf = (sizes) => `${JSON.stringify({ autocompact: { haiku: "auto", sonnet: "auto", opus: "auto", fable: "auto", ...sizes }, models: Object.values(MODEL_IDS) }, null, 2)}\n`;
const lineOf = (text, model) => text.split("\n").find((line) => line.startsWith(`${model} autocompact:`));
const boardWith = (model, value) => withAutocompactLine(BOARD, model, value);

test("each model's autocompact size in settings.json: a size, else auto", () => {
  assert.deepEqual(autocompactIn({ modelSettings: { "claude-haiku-5-5": { autoCompactWindow: 110_000 }, "claude-opus-5-6": { autoCompactWindow: "auto" }, "claude-sonnet-5-6": { autoCompactWindow: 50_000 }, "claude-fable-5-2": { other: 1 } } }), {
    haiku: 110_000,
    sonnet: "auto",
    opus: "auto",
    fable: "auto",
  });
  assert.deepEqual(autocompactIn({}), { haiku: "auto", sonnet: "auto", opus: "auto", fable: "auto" });
});

test("a line's value changes in place: its comment keeps the column it starts at", () => {
  const text = boardWith("haiku", 200_000);
  assert.equal(lineOf(text, "haiku"), "haiku autocompact: 200k       # a Haiku session or subagent compacts about 33k before this size; kept in step with settings.json");
  assert.equal(text.split("\n").length, BOARD.split("\n").length);
  assert.equal(withAutocompactLine("opus autocompact: 150k\n", "opus", "auto"), "opus autocompact: auto\n", "a line with no comment");
  assert.equal(withAutocompactLine("haiku autocompact: auto # short\n", "haiku", 1_500_000), "haiku autocompact: 1500k # short\n", "a value longer than the gap keeps one space");
  assert.equal(withAutocompactLine("mode: solo\r\nhaiku autocompact: auto   # c\r\n", "haiku", 200_000), "mode: solo\r\nhaiku autocompact: 200k   # c\r\n");
  assert.equal(withAutocompactLine("haiku autocompact: huge   # bad\n", "haiku", 200_000), "haiku autocompact: 200k   # bad\n", "an invalid value is replaced, not added to");
});

test("a missing line goes after the last setting or autocompact line, its comment at that line's column", () => {
  const board = "# head\n\nmode: solo          # a\npane: on            # b\n\ndefault: auto\n";
  const one = withAutocompactLine(board, "sonnet", 200_000);
  assert.equal(one, "# head\n\nmode: solo          # a\npane: on            # b\nsonnet autocompact: 200k # a Sonnet session or subagent compacts about 33k before this size; kept in step with settings.json\n\ndefault: auto\n");
  const two = withAutocompactLine(one, "opus", "auto");
  assert.deepEqual(two.split("\n").slice(4, 6).map((line) => line.split(" #")[0].trim()), ["sonnet autocompact: 200k", "opus autocompact: auto"]);
  assert.equal(withAutocompactLine("default: auto\n", "haiku", "auto").split("\n")[0].split(" #")[0].trim(), "haiku autocompact: auto", "no setting line: before the first switch");
  assert.equal(withAutocompactLine("", "haiku", "auto").split(" #")[0].trim(), "haiku autocompact: auto");
  assert.ok(withAutocompactLine("", "haiku", "auto").endsWith("settings.json\n"));
});

test("a first sync takes settings.json's sizes into the switchboard and writes no settings", () => {
  const out = syncHub({ board: BOARD, settings: settingsOf({ "claude-haiku-5-5": 110_000 }), hub: undefined });
  assert.equal(lineOf(out.board, "haiku").split(" #")[0].trim(), "haiku autocompact: 110k");
  assert.equal(out.settings, undefined);
  assert.deepEqual(JSON.parse(out.hub), { autocompact: { haiku: 110_000, sonnet: "auto", opus: "auto", fable: "auto" }, models: Object.values(MODEL_IDS) });
});

test("a first sync over a switchboard that names a size still lets settings win", () => {
  const out = syncHub({ board: boardWith("opus", 400_000), settings: "{}", hub: undefined });
  assert.equal(lineOf(out.board, "opus").split(" #")[0].trim(), "opus autocompact: auto");
  assert.equal(out.settings, undefined);
});

test("a switchboard with no autocompact lines gets them, at settings.json's values", () => {
  const out = syncHub({ board: "mode: solo\n", settings: settingsOf({ "claude-sonnet-5-6": 250_000 }), hub: hubOf({ sonnet: 250_000 }) });
  assert.deepEqual(parseSwitches(out.board).autocompact, { haiku: "auto", sonnet: 250_000, opus: "auto", fable: "auto" });
  assert.equal(out.settings, undefined);
  assert.equal(out.hub, undefined, "the record already says so");
});

test("a size that does not read stays as written and moves no settings, until it reads", () => {
  const board = `${BOARD.replace("opus autocompact: auto ", "opus autocompact: 80k  ")}gpt-6-luna autocompact: 20만\n`;
  const rows = [{ model: "gpt-6-luna", name: "GPT-6 Luna" }];
  const settings = syncHub({ board: BOARD, settings: settingsOf({ "claude-opus-5-6": 200_000, "gpt-6-luna": 300_000 }), hub: undefined, rows }).settings;
  for (const hub of [undefined, hubOf({ opus: 200_000, "gpt-6-luna": 300_000 }), hubOf({ opus: 400_000 })]) {
    const out = syncHub({ board, settings, hub, rows });
    assert.deepEqual([out.board, out.settings], [undefined, undefined], hub);
  }
  const fixed = syncHub({ board: board.replace("80k", "150k"), settings, hub: syncHub({ board, settings, hub: undefined, rows }).hub, rows });
  assert.deepEqual(autocompactIn(JSON.parse(fixed.settings)).opus, 150_000);
});

test("in step, a sync writes nothing", () => {
  const board = boardWith("haiku", 200_000);
  assert.deepEqual(syncHub({ board, settings: settingsOf({ "claude-haiku-5-5": 200_000 }), hub: hubOf({ haiku: 200_000 }) }), { board: undefined, settings: undefined, hub: undefined });
});

test("a switch that moved writes settings.json, changing only that key", () => {
  const settings = settingsOf({ "claude-opus-5-6": 300_000 }, { theme: "dark", env: { A: "1" } });
  const board = withAutocompactLine(boardWith("haiku", 200_000), "opus", 300_000);
  const out = syncHub({ board, settings, hub: hubOf({ opus: 300_000 }) });
  assert.equal(out.board, undefined);
  assert.deepEqual(JSON.parse(out.settings), {
    theme: "dark",
    env: { A: "1" },
    modelSettings: { "claude-opus-5-6": { autoCompactWindow: 300_000 }, "claude-haiku-5-5": { autoCompactWindow: 200_000 } },
  });
  assert.ok(out.settings.startsWith('{\n  "theme": "dark",') && out.settings.endsWith("}\n"));
  assert.equal(JSON.parse(out.hub).autocompact.haiku, 200_000);
});

const sizesIn = (settings) => Object.fromEntries(Object.entries(JSON.parse(settings).modelSettings).map(([id, entry]) => [id, entry.autoCompactWindow]));
const UNNAMED = (sizes) => JSON.stringify({ autocompact: { haiku: "auto", sonnet: "auto", opus: "auto", fable: "auto", ...sizes } });

test("a size kept for the last Opus and Sonnet carries over to the new ones once, and the lines stay", () => {
  const board = withAutocompactLine(boardWith("opus", 350_000), "sonnet", 280_000);
  const old = { "claude-opus-5-5": 350_000, "claude-sonnet-5-5": 280_000 };
  const out = syncHub({ board, settings: settingsOf(old), hub: UNNAMED({ opus: 350_000, sonnet: 280_000 }) });
  assert.equal(out.board, undefined);
  assert.deepEqual(sizesIn(out.settings), { ...old, "claude-opus-5-6": 350_000, "claude-sonnet-5-6": 280_000 });
  assert.deepEqual(syncHub({ board, settings: out.settings, hub: out.hub }), { board: undefined, settings: undefined, hub: undefined });
  const cleared = syncHub({ board, settings: settingsOf({ ...old, "claude-sonnet-5-6": 280_000 }), hub: out.hub });
  assert.equal(parseSwitches(cleared.board).autocompact.opus, "auto", "a size the person took off the new model stays off");
  assert.equal(cleared.settings, undefined);
});

test("a size the person already gave the new model wins over the last one's", () => {
  for (const [size, line] of [[300_000, 300_000], ["auto", "auto"]]) {
    const out = syncHub({ board: boardWith("opus", 350_000), settings: settingsOf({ "claude-opus-5-5": 350_000, "claude-opus-5-6": size }), hub: UNNAMED({ opus: 350_000 }) });
    assert.equal(parseSwitches(out.board).autocompact.opus, line);
    assert.equal(out.settings, undefined);
  }
});

test("a switch that moved reaches the last model of the family too, where Claude Code or the account still runs it", () => {
  const settings = settingsOf({ "claude-opus-5-5": 350_000, "claude-opus-5-6": 350_000 });
  const to = (value) => syncHub({ board: boardWith("opus", value), settings, hub: hubOf({ opus: 350_000 }) }).settings;
  assert.deepEqual(sizesIn(to(400_000)), { "claude-opus-5-5": 400_000, "claude-opus-5-6": 400_000 });
  assert.deepEqual(sizesIn(to("auto")), {});
});

const rowOf = (model, via = "Codex CLI") => ({ model, label: model.toUpperCase(), description: `Through your ${via} (empstack)` });
const ROWS = [rowOf("gpt-one"), rowOf("gpt-two"), rowOf("gemini-helium", "Gemini API key")];
const IN_STEP = { board: undefined, settings: undefined, hub: undefined };

test("each model of a company has its own size: a line goes to settings.json for that model alone, and is then in step", () => {
  const board = `${BOARD}gpt-two autocompact: 150k\ngemini-helium autocompact: 400k\n`;
  const out = syncHub({ board, settings: "{}", hub: hubOf({}), rows: ROWS });
  assert.equal(out.board, undefined);
  const { modelSettings } = JSON.parse(out.settings);
  assert.deepEqual(modelSettings, { "gpt-two": { autoCompactWindow: 150_000 }, "gemini-helium": { autoCompactWindow: 400_000 } });
  assert.deepEqual(syncHub({ board, settings: out.settings, hub: out.hub, rows: ROWS }), IN_STEP);
});

test("a size saved in settings.json for a company's model reaches its line, and a model without one adds no line", () => {
  const out = syncHub({ board: BOARD, settings: settingsOf({ "gpt-one": 200_000 }), hub: hubOf({}), rows: ROWS });
  assert.match(out.board, /^gpt-one autocompact: 200k$/m);
  assert.doesNotMatch(out.board, /gpt-two|gemini/);
  const { modelPicker, ...rest } = JSON.parse(out.settings);
  assert.deepEqual(rest, JSON.parse(settingsOf({ "gpt-one": 200_000 })));
});

test("taking a company's model's line away, or setting it to auto, clears its size; clearing it in settings.json takes the line away", () => {
  const kept = syncHub({ board: `${BOARD}gpt-one autocompact: 150k\n`, settings: "{}", hub: hubOf({}), rows: ROWS });
  for (const line of ["", "gpt-one autocompact: auto\n"]) {
    const out = syncHub({ board: BOARD + line, settings: kept.settings, hub: kept.hub, rows: ROWS });
    assert.deepEqual([out.board, JSON.parse(out.settings).modelSettings], [undefined, {}], line);
    assert.equal(JSON.parse(out.hub).autocompact["gpt-one"], undefined);
  }
  const { modelSettings, ...cleared } = JSON.parse(kept.settings);
  const out = syncHub({ board: `${BOARD}gpt-one autocompact: 150k\n`, settings: JSON.stringify(cleared), hub: kept.hub, rows: ROWS });
  assert.deepEqual([parseSwitches(out.board).agentAutocompact.size, out.settings], [0, undefined]);
});

test("a line that names no model known here is an agent type's, and stays out of settings.json", () => {
  const board = `${BOARD}gemini-researcher autocompact: 150k\n`;
  assert.deepEqual(syncHub({ board, settings: settingsOf({ "gpt-one": 200_000 }), hub: hubOf({}) }), IN_STEP);
});

const pickerAfter = (modelPicker, rows = ROWS, gone = []) => {
  const { settings } = syncHub({ board: BOARD, settings: JSON.stringify({ theme: "dark", modelPicker }), hub: hubOf({}), rows, gone });
  return settings && JSON.parse(settings).modelPicker;
};

test("every model a company offers goes into the /model list, after the person's own rows, once", () => {
  assert.deepEqual(pickerAfter(undefined), { options: ROWS });
  const own = [{ model: "claude-x", label: "Mine" }, { model: "gpt-two", label: "My GPT" }];
  assert.deepEqual(pickerAfter({ options: own }), { options: [...own, ROWS[0], ROWS[2]] });
  assert.equal(pickerAfter({ options: ROWS }), undefined, "in step, nothing is written");
});

test("of a company's versions the /model list takes the newest, the company's default, and those the person uses or gave a size", () => {
  const all = ["gpt-8", "gpt-9", "gpt-7", "gpt-6", "gpt-5", "gpt-4", "gpt-3"].map((id) => rowOf(id));
  const listed = (board, settings) => JSON.parse(syncHub({ board, settings: JSON.stringify(settings), hub: hubOf({}), rows: all }).settings).modelPicker.options.map(({ model }) => model);
  assert.deepEqual(listed(BOARD, {}), ["gpt-8", "gpt-9"]);
  assert.deepEqual(listed(undefined, { model: "gpt-3" }), ["gpt-8", "gpt-9", "gpt-3"]);
  assert.deepEqual(listed(`${BOARD}gpt model: gpt-7\ngpt-6 autocompact: 150k\n`, { modelSettings: { "gpt-5": { autoCompactWindow: 200_000 } } }), ["gpt-8", "gpt-9", "gpt-7", "gpt-6", "gpt-5"]);
});

test("a model a company no longer offers leaves the list, and one whose company is not known now stays", () => {
  assert.deepEqual(pickerAfter({ options: [rowOf("gpt-old"), ...ROWS] }, ROWS.slice(0, 2)), { options: [ROWS[2], ROWS[0], ROWS[1]] });
  assert.equal(pickerAfter({ options: ROWS }, []), undefined);
});

test("a disconnected company's models leave the list, with nothing of empstack's left behind", () => {
  const own = { model: "gpt-mine", label: "My GPT" };
  assert.deepEqual(pickerAfter({ options: [own, ...ROWS] }, [], ["gpt", "gemini"]), { options: [own] });
  const { settings } = syncHub({ board: BOARD, settings: JSON.stringify({ theme: "dark", modelPicker: { options: ROWS } }), hub: hubOf({}), gone: ["gpt", "gemini"] });
  assert.deepEqual(JSON.parse(settings), { theme: "dark" });
});

test("a list the person made to replace Claude Code's own, or one that does not read, is left alone", () => {
  for (const picker of [{ options: [{ model: "opus" }], replaceBuiltInOptions: true }, { options: "x" }, "x", []]) assert.equal(pickerAfter(picker), undefined, JSON.stringify(picker));
});

test("a switch moved to auto deletes the key, and the model's entry once it is empty", () => {
  const settings = JSON.stringify({ modelSettings: { "claude-haiku-5-5": { autoCompactWindow: 200_000 }, "claude-sonnet-5-6": { autoCompactWindow: 250_000, other: true } } });
  const out = syncHub({ board: BOARD, settings, hub: hubOf({ haiku: 200_000, sonnet: 250_000 }) });
  assert.deepEqual(JSON.parse(out.settings), { modelSettings: { "claude-sonnet-5-6": { other: true } } });
  assert.deepEqual(JSON.parse(out.hub).autocompact, { haiku: "auto", sonnet: "auto", opus: "auto", fable: "auto" });
});

test("settings.json that moved rewrites the switch line", () => {
  const out = syncHub({ board: boardWith("fable", 300_000), settings: settingsOf({ "claude-fable-5-2": 500_000 }), hub: hubOf({ fable: 300_000 }) });
  assert.equal(lineOf(out.board, "fable").split(" #")[0].trim(), "fable autocompact: 500k");
  assert.equal(out.settings, undefined);
  assert.equal(JSON.parse(out.hub).autocompact.fable, 500_000);
});

test("when both moved, the switchboard wins", () => {
  const out = syncHub({ board: boardWith("sonnet", 200_000), settings: settingsOf({ "claude-sonnet-5-6": 500_000 }), hub: hubOf({ sonnet: 300_000 }) });
  assert.equal(out.board, undefined);
  assert.equal(JSON.parse(out.settings).modelSettings["claude-sonnet-5-6"].autoCompactWindow, 200_000);
  assert.equal(JSON.parse(out.hub).autocompact.sonnet, 200_000);
});

test("a settings.json that does not parse, or holds no object, is never touched, and the legacy names are renamed all the same", () => {
  for (const settings of ["{ not json", "[]", "3", JSON.stringify({ modelSettings: [] }), JSON.stringify({ modelSettings: null })]) {
    assert.deepEqual(syncHub({ board: boardWith("haiku", 200_000), settings, hub: hubOf({}) }), { board: undefined, settings: undefined, hub: undefined }, settings);
    const out = syncHub({ board: "approval: on\nhaiku window: 200k\n", settings, hub: hubOf({}) });
    assert.deepEqual(out, { board: "subagent approval: on\nhaiku autocompact: 200k\n", settings: undefined, hub: undefined }, settings);
  }
});

test("a settings.json that starts with a byte order mark syncs like one without", () => {
  const settings = settingsOf({ "claude-haiku-5-5": 200_000 });
  assert.deepEqual(syncHub({ board: BOARD, settings: `\uFEFF${settings}`, hub: undefined }), syncHub({ board: BOARD, settings, hub: undefined }));
});

test("a line added to a CRLF file with no final newline keeps every line ending CRLF", () => {
  for (const out of [withLine("mode: solo\r\nopus autocompact: auto", "reviewer autocompact", "200k"), withAutocompactLine("mode: solo\r\nopus autocompact: auto", "haiku", 200_000)]) {
    assert.doesNotMatch(out, /[^\r]\n/, JSON.stringify(out));
    assert.doesNotMatch(out, /\r$/, JSON.stringify(out));
  }
});

test("no settings.json reads as empty, and gets written only when a switch moves", () => {
  assert.equal(syncHub({ board: BOARD, settings: undefined, hub: hubOf({}) }).settings, undefined);
  const out = syncHub({ board: boardWith("haiku", 200_000), settings: undefined, hub: hubOf({}) });
  assert.equal(out.settings, '{\n  "modelSettings": {\n    "claude-haiku-5-5": {\n      "autoCompactWindow": 200000\n    }\n  }\n}\n');
});

test("a record that does not parse counts as none: settings win", () => {
  const out = syncHub({ board: boardWith("haiku", 200_000), settings: "{}", hub: "garbage" });
  assert.equal(lineOf(out.board, "haiku").split(" #")[0].trim(), "haiku autocompact: auto");
  assert.equal(out.settings, undefined);
});

test("a second sync after one that wrote is in step", () => {
  const first = syncHub({ board: boardWith("haiku", 200_000), settings: "{}", hub: hubOf({}) });
  assert.deepEqual(syncHub({ board: boardWith("haiku", 200_000), settings: first.settings, hub: first.hub }), { board: undefined, settings: undefined, hub: undefined });
});

const LEGACY = BOARD.replace(/^(haiku|sonnet|opus|fable) autocompact: /gm, "$1 window: ").replace(/^(\w+ window: auto)\s+#/gm, (_, head) => `${head.padEnd(29)} #`);

test("the sync renames each legacy window line in place, value and comment kept, once", () => {
  assert.match(LEGACY, /^haiku window: auto {12}# a Haiku/m, "the fixture is a legacy board");
  const board = LEGACY.replace("haiku window: auto     ", "haiku window: 200k     ");
  const settings = settingsOf({ "claude-haiku-5-5": 200_000 });
  const hub = hubOf({ haiku: 200_000 });
  const out = syncHub({ board, settings, hub });
  assert.equal(out.board.split("\n").length, board.split("\n").length, "no line added or lost");
  assert.equal(lineOf(out.board, "haiku"), "haiku autocompact: 200k       # a Haiku session or subagent compacts about 33k before this size; kept in step with settings.json");
  assert.equal(lineOf(out.board, "fable"), "fable autocompact: auto       # where a Fable session compacts");
  assert.doesNotMatch(out.board, / window:/);
  assert.equal(out.settings, undefined, "a rename alone writes no settings");
  assert.equal(out.hub, undefined, "the record already says so");
  assert.deepEqual(syncHub({ board: out.board, settings, hub }), { board: undefined, settings: undefined, hub: undefined }, "a second sync finds nothing to rename");
});

test("where both lines name a model, the autocompact line wins and the legacy line goes", () => {
  const board = "mode: solo\nhaiku autocompact: 300k\nhaiku window: 200k   # old\nsonnet window: auto\n";
  const out = syncHub({ board, settings: settingsOf({ "claude-haiku-5-5": 300_000 }), hub: hubOf({ haiku: 300_000 }) });
  assert.deepEqual(out.board.split("\n").slice(0, 3), ["mode: solo", "haiku autocompact: 300k", "sonnet autocompact: auto"]);
  assert.deepEqual(parseSwitches(out.board).autocompact, { haiku: 300_000, sonnet: "auto", opus: "auto", fable: "auto" });
  assert.equal(out.settings, undefined);
});

test("a legacy record under `windows` still counts, and the next record is written under `autocompact`", () => {
  const legacy = `${JSON.stringify({ windows: { haiku: 200_000, sonnet: "auto", opus: "auto", fable: "auto" } }, null, 2)}\n`;
  // The record says settings and the switch agreed at 200k: the switch moved, so settings follow it.
  const out = syncHub({ board: "haiku window: 300k\n", settings: settingsOf({ "claude-haiku-5-5": 200_000 }), hub: legacy });
  assert.equal(JSON.parse(out.settings).modelSettings["claude-haiku-5-5"].autoCompactWindow, 300_000);
  assert.deepEqual(JSON.parse(out.hub), { autocompact: { haiku: 300_000, sonnet: "auto", opus: "auto", fable: "auto" }, models: Object.values(MODEL_IDS) });
  assert.equal(out.board.split("\n")[0], "haiku autocompact: 300k");
});

test("a rename keeps CRLF, a marked-up name and a comment past a long value, rewords the setup header, and leaves other text alone", () => {
  assert.equal(withLegacyLinesRenamed("mode: solo\r\n`opus window`: 1500k # c\r\n"), "mode: solo\r\n`opus autocompact`: 1500k # c\r\n");
  assert.equal(
    withLegacyLinesRenamed("# A window line (a size, or auto) syncs both ways with settings.json; a change applies from the next session.\n"),
    "# An autocompact line (a size, or auto) syncs both ways with settings.json; a change applies from the next session.\n",
  );
  for (const text of [BOARD, "# a window line in a comment\nwatcher: auto # window: no\n", ""]) assert.equal(withLegacyLinesRenamed(text), text);
});

test("the sync renames a legacy pane line to sidebar in place, its template comment reworded, once; a sidebar line already there wins", () => {
  const board = "mode: solo                    # a\npane: off                     # off: the empstack pane opens only by /empstack-panel\nhaiku autocompact: auto       # b\n";
  const out = syncHub({ board, settings: "{}", hub: hubOf({}) });
  assert.equal(out.board.split("\n")[1], "sidebar: off                  # off: the empstack sidebar opens only by /empstack-sidebar");
  assert.equal(parseSwitches(out.board).sidebar, "off");
  assert.equal(syncHub({ board: out.board, settings: "{}", hub: out.hub ?? hubOf({}) }).board, undefined, "a second sync renames nothing");
  assert.equal(withLegacyLinesRenamed("pane: on   # mine\n"), "sidebar: start # mine\n", "a comment of the person's own is kept, one space past the longer name");
  assert.equal(withLegacyLinesRenamed("sidebar: off\npane: on\n"), "sidebar: off\n");
  assert.equal(withLegacyLinesRenamed("pane: on\r\nsidebar: off\r\n"), "sidebar: off\r\n");
});

test("the sync renames the worker's size line from its old name, poteto-agent, once; a worker line already there wins", () => {
  const board = "mode: solo                    # a\npoteto-agent autocompact: 150k  # mine\nhaiku autocompact: auto       # b\n";
  const out = syncHub({ board, settings: "{}", hub: hubOf({}) });
  assert.equal(out.board.split("\n")[1], `${"worker autocompact: 150k".padEnd(32)}# mine`, "its comment column kept");
  assert.equal(syncHub({ board: out.board, settings: "{}", hub: out.hub ?? hubOf({}) }).board, undefined, "a second sync renames nothing");
  assert.equal(withLegacyLinesRenamed("worker autocompact: 200k\npoteto-agent autocompact: 150k\n"), "worker autocompact: 200k\n");
  assert.equal(withLegacyLinesRenamed("`poteto-agent` autocompact: 150k\n"), "worker autocompact: 150k\n", "markup inside the old name");
});

test("a sidebar edit before any sync finds a line under its old name: a size rewrites it, default comments it out", () => {
  const legacy = "poteto-agent autocompact: 150k  # mine\n";
  const set = withLine(legacy, "worker autocompact", "200k");
  assert.equal(set, "worker autocompact: 200k        # mine\n");
  const off = withoutLine(legacy, "worker autocompact");
  assert.deepEqual(parseSwitches(off).agentAutocompact, new Map());
  assert.equal(withLine("pane: off\n", "sidebar", "empstack"), "sidebar: empstack\n");
});

test("the sync renames a legacy `side fixes: all` to `autonomous scope: nearby` in place, its comment column kept and template comment reworded, once", () => {
  const board = `mode: solo                    # a\n${"side fixes: all".padEnd(30)}# all: an autonomous run also fixes what it finds off the goal\nhaiku autocompact: auto       # b\n`;
  const out = syncHub({ board, settings: "{}", hub: hubOf({}) });
  assert.equal(out.board.split("\n")[1], `${"autonomous scope: nearby".padEnd(30)}# nearby: an autonomous run also fixes what it finds in the code it works on`);
  assert.equal(parseSwitches(out.board).autonomousScope, "nearby");
  assert.equal(withLegacyLinesRenamed(out.board), out.board, "a second rename changes nothing");
  assert.equal(syncHub({ board: out.board, settings: "{}", hub: out.hub ?? hubOf({}) }).board, undefined, "a second sync rewrites nothing");
  assert.equal(withLegacyLinesRenamed("side fixes: ALL # mine\r\n"), "autonomous scope: nearby # mine\r\n", "a comment of the person's own is kept, one space past the longer line");
  assert.equal(withLegacyLinesRenamed("autonomous scope: goal # all\n"), "autonomous scope: goal # all\n", "a current value is left alone");
  assert.equal(withLegacyLinesRenamed("autonomous scope: all\n"), "autonomous scope: nearby\n", "an old value under the new name is rewritten too");
  assert.equal(
    withLegacyLinesRenamed("side fixes: goal              # all: an autonomous run also fixes what it finds off the goal\n"),
    "autonomous scope: goal        # nearby: an autonomous run also fixes what it finds in the code it works on\n",
    "the old template comment is reworded on a goal line too",
  );
});

test("the sync renames a legacy `approval` line to `subagent approval` in place, CRLF, markup and comment column kept, once; a line already under the new name wins", () => {
  const board = "mode: solo                    # a\r\napproval: on                  # on: the first subagent waits for the person's yes\r\nhaiku autocompact: auto       # b\r\n";
  const out = syncHub({ board, settings: "{}", hub: hubOf({}) });
  assert.equal(out.board.split("\n")[1], "subagent approval: on         # on: the first subagent waits for the person's yes\r");
  assert.equal(parseSwitches(out.board).approval, "on");
  assert.equal(withLegacyLinesRenamed(out.board), out.board, "a second rename changes nothing");
  assert.equal(syncHub({ board: out.board, settings: "{}", hub: out.hub ?? hubOf({}) }).board, undefined, "a second sync rewrites nothing");
  assert.equal(withLegacyLinesRenamed("**Approval**: on # mine\n"), "**subagent approval**: on # mine\n");
  assert.equal(withLegacyLinesRenamed("subagent approval: off\napproval: on\n"), "subagent approval: off\n");
  assert.equal(withLegacyLinesRenamed("side fixes: nearby\r\nautonomous scope: goal\r\n"), "autonomous scope: goal\r\n");
});

test("a sidebar: empstack line from the last setup becomes start in place, its template comment reworded, once", () => {
  const out = withLegacyLinesRenamed("sidebar: empstack             # empstack: opens at the first skill or playbook; off: only by /empstack-sidebar\n");
  assert.equal(out, "sidebar: start                # start: opens at session start; off: only by /empstack-sidebar\n");
  assert.equal(withLegacyLinesRenamed(out), out);
});

test("the setup template's old nested subagents comments are reworded in place, once, with on first", () => {
  const now = "nested subagents: autopilot   # which subagents may start their own: on | autopilot (Autopilot's PR owners) | off\n";
  for (const comment of ["# off | autopilot | on", "# which subagents may start their own: off | autopilot (Autopilot's PR owners) | on"]) {
    const out = withLegacyLinesRenamed(`nested subagents: autopilot   ${comment}\n`);
    assert.equal(out, now);
    assert.equal(withLegacyLinesRenamed(out), out);
  }
});

test("the sidebar's edits set a line in place, its comment and column kept, bring back a commented-out one, and add a missing one where it belongs", () => {
  const board = [
    "mode: balanced                # solo | focused | balanced | swarm",
    "fable autocompact: auto       # where a Fable session or subagent auto-compacts",
    "# mcp idle: 60m               # without the first #: the desktop app's servers stop when idle",
    "",
    "feature: auto                 # writes feature code",
    "",
  ].join("\n");
  const lines = (text) => text.split("\n");
  assert.equal(lines(withLine(board, "mode", "swarm"))[0], "mode: swarm                   # solo | focused | balanced | swarm");
  assert.equal(lines(withLine(board, "feature", "opus high 150k"))[4], "feature: opus high 150k       # writes feature code");
  assert.equal(lines(withLine(board, "mcp idle", "2h"))[2], "mcp idle: 2h                  # without the first #: the desktop app's servers stop when idle");
  assert.equal(parseSwitches(withLine(board, "mcp idle", "2h")).mcpIdle, "2h");
  assert.deepEqual(lines(withLine(board, "subagent approval", "on")).slice(0, 3), [lines(board)[0], lines(board)[1], "subagent approval: on"], "a setting goes after the setting lines");
  assert.deepEqual(lines(withLine(board, "verifier", "haiku")).slice(-2), ["verifier: haiku", ""], "a switch goes at the end");
  assert.deepEqual(
    lines(withLine(withLine(board, "mcp idle", "2h"), "AAA-agent autocompact", "150k")).slice(1, 4),
    [lines(board)[1], "AAA-agent autocompact: 150k", lines(withLine(board, "mcp idle", "2h"))[2]],
    "an agent type's autocompact line goes after the autocompact lines, its name as given",
  );
  assert.equal(withLine("aaa-agent autocompact: 150k   # mine\n", "AAA-agent autocompact", "200k"), "AAA-agent autocompact: 200k   # mine\n", "its line is found whatever its case");
  assert.equal(withoutLine("AAA-agent autocompact: 150k\n", "aaa-agent autocompact"), "# AAA-agent autocompact: 150k\n");
  assert.equal(withLine("", "mode", "solo"), "mode: solo\n");
  assert.equal(withLine("mode: solo\r\nfeature: auto\r\n", "subagent approval", "on"), "mode: solo\r\nsubagent approval: on\r\nfeature: auto\r\n");

  const on = withLine(board, "mcp idle", "60m");
  const off = withoutLine(on, "mcp idle");
  assert.equal(lines(off)[2], "# mcp idle: 60m               # without the first #: the desktop app's servers stop when idle");
  assert.equal(parseSwitches(off).mcpIdle, undefined);
  assert.equal(off, board, "on, then untouched, gives back the same text");
  assert.equal(withoutLine(board, "mcp idle"), board, "a line already commented out stays as it is");
});

test("an alias key in settings.json reads the way Claude Code applies it", () => {
  assert.deepEqual(autocompactIn({ modelSettings: { opus: { autoCompactWindow: 300_000 }, "Haiku[1m]": { autoCompactWindow: 200_000 }, sonnet: { autoCompactWindow: 400_000 }, "claude-sonnet-5-6": { autoCompactWindow: 250_000 } } }), {
    haiku: 200_000,
    sonnet: 250_000,
    opus: 300_000,
    fable: "auto",
  });
  const out = syncHub({ board: BOARD, settings: settingsOf({ opus: 300_000 }), hub: undefined });
  assert.equal(lineOf(out.board, "opus").split(" #")[0].trim(), "opus autocompact: 300k");
});

test("a switch moved to auto deletes every key that applies to the model, alias keys too", () => {
  const settings = JSON.stringify({ modelSettings: { opus: { autoCompactWindow: 300_000 }, "claude-opus-5-6[1m]": { autoCompactWindow: 300_000, effortLevel: "high" }, sonnet: { autoCompactWindow: 250_000 } } });
  const out = syncHub({ board: withAutocompactLine(BOARD, "sonnet", 250_000), settings, hub: hubOf({ opus: 300_000, sonnet: 250_000 }) });
  assert.deepEqual(JSON.parse(out.settings), { modelSettings: { "claude-opus-5-6[1m]": { effortLevel: "high" }, sonnet: { autoCompactWindow: 250_000 } } });
  assert.equal(autocompactIn(JSON.parse(out.settings)).opus, "auto");
});

test("a switch moved to a size writes the key Claude Code applies, so the new size takes effect", () => {
  const settings = settingsOf({ opus: 300_000 });
  const out = syncHub({ board: boardWith("opus", 400_000), settings, hub: hubOf({ opus: 300_000 }) });
  assert.deepEqual(JSON.parse(out.settings), { modelSettings: { opus: { autoCompactWindow: 400_000 }, "claude-opus-5-5": { autoCompactWindow: 400_000 } } });
  assert.equal(autocompactIn(JSON.parse(out.settings)).opus, 400_000);
});

test("a rewritten settings.json keeps its byte order mark, line endings, indent and final newline", () => {
  const settings = `\uFEFF{\r\n\t"theme": "dark",\r\n\t"modelSettings": {}\r\n}\r\n`;
  const out = syncHub({ board: boardWith("haiku", 200_000), settings, hub: hubOf({}) });
  assert.equal(out.settings, `\uFEFF{\r\n\t"theme": "dark",\r\n\t"modelSettings": {\r\n\t\t"claude-haiku-5-5": {\r\n\t\t\t"autoCompactWindow": 200000\r\n\t\t}\r\n\t}\r\n}\r\n`);
  const bare = syncHub({ board: boardWith("haiku", 200_000), settings: '{\n    "theme": "dark"\n}', hub: hubOf({}) });
  assert.equal(bare.settings, '{\n    "theme": "dark",\n    "modelSettings": {\n        "claude-haiku-5-5": {\n            "autoCompactWindow": 200000\n        }\n    }\n}');
});

test("a new minor version this empstack does not name takes the size of the one before it, and later sessions keep both in step", () => {
  const settings = settingsOf({ "claude-opus-5-6": 350_000 });
  const board = boardWith("opus", 350_000);
  const before = hubOf({ opus: 350_000 });
  const first = syncHub({ board, settings, hub: before, running: "claude-opus-5-7" });
  const sizes = (out) => Object.fromEntries(Object.entries(JSON.parse(out.settings).modelSettings).map(([id, { autoCompactWindow }]) => [id, autoCompactWindow]));
  assert.deepEqual(sizes(first), { "claude-opus-5-6": 350_000, "claude-opus-5-7": 350_000 });
  assert.ok(JSON.parse(first.hub).models.includes("claude-opus-5-7"));
  // The next session runs on another model, and the switch moves there.
  const moved = syncHub({ board: boardWith("opus", 300_000), settings: first.settings, hub: first.hub, running: "claude-haiku-5-5" });
  assert.deepEqual(sizes(moved), { "claude-opus-5-5": 300_000, "claude-opus-5-6": 300_000, "claude-opus-5-7": 300_000 });
  // Auto chosen for the new version stays.
  const auto = syncHub({ board, settings, hub: first.hub, running: "claude-opus-5-7" });
  assert.equal(auto.settings, undefined);
  for (const running of ["claude-opus-5-5", "claude-opus-6", "claude-opus-6-1", "gpt-one", undefined]) assert.deepEqual(syncHub({ board, settings, hub: before, running }), { board: undefined, settings: undefined, hub: undefined }, String(running));
});

test("a switch with a value of its own joins the settings, above the model switches", () => {
  const board = "mode: solo\nbug review: on\n\ndefault: auto\nbug-fix: auto\n";
  for (const [name, value] of [["memory check", "3 days"], ["skill pruning sessions", "8"], ["mcp idle", "60m"], ["mcp idle keep", "comfy"], ["image model", "off"]])
    assert.equal(withLine(board, name, value), `mode: solo\nbug review: on\n${name}: ${value}\n\ndefault: auto\nbug-fix: auto\n`, name);
  assert.equal(withLine(`${board}memory check: 3 days\n`, "sidebar", "off"), "mode: solo\nbug review: on\nsidebar: off\n\ndefault: auto\nbug-fix: auto\nmemory check: 3 days\n");
});
