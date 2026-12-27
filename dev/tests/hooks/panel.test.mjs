import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NEXT, nextLine } from "../../../plugin/hooks/lib/stages.mjs";
import {
  LABELS,

  picked,
  agentLine,
  agentNumbers,
  answered,
  calledTool,
  childRan,
  childrenStopped,
  catalogOf,
  foldStep,
  isFolded,
  labelsFor,
  listedEffort,
  listedUsage,
  measuredStart,
  newTurn,
  note,
  notified,
  outlineOf,
  planned,
  ranClaude,
  replay,
  reported,
  runLine,
  skillKey,
  spawned,
  switchesOf,
  unseen,
  viewOf,
  claudeLimits,
  limitRows,
} from "../../../plugin/hooks/panel.ts";
import { readKey } from "../../../plugin/hooks/lib/own-files.mjs";
import { SETTING_OPTIONS, parseSwitches } from "../../../plugin/hooks/lib/switchboard.mjs";

const root = join(import.meta.dirname, "..", "..", "..", "plugin");
const dir = join(root, "skills", "empstack", "playbooks");
const playbooks = new Map(readdirSync(dir).map((f) => [f.replace(/\.md$/, ""), readFileSync(join(dir, f), "utf8")]));
const skills = readdirSync(join(root, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const catalog = catalogOf(readFileSync(join(root, "skills", "empstack", "SKILL.md"), "utf8"), skills, playbooks);
const groupOf = (view, key) => view.groups.find((g) => g.entries.some((x) => x.entry.key === key))?.group;
const PLAN = "mcp__ccd_turn__update_plan";
const steps = (seen) => viewOf(catalog, seen).steps.map((s) => [s.text, s.status]);

test("a list longer than five starts folded, and a press holds against its length", () => {
  assert.deepEqual(
    [[undefined, 5], [undefined, 6], [false, 30], [true, 1]].map(([choice, count]) => isFolded(choice, count)),
    [false, true, false, true],
  );
});

test("the sidebar lists every playbook under its stage by its title, and every skill once", () => {
  const view = viewOf(catalog, unseen());
  assert.equal(view.groups.flatMap((g) => g.entries).length, playbooks.size + skills.length);
  assert.equal(groupOf(view, "playbook/bug-fix"), "Build");
  assert.equal(groupOf(view, "playbook/opening-a-pr"), "Ship");
  assert.equal(catalog.get("playbook/opening-a-pr")?.name, "Opening a PR");
  assert.equal(groupOf(view, "skill/principle-attack-the-premise"), "Principles");
  assert.equal(groupOf(view, "skill/te-status"), "TokenEconomizer");
  assert.equal(groupOf(view, "skill/grill"), "Skills");
});

test("a Read of a skill or playbook names it, however the path is written", () => {
  const ROOT = "C:\\Users\\me\\plugins\\empstack";
  for (const path of [
    "C:\\Users\\me\\plugins\\empstack\\skills\\grill\\SKILL.md",
    "C:/Users/me/plugins/empstack/skills/grill/SKILL.md",
    "/c/Users/me/plugins/empstack/skills/grill/SKILL.md",
    "c:\\users\\me\\plugins\\empstack\\skills\\empstack\\..\\grill\\SKILL.md",
  ])
    assert.equal(readKey(path, ROOT), "skill/grill", path);
  assert.equal(readKey("C:\\Users\\me\\plugins\\empstack\\skills\\empstack\\playbooks\\bug-fix.md", ROOT), "playbook/bug-fix");
  assert.equal(readKey("/home/me/empstack/skills/unslop/SKILL.md", "/home/me/empstack/"), "skill/unslop");
  for (const path of [
    "C:\\Users\\me\\plugins\\other\\skills\\grill\\SKILL.md",
    "C:\\Users\\me\\plugins\\empstack\\skills\\grill\\references\\notes.md",
    "C:\\Users\\me\\plugins\\empstack\\skills\\empstack\\worker.md",
  ])
    assert.equal(readKey(path, ROOT), undefined, path);
});

test("a skill the Skill tool runs counts only when it is the plugin's", () => {
  assert.equal(skillKey("empstack:diagram", "empstack"), "skill/diagram");
  assert.equal(skillKey("pixelfx:pixelfx", "empstack"), undefined);
  assert.equal(skillKey("simplify", "empstack"), undefined);
});

test("the main session's playbooks are its stage and its flow, and a new prompt clears the turn", () => {
  const seen = unseen();
  assert.equal(note(seen, "skill/empstack", true), true);
  assert.equal(note(seen, "skill/empstack", true), false);
  note(seen, "playbook/prototype", true);
  note(seen, "playbook/bug-fix", true);
  // A subagent's read is in the turn, but leaves the stage and the flow alone.
  note(seen, "playbook/shipping", false);
  note(seen, "playbook/bug-fix", true);
  note(seen, "skill/not-a-skill", true);
  let view = viewOf(catalog, seen);
  assert.deepEqual([view.stage?.group, view.stage?.name], ["Build", "Bug fix"]);
  assert.deepEqual(view.flow.map((e) => e.name), ["Prototype", "Bug fix"]);
  assert.deepEqual(view.active.map((e) => e.name), ["empstack", "Prototype", "Bug fix", "Shipping"]);

  assert.equal(newTurn(seen), true);
  assert.equal(newTurn(seen), false);
  note(seen, "skill/unslop", true);
  view = viewOf(catalog, seen);
  assert.equal(view.stage?.name, "Bug fix");
  assert.deepEqual(view.active.map((e) => e.name), ["unslop"]);
  const marks = new Map(view.groups.flatMap((g) => g.entries.map((x) => [x.entry.key, x.mark])));
  assert.deepEqual(["skill/unslop", "playbook/bug-fix", "skill/grill"].map((k) => marks.get(k)), ["active", "used", "idle"]);
});

test("a playbook's steps are its first numbered list, each cut to its lead", () => {
  const outline = (name) => outlineOf(playbooks.get(name));
  assert.equal(outline("bug-fix").steps.length, 4);
  assert.deepEqual(outline("bug-fix").steps.slice(0, 2), ["Reproduce it yourself on the real interface", "Find the cause with runtime evidence, not by reading alone, and confirm the mec…"]);
  assert.equal(outline("shipping").steps[0], "Have each PR verified by an agent that did not write it");
  // A template's list and a second procedure are not steps.
  assert.equal(outline("decomposition").steps.length, 6);
  assert.deepEqual(outlineOf("1. **First** a.\n2. **Second** b.\n\n#### Later\n\n1. **Other** c.\n").steps, ["First", "Second"]);
  assert.deepEqual([outline("wayfinder").steps.length, outline("wayfinder").steps[0]], [4, "Name the goal"]);
  assert.deepEqual(outline("opening-a-pr").steps, []);
  for (const [name, text] of playbooks)
    assert.ok(outlineOf(text).steps.every((s) => s.length > 0 && s.length <= 80 && !/[*`]/.test(s)), name);
});

test("every name a playbook's Next line gives shows as the next stage, playbook or skill", () => {
  for (const [name, text] of playbooks) {
    const named = [...nextLine(text).slice(NEXT.length).matchAll(/\*\*([^*]+)\*\*/g)].length;
    const seen = unseen();
    note(seen, `playbook/${name}`, true);
    assert.equal(viewOf(catalog, seen).next.length, named, name);
  }
  const next = (name) => {
    const seen = unseen();
    note(seen, `playbook/${name}`, true);
    return viewOf(catalog, seen).next.map((e) => e.key);
  };
  assert.deepEqual(next("bug-fix"), ["playbook/opening-a-pr"]);
  assert.deepEqual(next("investigation"), ["stage/Build"]);
  assert.deepEqual(next("wayfinder"), ["playbook/decomposition", "skill/figure-it-out"]);
});

test("the app's task list shows as steps, moved by advance, done and start, and checked off by the wrap-up", () => {
  const seen = unseen();
  const items = ["Trace", "Build", "Verify", "Ship"].map((content, i) => ({ content, status: i ? "pending" : "in_progress" }));
  planned(seen, PLAN, { items, scope: "first_task" });
  planned(seen, PLAN, { advance: true });
  assert.deepEqual(steps(seen), [["Trace", "completed"], ["Build", "in_progress"], ["Verify", "pending"], ["Ship", "pending"]]);
  planned(seen, PLAN, { done: [2], start: 3 });
  assert.deepEqual(steps(seen), [["Trace", "completed"], ["Build", "completed"], ["Verify", "in_progress"], ["Ship", "pending"]]);
  planned(seen, "mcp__ccd_turn__wrap_up", { recap: "Done." });
  assert.deepEqual(steps(seen), [["Trace", "completed"], ["Build", "completed"], ["Verify", "completed"], ["Ship", "completed"]]);
});

test("after a wrap-up mid-plan, advance goes on from the step that was in progress, as the app's list does", () => {
  const seen = unseen();
  const items = ["Trace", "Build", "Verify", "Ship"].map((content, i) => ({ content, status: i ? "pending" : "in_progress" }));
  planned(seen, PLAN, { items, scope: "first_task" });
  planned(seen, "mcp__ccd_turn__wrap_up", { recap: "Paused for an answer." });
  planned(seen, PLAN, { advance: true });
  assert.deepEqual(steps(seen), [["Trace", "completed"], ["Build", "in_progress"], ["Verify", "pending"], ["Ship", "pending"]]);
});

test("Claude Code's own task tools show as steps after the list", () => {
  const seen = unseen();
  planned(seen, "TaskCreate", { subject: "Alpha step", description: "Alpha step" }, { result: { task: { id: "1", subject: "Alpha step" } }, text: "Task #1 created successfully: Alpha step" });
  planned(seen, "TaskCreate", { subject: "Beta step", description: "Beta step" }, { result: { task: { id: "2", subject: "Beta step" } } });
  planned(seen, "TaskCreate", { subject: "No id", description: "" }, { text: "failed" });
  planned(seen, "TaskUpdate", { taskId: "1", status: "in_progress" }, { result: { success: true, taskId: "1" } });
  planned(seen, "TaskUpdate", { taskId: "2", subject: "Beta, renamed" });
  assert.deepEqual(steps(seen), [["Alpha step", "in_progress"], ["Beta, renamed", "pending"]]);
  planned(seen, "TaskUpdate", { taskId: "2", status: "deleted" });
  planned(seen, "TodoWrite", { todos: [{ content: "One", status: "completed", activeForm: "Doing one" }, { content: "Two", status: "in_progress", activeForm: "Doing two" }] });
  assert.deepEqual(steps(seen), [["One", "completed"], ["Two", "in_progress"], ["Alpha step", "in_progress"]]);
});

test("the view walks the task list, else the playbook's steps, with each subagent under the step it started in", () => {
  const seen = unseen();
  note(seen, "playbook/bug-fix", true);
  spawned(seen, { id: "a0", prompt: "Look around.", description: "Find callers", type: "Explore", model: "claude-haiku-5-5" });
  let view = viewOf(catalog, seen);
  assert.equal(view.steps.length, 4);
  assert.deepEqual([view.steps[0]?.text, view.steps[0]?.status], ["Reproduce it yourself on the real interface", undefined]);
  assert.deepEqual(view.agents.map((a) => a.id), ["a0"]);

  planned(seen, PLAN, { items: [{ content: "Trace", status: "completed" }, { content: "Write the code", status: "in_progress" }] });
  spawned(seen, { id: "a1", prompt: "Switch: feature", description: "Write it", type: "empstack:worker", model: "claude-sonnet-5-5" });
  view = viewOf(catalog, seen);
  assert.deepEqual(view.steps.map((s) => [s.text, s.status, s.agents.map((a) => a.id)]), [["Trace", "completed", []], ["Write the code", "in_progress", ["a1"]]]);
  assert.deepEqual(view.agents.map((a) => a.id), ["a0"]);
});

test("a subagent stays under its step when TaskUpdate renames the step", () => {
  const seen = unseen();
  planned(seen, "TaskCreate", { subject: "Fix it", description: "" }, { result: { task: { id: "1", subject: "Fix it" } } });
  planned(seen, "TaskUpdate", { taskId: "1", status: "in_progress" });
  spawned(seen, { id: "a1", prompt: "Switch: bug-fix", description: "Fix it", type: "empstack:worker", model: "claude-opus-5-5" });
  planned(seen, "TaskUpdate", { taskId: "1", subject: "Fix the parser" });
  const view = viewOf(catalog, seen);
  assert.deepEqual(view.steps.map((s) => [s.text, s.agents.map((a) => a.id)]), [["Fix the parser", ["a1"]]]);
  assert.deepEqual(view.agents, []);
});

test("a subagent shows by the switch its brief names, running ones first", () => {
  const seen = unseen();
  spawned(seen, { id: "a1", prompt: "Read worker.md first.\nGoal: fix it.\n  Switch: `Bug-Fix`.\n", description: "Fix the parser", type: "empstack:worker", model: "claude-sonnet-5-5" });
  spawned(seen, { id: "a2", prompt: "Look around.", description: "Find callers", type: "Explore", model: "claude-haiku-5-5" });
  assert.equal(listedEffort(seen, "a1", "high"), true);
  assert.equal(listedEffort(seen, "gone", "high"), false);
  reported(seen, "a1", "completed");
  const agents = viewOf(catalog, seen).agents;
  assert.deepEqual(agents.map((a) => [a.id, a.status]), [["a2", "running"], ["a1", "completed"]]);
  assert.deepEqual(agents.map(agentLine), ["Find callers · Explore · haiku-5-5", "bug-fix · empstack:worker · sonnet-5-5 high"]);
});

test("a subagent's numbers: the engine's tokens and output, the start its first request measured, the work between, and its calls by tool", () => {
  const seen = unseen();
  spawned(seen, { id: "a1", prompt: "Switch: verifier", description: "Check it", type: "general-purpose", model: "claude-opus-5-5" });
  const [fresh] = viewOf(catalog, seen).agents;
  assert.deepEqual(agentNumbers(fresh), { tokens: 0, start: undefined, work: undefined, out: 0, calls: 0, tools: [] });
  assert.equal(listedUsage(seen, "a1", { tokens: 41_200, out: 2_800 }), true);
  assert.equal(listedUsage(seen, "a1", { tokens: 41_200, out: 2_800 }), false, "the same reading changes nothing");
  assert.equal(listedUsage(seen, "gone", { tokens: 1, out: 1 }), false);
  measuredStart(seen, "a1", 16_300);
  for (const tool of ["Read", "Grep", "Bash", "Read"]) assert.equal(calledTool(seen, "a1", tool), true);
  assert.equal(calledTool(seen, "gone", "Read"), false);
  const [agent] = viewOf(catalog, seen).agents;
  assert.deepEqual(agentNumbers(agent), { tokens: 41_200, start: 16_300, work: 22_100, out: 2_800, calls: 4, tools: [["Read", 2], ["Bash", 1], ["Grep", 1]] });
  assert.equal(agentLine(agent), "verifier · opus-5-5", "general-purpose, the default type, goes unsaid");
});

test("past 1000 subagents or claude -p runs the oldest finished ones go, and the totals still count them", () => {
  const seen = unseen();
  for (let i = 0; i < 1003; i++) {
    spawned(seen, { id: `a${i}`, prompt: "", description: `task ${i}`, type: "Explore", model: "claude-haiku-5-5" });
    listedUsage(seen, `a${i}`, { tokens: 1_000, out: 100 });
    if (i > 0) reported(seen, `a${i}`, "completed");
    ranClaude(seen, { id: `t${i}`, calls: [], description: "", start: 0 });
    Object.assign(seen.runs.get(`t${i}`), { status: "completed", tokens: 10 });
  }
  const view = viewOf(catalog, seen);
  const ids = view.agents.map((a) => a.id);
  assert.equal(ids.length, 1000);
  assert.ok(ids.includes("a0") && ids.includes("a1002") && !ids.includes("a3"), "the running one stays");
  assert.deepEqual(view.agentTally, { count: 1003, tokens: 1_003_000, running: 1 });
  assert.equal(view.runs.length, 1000);
  assert.deepEqual(view.runTally, { count: 1003, tokens: 10_030, running: 0 });
});

test("under a step, a subagent still running and the two newest finished show, and the older ones fold", () => {
  const seen = unseen();
  for (let i = 1; i <= 6; i++) spawned(seen, { id: `a${i}`, prompt: "", description: `task ${i}`, type: "Explore", model: "claude-haiku-5-5" });
  for (const i of [1, 3, 4, 5, 6]) reported(seen, `a${i}`, "completed");
  const { shown, rest } = foldStep(viewOf(catalog, seen).agents);
  assert.deepEqual(shown.map((a) => a.id), ["a2", "a6", "a5"]);
  assert.deepEqual(rest.map((a) => a.id), ["a4", "a3", "a1"]);
});

test("a fresh sidebar replays the conversation's tool uses, with no turn open", () => {
  const seen = unseen();
  const listed = new Map([["a1", { status: "completed", model: "claude-opus-5-5", effort: "xhigh" }]]);
  const agent = (id, line, more = {}) => ({ tool: "Agent", input: { prompt: `Switch: ${line}\n`, description: line, subagent_type: "Explore" }, agentId: id, ...more });
  replay(seen, catalog, [{ role: "assistant", text: "", toolUses: [
    { tool: "Skill", input: { skill: "empstack:empstack" } },
    { tool: "Skill", input: { skill: "other:empstack" } },
    { tool: "Read", input: { file_path: join(dir, "bug-fix.md") } },
    { tool: "Read", input: { file_path: join(root, "README.md") } },
    { tool: PLAN, input: { items: [{ content: "Reproduce it", status: "completed" }, { content: "Fix it", status: "in_progress" }] } },
    agent("a1", "bug-fix"),
    agent("a2", "verifier", { isError: true }),
    agent("a3", "grill", { input: { prompt: "Switch: grill\n", description: "Ask", subagent_type: "Explore", model: "haiku" } }),
    { tool: "Agent", input: { prompt: "Switch: refused\n", description: "Refused", subagent_type: "Explore" }, isError: true },
  ] }], { root, plugin: "empstack", listed });

  const view = viewOf(catalog, seen);
  assert.deepEqual([...seen.session], ["skill/empstack", "playbook/bug-fix"]);
  assert.equal(view.stage?.key, "playbook/bug-fix");
  assert.deepEqual(view.active, []);
  assert.deepEqual(
    view.steps.map((s) => [s.text, s.status, s.agents.map((a) => [a.status, agentLine(a)])]),
    [
      ["Reproduce it", "completed", []],
      ["Fix it", "in_progress", [["completed", "grill · Explore · haiku"], ["failed", "verifier · Explore"], ["completed", "bug-fix · Explore · opus-5-5 xhigh"]]],
    ],
  );
});

test("a replayed TaskCreate takes its id from the stored result", () => {
  const seen = unseen();
  replay(seen, catalog, [{ role: "assistant", text: "", toolUses: [
    { tool: "TaskCreate", input: { subject: "Alpha step", description: "" }, result: { task: { id: "1", subject: "Alpha step" } } },
    { tool: "TaskUpdate", input: { taskId: "1", status: "in_progress" } },
  ] }], { root, plugin: "empstack", listed: new Map() });
  assert.deepEqual(steps(seen), [["Alpha step", "in_progress"]]);
});

test("a replay counts a skill the person ran by typing its command", () => {
  const seen = unseen();
  const typed = (command) => ({ role: "user", text: `<command-message>${command.slice(1)}</command-message>\n<command-name>${command}</command-name>`, toolUses: [] });
  replay(seen, catalog, [typed("/empstack:diagram"), typed("/other:recall"), { role: "assistant", text: "<command-name>/empstack:recall</command-name>", toolUses: [] }], { root, plugin: "empstack", listed: new Map() });
  assert.deepEqual([...seen.session], ["skill/diagram"]);
});

const text = ({ name, value, options, hint, unreadable }) =>
  `${name}: ${unreadable !== undefined ? `${unreadable} → ${value}` : options ? options.map((option) => (option === value ? `[${option}]` : option)).join(" · ") : value}${hint ? ` ${hint}` : ""}`;

const settingRows = (view) => [...view.sidebar, ...view.delegation, ...view.autonomous, ...view.checks, view.adaptive];

test("the view shows the switchboard's settings with every value each takes, then autocompact, then every model switch, the default first", () => {
  const board = parseSwitches(
    "mode: focused\nadaptive autocompact: on\nsidebar: off\nhaiku autocompact: 200k\nopus autocompact: auto\nbug-fix: Sonnet   # writes a bug fix\nfeature: opus xhigh 150K\nexplorer: haiku huge\narena runners: auto, opus\ninterrogate reviewers: auto, auto\nverifier: inherit\npr-review: auto 1M\ndefault: opus medium\n",
  );
  const { sidebar, delegation, sessions, autonomous, checks, adaptive, autocompact, subagent, models, modelsNote, claudeCalls, claudeCallsNote, desktop } = viewOf(catalog, unseen(), board).switches;
  assert.deepEqual(claudeCalls.map(text), ["claude -p: auto"], "a shell claude has a group of its own, with nothing to inherit");
  assert.deepEqual(claudeCallsNote, ["auto: the AI picks per call", "custom: what you write, such as haiku low"]);
  assert.deepEqual(sidebar.map(text), ["sidebar: start · [off]", "sidebar language: [auto] · english · korean"], "the sidebar row shows with no change waiting, so start can be picked");
  assert.deepEqual(delegation.map(text), ["mode: solo · [focused] · balanced · swarm", "subagent approval: on · [off]", "nested subagents: on · [autopilot] · off"]);
  assert.deepEqual(sessions.map(text), ["nested sessions start sessions: allow · [forbid]", "sessions start on any turn: on · [off]"]);
  assert.deepEqual(autonomous.map(text), ["autonomous scope: [goal] · nearby"]);
  assert.deepEqual(checks.map(text), ["prose check: [on] · off", "serial reads: [on] · off", "file collisions: [on] · off", "bug review: [on] · off", "skill security check: [on] · off", "secret masking: [on] · off", "skill pruning: [on] · off", "tool output fold: [on] · off", "system prompt overlay: [on] · off", "memory: on · [off]"]);
  assert.equal(text(adaptive), "adaptive autocompact: [on] · off");
  assert.deepEqual([...delegation, ...sessions, ...autonomous, ...checks, adaptive].filter((row) => row.edit.line !== row.name).map((row) => row.name), [], "each row edits its own line");
  assert.deepEqual(delegation[0].options, SETTING_OPTIONS.mode, "the options come from the parser's own lists");
  // Every model has a row; with this session's size not known yet, one with
  // no line is auto. A seat's own size shows on the seat's row.
  assert.deepEqual(autocompact.map(text), ["haiku: 200k", "sonnet: default", "opus: default", "fable: default"]);
  assert.deepEqual(subagent.map(text), ["worker: default"]);
  assert.deepEqual(autocompact[0].edit, { kind: "autocompact", line: "haiku autocompact", text: "200k" }, "a session size writes the model's line");
  // auto ones too; a value the Agent tool would reject reads as auto, marked unreadable.
  assert.deepEqual(models.map(text), [
    "no switch: opus medium",
    "bug-fix: sonnet",
    "feature: opus xhigh 150k",
    "explorer: haiku huge → auto (unreadable)",
    "arena runners: auto, opus",
    "interrogate reviewers: auto, auto",
    "verifier: inherit",
    "pr-review: auto 1M",
  ]);
  assert.deepEqual(modelsNote, ["auto: the AI picks per call","inherit: the caller's model and effort","custom: what you write, such as haiku low"]);
  assert.deepEqual(desktop.map(text), ["mcp idle: [untouched] · off · 30m · 60m · 2h", "cli update: [on] · off"], "with no mcp idle line the desktop app is untouched");
  const empty = switchesOf(parseSwitches(""));
  assert.deepEqual(empty.claudeCalls.map(text), ["claude -p: auto"]);
  assert.deepEqual(switchesOf(parseSwitches("mode: solo\n")).models.map(text), ["no switch: auto"], "with no line of their own, both are auto");
  assert.deepEqual(viewOf(catalog, unseen()).switches, switchesOf(parseSwitches("")));
  assert.deepEqual([LABELS.English.switches, LABELS.Korean.switches], ["Switches", "스위치"]);
});

const GUESTS = { gpt: { id: "gpt-one", models: ["gpt-one", "gpt-two"] }, gemini: { id: "gemini-helium", models: ["gemini-helium", "gemma-4"] } };
const withGuests = (lines, guests = GUESTS, session = undefined, agents = undefined) => {
  const board = parseSwitches(lines);
  return switchesOf(board, board, session, undefined, undefined, agents, undefined, undefined, undefined, undefined, undefined, guests);
};
const guestRows = (lines, guests) => withGuests(lines, guests).guests;

test("every model the person has gets a row for its size, beside Claude's, and its line is no agent type's", () => {
  const view = withGuests("gpt-two autocompact: 150k\nworker autocompact: 200k\n");
  assert.deepEqual(view.autocompact.map(text), ["haiku: default", "sonnet: default", "opus: default", "fable: default", "gpt-two: 150k"]);
  assert.deepEqual(view.unsized.map(text), ["gpt-one: default", "gemini-helium: default", "gemma-4: default"]);
  const { lists, ...sized } = view.autocompact[4];
  assert.deepEqual(sized, { name: "gpt-two", value: "150k", isClaudeCode: true, edit: { kind: "autocompact", line: "gpt-two autocompact", text: "150k" } });
  assert.deepEqual(lists, { parts: [{ value: "150k", options: ["default", "100k", "150k", "200k", "300k", "500k", "1M"] }], isFree: true });
  assert.ok(withGuests("gpt-two autocompact: 120k\n").autocompact[4].lists.parts[0].options.includes("120k"), "a typed size is listed too");
  assert.deepEqual(view.subagent.map(text), ["worker: 200k"]);
  const session = { model: "opus", size: 150_000, isSessionOnly: false, autocompact: { haiku: "auto", sonnet: "auto", opus: "auto", fable: "auto", "gpt-two": 150_000 } };
  assert.deepEqual(["150k", "200k", "auto"].map((size) => text(withGuests(`gpt-two autocompact: ${size}\n`, GUESTS, session).autocompact[4])), ["gpt-two: 150k", "gpt-two: 200k (next session)", "gpt-two: default (next session)"]);
});

test("an older model of a kind stands in no list, unless it is in use or has a size", () => {
  const guests = { gpt: { id: "gpt-6-luna", models: ["gpt-6-luna", "gpt-5.6-luna", "gpt-5-luna"] } };
  const of = (board) => {
    const view = withGuests(board, guests);
    return [view.autocompact.slice(4).map(text), view.unsized.map(text), view.guests[0].lists.parts[0].options];
  };
  assert.deepEqual(of(""), [[], ["gpt-6-luna: default"], ["auto", "gpt-6-luna"]]);
  assert.deepEqual(of("gpt-5-luna autocompact: 150k\n"), [["gpt-5-luna: 150k"], ["gpt-6-luna: default"], ["auto", "gpt-6-luna"]]);
  assert.deepEqual(of("gpt model: gpt-5.6-luna\n"), [[], ["gpt-6-luna: default", "gpt-5.6-luna: default"], ["auto", "gpt-6-luna", "gpt-5.6-luna"]]);
  assert.deepEqual(withGuests("default: gpt-5-luna\n", guests).models[0].lists.parts[1].options, ["default model", "gpt-6-luna", "gpt-5-luna"]);
});

test("a switch lists every model there is with its effort and size, and a pick keeps the other parts", () => {
  const [row] = withGuests("default: opus high 150k\n").models;
  const { parts } = row.lists;
  assert.deepEqual(parts[0].options, ["auto", "inherit", "haiku", "sonnet", "opus", "fable", "gpt", "gemini"]);
  assert.deepEqual(["gpt", "inherit", "opus"].map((choice) => picked(parts, 0, choice)), ["gpt high 150k", "inherit", "opus high 150k"]);
  assert.deepEqual(parts.map(({ value }) => value), ["opus", "high", "150k"]);
  assert.deepEqual([picked(parts, 1, "default effort"), picked(parts, 2, "default size"), picked(parts, 2, "1M")], ["opus 150k", "opus high", "opus high 1M"]);
  const gpt = withGuests("default: gpt high\n").models[0].lists.parts;
  assert.deepEqual([gpt[1].value, gpt[1].options], ["default model", ["default model", "gpt-one", "gpt-two"]]);
  assert.deepEqual([picked(gpt, 1, "gpt-two"), picked(gpt, 2, "low"), picked(gpt, 0, "sonnet")], ["gpt-two high", "gpt low", "sonnet high"]);
  const named = withGuests("default: gpt-two high\n").models[0].lists.parts;
  assert.deepEqual(named.map(({ value }) => value), ["gpt", "gpt-two", "high", "default size"]);
  assert.deepEqual([picked(named, 1, "gpt-one"), picked(named, 1, "default model"), picked(named, 2, "low"), picked(named, 0, "gemini")], ["gpt-one high", "gpt high", "gpt-two low", "gemini high"]);
  const auto = withGuests("default: auto\n").models[0].lists.parts;
  assert.deepEqual([auto.length, picked(auto, 0, "sonnet")], [1, "sonnet"], "auto takes no effort or size");
  const view = withGuests("claude -p: opus high\narena runners: opus, gpt-one\n");
  assert.equal(view.claudeCalls[0].lists.parts[0].options.includes("inherit"), false, "a shell claude inherits nothing");
  assert.equal(view.models.find(({ name }) => name === "arena runners").lists, undefined, "a pick would drop a panel's other seats");
});

test("a company whose models the person has gets a row for the model its name means, and Claude's takeover one for all", () => {
  const rows = guestRows("", { gpt: GUESTS.gpt });
  assert.deepEqual(rows.map(text), ["gpt model: auto (gpt-one)", "claude fallback: [on] · off"]);
  assert.deepEqual(rows[0].lists.parts[0].options, ["auto", "gpt-one", "gpt-two"]);
  assert.deepEqual(rows.map((row) => row.edit), [{ kind: "guest", line: "gpt model", text: "auto" }, { kind: "option", line: "claude fallback" }]);
  assert.deepEqual(guestRows("gpt model: gpt-two\n", { gpt: GUESTS.gpt }).map(text)[0], "gpt model: gpt-two");
});

test("who draws is chosen among the image models there are, and has no row where there are none", () => {
  const draws = { gpt: { ...GUESTS.gpt, images: ["gpt"] }, gemini: { ...GUESTS.gemini, images: ["gemini-nano-banana-3"] } };
  const row = guestRows("image model: gpt\n", draws).find(({ name }) => name === "image model");
  assert.deepEqual([row.value, row.lists.parts[0].options, row.edit.kind], ["gpt", ["auto", "off", "gpt", "gemini-nano-banana-3"], "image"]);
  assert.equal(guestRows("", GUESTS).some(({ name }) => name === "image model"), false);
});

test("with no such company here there are no rows, but for one a line names", () => {
  assert.deepEqual(guestRows("claude fallback: off\n", {}), []);
  assert.deepEqual(guestRows("gemini model: gpt-one\n", {}).map(text), ["gemini model: gpt-one → auto (unreadable)", "claude fallback: [on] · off"]);
});

test("the Switches sub-headings, notes and the default row speak the sidebar's language", () => {
  const korean = switchesOf(parseSwitches(""), undefined, undefined, LABELS.Korean);
  assert.deepEqual(korean.models.map(text), ["스위치 없음: auto"]);
  assert.deepEqual(korean.desktop.map(text), ["mcp idle: [손대지 않음] · off · 30m · 60m · 2h", "cli update: [on] · off"]);
  const headings = (labels) => [labels.delegationName, labels.sessionsName, labels.autonomousName, labels.checksName, labels.autocompactName, labels.builtinSizes, labels.agentSizes, labels.modelsName, labels.desktopName];
  assert.deepEqual(headings(LABELS.English), ["subagent delegation", "nested sessions", "autonomous runs", "empstack specials", "autocompact", "sessions · built-in subagents", "by subagent type", "model · effort", "Claude desktop app"]);
  assert.deepEqual(headings(LABELS.Korean), ["서브에이전트 위임", "중첩 세션", "무인 실행", "empstack specials", "autocompact", "세션 · 기본 서브에이전트", "서브에이전트 종류별", "모델 · 추론 강도", "Claude 데스크톱 앱"]);
});

test("a setting, seat or mcp idle value that does not read shows as written, with what it counts as, marked unreadable", () => {
  const board = parseSwitches("mode: turbo\nsidebar: hidden\nfeature: opus 높게\ndefault: sonnet hi\nmcp idle: soon\n");
  const view = switchesOf(board, board, undefined, LABELS.Korean);
  assert.deepEqual(settingRows(view).filter((row) => row.unreadable !== undefined).map(text), [
    "sidebar: hidden → start (읽을 수 없음)",
    "mode: turbo → balanced (읽을 수 없음)",
  ]);
  assert.deepEqual(view.models.map(text), ["스위치 없음: sonnet hi → auto (읽을 수 없음)", "feature: opus 높게 → auto (읽을 수 없음)"]);
  assert.deepEqual(view.desktop.map(text), ["mcp idle: soon → 손대지 않음 (읽을 수 없음)", "cli update: [on] · off"]);
});

test("a model's size that does not read shows as written beside the size in force, marked unreadable, for GPT and Gemini too", () => {
  const board = parseSwitches("opus autocompact: 80k\ngpt-two autocompact: 20만\n");
  const { autocompact } = switchesOf(board, board, SESSION, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, GUESTS);
  assert.deepEqual(autocompact.filter((row) => row.unreadable !== undefined).map(text), ["opus: 80k → 300k (unreadable)", "gpt-two: 20만 → default (unreadable)"]);
});

test("the mcp idle row: the value set, one outside the offered list among them, keep, and a restart hint once a config changed", () => {
  const rows = (line, changed) => switchesOf(parseSwitches(line), undefined, undefined, undefined, changed).desktop.map(text);
  assert.deepEqual(rows("mcp idle: 60m\n"), ["mcp idle: untouched · off · 30m · [60m] · 2h", "cli update: [on] · off"]);
  assert.deepEqual(rows("mcp idle: 90\nmcp idle keep: a, b\n", true), [
    "mcp idle: untouched · off · 30m · 60m · 2h · [90m] (restart the desktop app)",
    "mcp idle keep: a, b",
    "cli update: [on] · off",
  ]);
  assert.deepEqual(rows("mcp idle: off\n"), ["mcp idle: untouched · [off] · 30m · 60m · 2h", "cli update: [on] · off"]);
});

const SESSION = { model: "claude-opus-5-5[1m]", size: 300_000, isSessionOnly: false, autocompact: { haiku: 200_000, sonnet: "auto", opus: 300_000, fable: "auto" } };

test("this session's row shows its size alone, and a size that moved since it started waits for the next session", () => {
  const board = parseSwitches("haiku autocompact: 150k\nsonnet autocompact: auto\nopus autocompact: 300k\nfable window: 400k\n");
  const view = switchesOf(board, board, SESSION);
  assert.equal(text(view.thisSession), "this session: 300k");
  assert.deepEqual(view.thisSession.edit, { kind: "session", line: "", text: "300k" }, "no model rides on the row");
  assert.deepEqual(view.autocompact.map(text), ["haiku: 150k (next session)", "sonnet: default", "opus: 300k", "fable: 400k (next session)"]);
  const own = { ...SESSION, model: "claude-mystery-1", size: 1_000_000, isSessionOnly: true };
  assert.equal(text(switchesOf(parseSwitches(""), undefined, own, LABELS.Korean).thisSession), "이 세션: 1M");
  // A model with no line shows the size this session started with.
  assert.deepEqual(switchesOf(parseSwitches(""), undefined, SESSION).autocompact.map(text), ["haiku: 200k", "sonnet: default", "opus: 300k", "fable: default"]);
  assert.deepEqual(switchesOf(parseSwitches(""), undefined, SESSION, LABELS.Korean).autocompact.map(text), ["haiku: 200k", "sonnet: 기본값", "opus: 300k", "fable: 기본값"], "default speaks the sidebar's language");
});

test("each agent type the module can copy has a row, then any other a line names, at its line's size, else default", () => {
  const board = parseSwitches("worker autocompact: 150k\naaa-agent autocompact: 120k\nghost autocompact: 200k\nbroken autocompact: 90k\n");
  const { subagent } = switchesOf(board, board, undefined, LABELS.Korean, false, ["worker", "AAA-agent", "reviewer"]);
  assert.deepEqual(subagent.map(text), [
    "worker: 150k",
    "AAA-agent: 120k",
    "reviewer: 기본값",
    "ghost: 200k",
    "broken: 90k → 기본값 (읽을 수 없음)",
  ]);
  assert.deepEqual(subagent[1].edit, { kind: "subagent", line: "AAA-agent autocompact", text: "120k" }, "the line is written with the type's own name");
  // A type a line names with no file of its own, a built-in or a typo, has no copy, so its size never applies.
  assert.deepEqual(subagent.map((row) => row.problem), [undefined, undefined, undefined, "크기 적용 안 됨, 에이전트 파일 없음", "크기 적용 안 됨, 에이전트 파일 없음"]);
  const builtin = parseSwitches("Explore autocompact: 200k\n");
  assert.deepEqual(switchesOf(builtin, builtin).subagent.map((row) => [row.name, row.problem]), [["worker", undefined], ["explore", "size not applied, no agent file"]]);
  // The adaptive autocompact setting reads like `<type> autocompact` but is no agent type, even when its value does not read.
  const adaptive = parseSwitches("adaptive autocompact: 200k\n");
  assert.deepEqual(switchesOf(adaptive, adaptive).subagent.map((row) => row.name), ["worker"]);
  // A type whose file has a field that does not read, or whose copy the engine refused, says why its size does not apply.
  const why = new Map([["reviewer", { unreadable: ["tools", "maxTurns"] }], ["AAA-agent", { refused: "bad tools" }]]);
  const uncopied = switchesOf(board, board, undefined, LABELS.Korean, false, ["worker", "AAA-agent", "reviewer"], why).subagent;
  assert.deepEqual(uncopied.map((row) => row.problem), [
    undefined,
    "크기 적용 안 됨, 거부됨: bad tools",
    "크기 적용 안 됨, 읽을 수 없음: tools, maxTurns",
    "크기 적용 안 됨, 에이전트 파일 없음",
    "크기 적용 안 됨, 에이전트 파일 없음",
  ]);
});

test("a leftover `workflow:`, `auto prune:` or `adaptive prune:` line leaves the pane as it is: no row, no unreadable mark", () => {
  const rows = (board) => settingRows(switchesOf(parseSwitches(board))).map((row) => row.name);
  for (const line of ["workflow: guided", "workflow: lite", "workflow: turbo", "auto prune: on", "auto prune: off", "adaptive prune: on", "adaptive prune: off"]) {
    assert.deepEqual(rows(`${line}\n`), rows(""), line);
    assert.equal(parseSwitches(`${line}\n`).unreadable.size, 0, line);
    assert.ok(!rows(`${line}\n`).includes(line.split(":")[0]), line);
  }
});

test("sidebar, adaptive autocompact, skill pruning and system prompt overlay, read only at session start, are marked when the file has moved on since", () => {
  const started = parseSwitches("sidebar: off\nadaptive autocompact: on\nmode: solo\n");
  const now = parseSwitches("sidebar: on\nadaptive autocompact: on\nmode: swarm\n");
  const marked = (view) => settingRows(view).filter((row) => row.hint).map(text);
  assert.deepEqual(marked(switchesOf(now, started)), ["sidebar: [start] · off (next session)"], "mode applies at once, and adaptive autocompact did not change");
  assert.deepEqual(marked(switchesOf(parseSwitches("adaptive autocompact: off\n"), started)), ["sidebar: [start] · off (next session)", "adaptive autocompact: on · [off] (next session)"]);
  assert.deepEqual(marked(switchesOf(parseSwitches("sidebar: off\nskill pruning: off\n"), started)), ["skill pruning: on · [off] (next session)"]);
  assert.deepEqual(marked(switchesOf(parseSwitches("sidebar: off\nsystem prompt overlay: off\n"), started)), ["system prompt overlay: on · [off] (next session)"]);
  assert.deepEqual(marked(switchesOf(now)), [], "with no start given, nothing waits");
  assert.equal(settingRows(switchesOf(now))[0].name, "sidebar", "sidebar comes first");
  assert.deepEqual(marked(viewOf(catalog, unseen(), now, started, undefined, LABELS.Korean).switches), ["sidebar: [start] · off (다음 세션)"]);
  assert.deepEqual(marked(switchesOf(parseSwitches("pane: on\nadaptive autocompact: on\n"), started)), ["sidebar: [start] · off (next session)"], "a legacy pane line reads as sidebar");
});

test("the sidebar speaks the language empstack's settings name", () => {
  const reply = '{"language":"한국어"}';
  assert.equal(labelsFor("auto", undefined, '{"language":"Korean"}').Build, "구현");
  assert.equal(labelsFor("auto", undefined, reply), LABELS.Korean, "with no language set in Claude Code, the reply check's");
  for (const other of ['{"language":"Japanese"}', "not json", undefined]) assert.equal(labelsFor("auto", undefined, other), LABELS.English);
  for (const korean of ["korean", "Korean", "한국어", "ko", "ko-KR", "Korean (formal)"]) assert.equal(labelsFor("auto", korean, undefined), LABELS.Korean, korean);
  for (const other of ["english", "kotlin", "日本語"]) assert.equal(labelsFor("auto", other, reply), LABELS.English, other);
  assert.equal(labelsFor("korean", "english", undefined), LABELS.Korean);
  assert.equal(labelsFor("english", "korean", reply), LABELS.English);
});

test("the prompt cache rows show Claude Code's time for sessions and for subagents, and none before it is read", () => {
  const board = parseSwitches("");
  assert.deepEqual(switchesOf(board).cache, []);
  const rows = switchesOf(board, board, undefined, LABELS.English, false, ["worker"], new Map(), { main: "5m", sub: "1h" }).cache;
  assert.deepEqual(rows.map((row) => [row.name, row.value]), [["sessions", "5m"], ["subagents", "1h"]]);
});

const at = (hour, minute, second = 0) => new Date(2026, 11, 15, hour, minute, second).getTime();
const NOTICE = (toolUse, status, task = "b56n1t3ys") =>
  `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${toolUse}</tool-use-id>\n<output-file>C:\\t\\${task}.output</output-file>\n<status>${status}</status>\n<summary>Background command "probe" ${status}</summary>\n</task-notification>`;

test("a shell call that starts claude is a run with its models and efforts, start, state and time taken, running ones first", () => {
  const seen = unseen();
  ranClaude(seen, { id: "t1", calls: [{ model: "haiku", effort: "low" }], description: "Haiku probe", start: at(14, 32) });
  ranClaude(seen, { id: "t2", calls: [{ model: "claude-sonnet-5-5", effort: "high" }, { model: "$m", effort: "low" }, { model: "haiku" }, {}], description: "", start: at(14, 40) });
  let runs = viewOf(catalog, seen).runs;
  assert.deepEqual(runs.map((run) => [run.id, run.status, run.description]), [["t2", "running", ""], ["t1", "running", "Haiku probe"]]);
  assert.equal(runLine(runs[0], at(14, 40, 9)), "sonnet-5-5 high, $m low, haiku, default · 14:40 · 9s");
  assert.equal(runLine(runs[0], at(14, 40, 9), LABELS.Korean), "sonnet-5-5 high, $m low, haiku, 기본값 · 14:40 · 9s");

  answered(seen, "t1", { result: { stdout: "OK", stderr: "", interrupted: false } }, at(14, 33, 5));
  answered(seen, "gone", { result: {} }, at(14, 34));
  runs = viewOf(catalog, seen).runs;
  assert.deepEqual(runs.map((run) => [run.id, run.status]), [["t2", "running"], ["t1", "completed"]]);
  assert.equal(runLine(runs[1], at(20, 0)), "haiku low · 14:32 · 1m 05s", "an ended run keeps the time it took");

  answered(seen, "t2", { isError: true, result: "Exit code 1" }, at(16, 2));
  assert.deepEqual(viewOf(catalog, seen).runs.map((run) => [run.id, run.status, runLine(run, at(20, 0))]), [
    ["t2", "failed", "sonnet-5-5 high, $m low, haiku, default · 14:40 · 1h 22m"],
    ["t1", "completed", "haiku low · 14:32 · 1m 05s"],
  ]);
  answered(seen, "t1", { isError: true }, at(18, 0));
  assert.equal(runLine(viewOf(catalog, seen).runs[1], at(20, 0)), "haiku low · 14:32 · 1m 05s", "a run that ended stays as it ended");
  ranClaude(seen, { id: "t3", calls: [{ model: "haiku", effort: "low" }], description: "", start: at(17, 0) });
  answered(seen, "t3", { deny: "refused" }, at(17, 0, 1));
  ranClaude(seen, { id: "t4", calls: [{ model: "haiku", effort: "low" }], description: "", start: at(17, 1) });
  answered(seen, "t4", { result: { stdout: "", stderr: "", interrupted: true } }, at(17, 2));
  assert.deepEqual(viewOf(catalog, seen).runs.slice(0, 2).map((run) => [run.id, run.status]), [["t4", "stopped"], ["t3", "failed"]]);
});

test("a started run's record joins the run whose command named its session, then its prompt, then a call that gave none, else is a run of its own", () => {
  const seen = unseen();
  const record = (session, prompt, start, end) => ({ session, prompt, start, end, model: "claude-haiku-4-5", transcript: `/p/${session}.jsonl` });
  ranClaude(seen, { id: "named", calls: [{ model: "haiku" }], description: "", start: at(9, 0), session: "s-named" });
  ranClaude(seen, { id: "prompted", calls: [{ model: "haiku" }], description: "", start: at(9, 0), prompt: "x".repeat(300) });
  ranClaude(seen, { id: "loop", calls: [{ model: "haiku" }, { model: "haiku" }], description: "", start: at(9, 0) });
  ranClaude(seen, { id: "earlier", calls: [{ model: "haiku" }], description: "", start: at(8, 0), prompt: "Reply OK" });
  answered(seen, "earlier", { result: {} }, at(8, 1));

  assert.equal(childRan(seen, record("s-named", "anything", at(9, 0, 1), at(9, 1))), true);
  assert.equal(childRan(seen, record("s-long", "x".repeat(200), at(9, 0, 1))), true);
  assert.equal(childRan(seen, record("s-loop-1", "a", at(9, 0, 2), at(9, 0, 30))), true);
  assert.equal(childRan(seen, record("s-loop-2", "b", at(9, 0, 31))), true);
  assert.equal(childRan(seen, record("s-ok", "Reply OK", at(9, 2))), true, "a run that ended before the child began is not its run");
  assert.equal(childRan(seen, record("s-ok", "Reply OK", at(9, 2))), false, "a record read again changes nothing");
  const runs = () => Object.fromEntries([...seen.runs.values()].map((run) => [run.id, [run.session, run.status, run.end]]));
  assert.deepEqual(runs(), {
    named: ["s-named", "completed", at(9, 1)],
    prompted: ["s-long", "running", undefined],
    loop: ["s-loop-1", "running", undefined],
    earlier: [undefined, "completed", at(8, 1)],
    "child:s-loop-2": ["s-loop-2", "running", undefined],
    "child:s-ok": ["s-ok", "running", undefined],
  });
  const own = seen.runs.get("child:s-ok");
  assert.deepEqual([own.calls, own.description, own.transcript], [[{ model: "claude-haiku-4-5" }], "Reply OK", "/p/s-ok.jsonl"]);

  assert.equal(childrenStopped(seen, at(9, 5)), true, "with no shell call left, a child with no end has stopped");
  assert.deepEqual([runs()["child:s-ok"], runs().prompted], [["s-ok", "stopped", at(9, 5)], ["s-long", "running", undefined]]);
  childRan(seen, record("s-ok", "Reply OK", at(9, 2), at(9, 3)));
  assert.deepEqual(runs()["child:s-ok"], ["s-ok", "completed", at(9, 3)], "an end the record gives later replaces the guessed one");
});

test("a run sent to the background runs until its task's notification ends it as completed, failed or stopped", () => {
  const seen = unseen();
  for (const id of ["b1", "b2", "b3", "b4"]) {
    ranClaude(seen, { id, calls: [{ model: "haiku", effort: "low" }], description: "", start: at(10, 0) });
    answered(seen, id, { result: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: `task-${id}` } }, at(10, 0, 1));
  }
  const states = () => Object.fromEntries(viewOf(catalog, seen).runs.map((run) => [run.id, run.status]));
  const running = { b1: "running", b2: "running", b3: "running", b4: "running" };
  assert.deepEqual(states(), running);
  const waits = "<task-notification>\n<task-id>task-b1</task-id>\n<summary>Background command \"probe\" appears to be waiting for interactive input</summary>\n</task-notification>";
  assert.equal(notified(seen, waits, at(10, 1)), false, "a notice with no status ends nothing");
  assert.deepEqual(states(), running);
  assert.equal(notified(seen, "a person's prompt", at(10, 1)), false);
  assert.equal(notified(seen, NOTICE("toolu_other", "completed"), at(10, 1)), false);
  assert.equal(notified(seen, `${NOTICE("b1", "completed")}\n${NOTICE("b2", "failed")}`, at(10, 2, 30)), true);
  assert.equal(notified(seen, "<task-notification>\n<task-id>task-b3</task-id>\n<status>killed</status>\n</task-notification>", at(10, 3)), true);
  assert.equal(notified(seen, NOTICE("b4", "stopped"), at(10, 3)), true);
  assert.deepEqual(states(), { b1: "completed", b2: "failed", b3: "stopped", b4: "stopped" });
  assert.equal(runLine(viewOf(catalog, seen).runs.find((run) => run.id === "b1"), at(12, 0)), "haiku low · 10:00 · 2m 30s");
  assert.equal(notified(seen, NOTICE("b1", "failed"), at(11, 0)), false, "a run that ended stays as it ended");
});

test("past 1000 runs the oldest ended one goes, else the oldest", () => {
  const seen = unseen();
  for (let i = 0; i < 1000; i++) ranClaude(seen, { id: `r${i}`, calls: [{ model: "haiku", effort: "low" }], description: "", start: at(9, i) });
  answered(seen, "r5", { result: {} }, at(9, 30));
  ranClaude(seen, { id: "r1000", calls: [{ model: "haiku", effort: "low" }], description: "", start: at(9, 40) });
  ranClaude(seen, { id: "r1001", calls: [{ model: "haiku", effort: "low" }], description: "", start: at(9, 41) });
  const ids = viewOf(catalog, seen).runs.map((run) => run.id);
  assert.equal(ids.length, 1000);
  assert.deepEqual(["r0", "r5"].filter((id) => ids.includes(id)), []);
});

test("skill pruning carries its session count as a number field, and a changed count waits for the next session", () => {
  const pruningRow = (board, started) => switchesOf(parseSwitches(board), started && parseSwitches(started)).checks.find((r) => r.name === "skill pruning");
  assert.deepEqual(pruningRow("skill pruning sessions: 8").extra, { value: "8", edit: { kind: "pruningSessions", line: "skill pruning sessions", text: "8" } });
  assert.equal(pruningRow("").extra.value, "20");
  assert.equal(pruningRow("skill pruning sessions: 8", "").hint, LABELS.English.nextSession);
  assert.equal(pruningRow("skill pruning sessions: 8").hint, undefined);
});

test("the skill security check row holds its model and effort, and a pick changes one and keeps the other", () => {
  const row = switchesOf(parseSwitches("skill security check: off sonnet high")).checks.find((r) => r.name === "skill security check");
  assert.deepEqual([row.value, row.extra.value, row.lists.parts.map((p) => p.value), row.lists.isFree], ["off", "sonnet high", ["sonnet", "high"], undefined]);
  assert.deepEqual([picked(row.lists.parts, 0, "opus"), picked(row.lists.parts, 1, "low")], ["opus high", "sonnet low"]);
});


test("the system prompt overlay row shows only on and off, with a warning while it is on but not working", () => {
  const on = parseSwitches("system prompt overlay: on\n");
  const row = (board, health, labels) => switchesOf(board, board, undefined, labels, undefined, undefined, undefined, undefined, undefined, undefined, health).checks.find((r) => r.name === "system prompt overlay");
  assert.equal(row(on, undefined).extra, undefined, "working, or no request yet");
  assert.deepEqual(row(on, "refused").extra, { value: "stopped: request refused", isWarning: true });
  assert.deepEqual(row(on, "weak").extra, { value: "barely applies here", isWarning: true });
  assert.deepEqual(row(on, "refused", LABELS.Korean).extra, { value: "멈춤(요청 거부됨)", isWarning: true });
  assert.deepEqual(row(on, "weak", LABELS.Korean).extra, { value: "여기선 거의 안 먹힘", isWarning: true });
  assert.equal(row(parseSwitches("system prompt overlay: off\n"), "weak").extra, undefined, "off says nothing more");
});

test("a GPT limit's row gives its use and when it starts over; two windows give their lengths, and one that has started over is gone", () => {
  const now = new Date(2027, 0, 5, 9, 0).getTime();
  const at = (...date) => new Date(...date).getTime() / 1000;
  const month = { usedPercent: 5, windowDurationMins: 43_200, resetsAt: at(2027, 0, 19, 16, 10) };
  const texts = (limits, labels) => limitRows(limits, now, labels).map(({ name, value }) => `${name}  ${value}`);
  assert.deepEqual(texts([month], LABELS.Korean), ["GPT 한도  5% · 1월 19일 초기화"]);
  assert.deepEqual(texts([month], LABELS.English), ["GPT limit  5% · resets Jan 19"]);
  const hours = { usedPercent: 81.6, windowDurationMins: 300, resetsAt: at(2027, 0, 5, 13, 5) };
  const week = { usedPercent: 100, windowDurationMins: 10_080, resetsAt: at(2027, 0, 9) };
  assert.deepEqual(texts([hours, week], LABELS.Korean), ["GPT 한도 5시간  82% · 13:05 초기화", "GPT 한도 7일  100% · 1월 9일 초기화"]);
  assert.deepEqual(limitRows([month, hours, week], now, LABELS.English).map(({ level }) => level), ["low", "near", "full"]);
  assert.deepEqual(texts([{ ...hours, resetsAt: at(2027, 0, 5, 8, 59) }, week], LABELS.English), ["GPT limit  100% · resets Jan 9"]);
  // Claude Code can tell one of the plan's windows alone, so each says which it is.
  assert.deepEqual(limitRows([{ ...week, resetsAt: null }], now, LABELS.Korean, LABELS.Korean.claudeLimit).map(({ name }) => name), ["Claude 한도 7일"]);
  assert.deepEqual(texts([{ usedPercent: 7, windowDurationMins: null, resetsAt: null }], LABELS.English), ["GPT limit  7%"]);
});

test("a limit that starts over within a day says the hour, past midnight too, and a later one the date", () => {
  const now = new Date(2026, 11, 24, 22, 30).getTime();
  const at = (...date) => new Date(...date).toISOString();
  const values = (windows) => limitRows(claudeLimits(windows), now, LABELS.Korean, LABELS.Korean.claudeLimit).map(({ value }) => value);
  assert.deepEqual(values([{ kind: "five_hour", percentUsed: 81, resetsAt: at(2026, 11, 25, 2, 0) }, { kind: "seven_day", percentUsed: 40, resetsAt: at(2026, 11, 26, 9, 0) }]), ["81% · 02:00 초기화", "40% · 12월 26일 초기화"]);
});

test("a Claude limit of one model or budget says whose it is", () => {
  const names = (labels, ...kinds) => limitRows(claudeLimits(kinds.map((kind) => ({ kind, percentUsed: 1 }))), 0, labels, labels.claudeLimit).map(({ name }) => name);
  assert.deepEqual(names(LABELS.Korean, "five_hour", "seven_day", "seven_day_opus", "spend_limit"), ["Claude 한도 5시간", "Claude 한도 7일", "Claude 한도 7일 opus", "Claude 한도 spend"]);
  assert.deepEqual(names(LABELS.English, "seven_day_overage_included", "overage"), ["Claude limit 7d overage included", "Claude limit overage"]);
});
