import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NEXT, nextLine } from "../lib/stages.mjs";
import {
  LABELS,
  agentLine,
  catalogOf,
  labelsFor,
  listedEffort,
  newTurn,
  note,
  outlineOf,
  planned,
  readKey,
  replay,
  reported,
  skillKey,
  spawned,
  unseen,
  viewOf,
} from "../panel.ts";

const root = join(import.meta.dirname, "..", "..");
const dir = join(root, "skills", "empstack", "playbooks");
const playbooks = new Map(readdirSync(dir).map((f) => [f.replace(/\.md$/, ""), readFileSync(join(dir, f), "utf8")]));
const skills = readdirSync(join(root, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const catalog = catalogOf(readFileSync(join(root, "skills", "empstack", "SKILL.md"), "utf8"), skills, playbooks);
const groupOf = (view, key) => view.groups.find((g) => g.entries.some((x) => x.entry.key === key))?.group;
const PLAN = "mcp__ccd_turn__update_plan";
const steps = (seen) => viewOf(catalog, seen).steps.map((s) => [s.text, s.status]);

test("the pane lists every playbook under its stage by its title, and every skill once", () => {
  const view = viewOf(catalog, unseen());
  assert.equal(view.groups.flatMap((g) => g.entries).length, playbooks.size + skills.length);
  assert.equal(groupOf(view, "playbook/bug-fix"), "Build");
  assert.equal(groupOf(view, "playbook/opening-a-pr"), "Ship");
  assert.equal(catalog.get("playbook/opening-a-pr")?.name, "Opening a PR");
  assert.equal(groupOf(view, "skill/principle-laziness-protocol"), "Principles");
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
  note(seen, "playbook/interview", true);
  note(seen, "playbook/feature", true);
  // A subagent's read is in the turn, but leaves the stage and the flow alone.
  note(seen, "playbook/shipping", false);
  note(seen, "playbook/feature", true);
  note(seen, "skill/not-a-skill", true);
  let view = viewOf(catalog, seen);
  assert.deepEqual([view.stage?.group, view.stage?.name], ["Build", "Feature"]);
  assert.deepEqual(view.flow.map((e) => e.name), ["Interview", "Feature"]);
  assert.deepEqual(view.active.map((e) => e.name), ["empstack", "Interview", "Feature", "Shipping"]);

  assert.equal(newTurn(seen), true);
  assert.equal(newTurn(seen), false);
  note(seen, "skill/unslop", true);
  view = viewOf(catalog, seen);
  assert.equal(view.stage?.name, "Feature");
  assert.deepEqual(view.active.map((e) => e.name), ["unslop"]);
  const marks = new Map(view.groups.flatMap((g) => g.entries.map((x) => [x.entry.key, x.mark])));
  assert.deepEqual(["skill/unslop", "playbook/feature", "skill/grill"].map((k) => marks.get(k)), ["active", "used", "idle"]);
});

test("a playbook's steps are its first numbered list, each cut to its lead", () => {
  const outline = (name) => outlineOf(playbooks.get(name));
  assert.equal(outline("feature").steps.length, 8);
  assert.deepEqual(outline("feature").steps.slice(0, 2), ["Trace the affected subsystem", "architect for the shape"]);
  assert.equal(outline("shipping").steps[0], "Resolve the forge, then verify each PR independently before it lands");
  // A template's list and a second procedure are not steps.
  assert.equal(outline("decomposition").steps.length, 9);
  assert.deepEqual([outline("wayfinder").steps.length, outline("wayfinder").steps[0]], [6, "Name the goal"]);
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
  assert.deepEqual(next("feature"), ["playbook/opening-a-pr"]);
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

test("Claude Code's own task tools show as steps after the list", () => {
  const seen = unseen();
  // The inputs and results a headless session gave the tool.call hook.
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
  note(seen, "playbook/feature", true);
  spawned(seen, { id: "a0", prompt: "Look around.", description: "Find callers", type: "Explore", model: "claude-haiku-5-5" });
  let view = viewOf(catalog, seen);
  assert.equal(view.steps.length, 8);
  assert.deepEqual([view.steps[0]?.text, view.steps[0]?.status], ["Trace the affected subsystem", undefined]);
  assert.deepEqual(view.agents.map((a) => a.id), ["a0"]);

  planned(seen, PLAN, { items: [{ content: "Trace", status: "completed" }, { content: "Write the code", status: "in_progress" }] });
  spawned(seen, { id: "a1", prompt: "Switch: feature", description: "Write it", type: "empstack:poteto-agent", model: "claude-sonnet-5-5" });
  view = viewOf(catalog, seen);
  assert.deepEqual(view.steps.map((s) => [s.text, s.status, s.agents.map((a) => a.id)]), [["Trace", "completed", []], ["Write the code", "in_progress", ["a1"]]]);
  assert.deepEqual(view.agents.map((a) => a.id), ["a0"]);
});

test("a subagent stays under its step when TaskUpdate renames the step", () => {
  const seen = unseen();
  planned(seen, "TaskCreate", { subject: "Fix it", description: "" }, { result: { task: { id: "1", subject: "Fix it" } } });
  planned(seen, "TaskUpdate", { taskId: "1", status: "in_progress" });
  spawned(seen, { id: "a1", prompt: "Switch: bug-fix", description: "Fix it", type: "empstack:poteto-agent", model: "claude-opus-5-5" });
  planned(seen, "TaskUpdate", { taskId: "1", subject: "Fix the parser" });
  const view = viewOf(catalog, seen);
  assert.deepEqual(view.steps.map((s) => [s.text, s.agents.map((a) => a.id)]), [["Fix the parser", ["a1"]]]);
  assert.deepEqual(view.agents, []);
});

test("a subagent shows by the switch its brief names, running ones first", () => {
  const seen = unseen();
  spawned(seen, { id: "a1", prompt: "Read worker.md first.\nGoal: fix it.\n  Switch: `Bug-Fix`.\n", description: "Fix the parser", type: "empstack:poteto-agent", model: "claude-sonnet-5-5" });
  spawned(seen, { id: "a2", prompt: "Look around.", description: "Find callers", type: "Explore", model: "claude-haiku-5-5" });
  assert.equal(listedEffort(seen, "a1", "high"), true);
  assert.equal(listedEffort(seen, "gone", "high"), false);
  reported(seen, "a1", "completed");
  const agents = viewOf(catalog, seen).agents;
  assert.deepEqual(agents.map((a) => [a.id, a.status]), [["a2", "running"], ["a1", "completed"]]);
  assert.deepEqual(agents.map(agentLine), ["Find callers · Explore · haiku-5-5", "bug-fix · empstack:poteto-agent · sonnet-5-5 high"]);
});

test("the pane keeps the last 20 subagents, dropping finished ones first", () => {
  const seen = unseen();
  for (let i = 0; i < 25; i++) {
    spawned(seen, { id: `a${i}`, prompt: "", description: `task ${i}`, type: "Explore", model: "claude-haiku-5-5" });
    if (i > 0) reported(seen, `a${i}`, "completed");
  }
  const ids = viewOf(catalog, seen).agents.map((a) => a.id);
  assert.equal(ids.length, 20);
  assert.equal(ids[0], "a0");
  assert.ok(ids.includes("a24") && !ids.includes("a1"));
});

test("a fresh pane replays the conversation's tool uses, with no turn open", () => {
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
  replay(seen, catalog, [typed("/empstack:ketchup"), typed("/other:recall"), { role: "assistant", text: "<command-name>/empstack:recall</command-name>", toolUses: [] }], { root, plugin: "empstack", listed: new Map() });
  assert.deepEqual([...seen.session], ["skill/ketchup"]);
});

test("the pane speaks the language empstack's settings name", () => {
  assert.equal(labelsFor('{"language":"Korean"}').Build, "구현");
  assert.equal(labelsFor('{"language":"한국어"}'), LABELS.Korean);
  assert.equal(labelsFor('{"language":"Japanese"}'), LABELS.English);
  assert.equal(labelsFor("not json"), LABELS.English);
  assert.equal(labelsFor(undefined), LABELS.English);
});
