import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LABELS, agentLine, catalogOf, labelsFor, listedEffort, newTurn, note, readKey, reported, skillKey, spawned, unseen, viewOf } from "../panel.ts";

const root = join(import.meta.dirname, "..", "..");
const skills = readdirSync(join(root, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const catalog = catalogOf(readFileSync(join(root, "skills", "empstack", "SKILL.md"), "utf8"), skills);
const groupOf = (view, key) => view.groups.find((g) => g.entries.some((x) => x.entry.key === key))?.group;

test("the pane lists every playbook under its stage and every skill once", () => {
  const view = viewOf(catalog, unseen());
  const playbooks = readdirSync(join(root, "skills", "empstack", "playbooks"));
  assert.equal(view.groups.flatMap((g) => g.entries).length, playbooks.length + skills.length);
  assert.equal(groupOf(view, "playbook/bug-fix"), "Build");
  assert.equal(groupOf(view, "playbook/opening-a-pr"), "Ship");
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

test("the main session's last playbook is the stage, and a new prompt clears what is active", () => {
  const seen = unseen();
  assert.equal(note(seen, "skill/empstack", true), true);
  assert.equal(note(seen, "skill/empstack", true), false);
  note(seen, "playbook/bug-fix", true);
  // A subagent's read is used and active, but leaves the stage alone.
  note(seen, "playbook/feature", false);
  note(seen, "skill/not-a-skill", true);
  let view = viewOf(catalog, seen);
  assert.deepEqual([view.stage?.group, view.stage?.name], ["Build", "bug-fix"]);
  assert.deepEqual(view.active.map((e) => e.name), ["empstack", "bug-fix", "feature"]);

  assert.equal(newTurn(seen), true);
  assert.equal(newTurn(seen), false);
  note(seen, "skill/unslop", true);
  view = viewOf(catalog, seen);
  assert.equal(view.stage?.name, "bug-fix");
  assert.deepEqual(view.active.map((e) => e.name), ["unslop"]);
  assert.deepEqual(view.used.map((e) => e.name), ["empstack", "bug-fix", "feature", "unslop"]);
  const marks = new Map(view.groups.flatMap((g) => g.entries.map((x) => [x.entry.key, x.mark])));
  assert.deepEqual(["skill/unslop", "playbook/bug-fix", "skill/grill"].map((k) => marks.get(k)), ["active", "used", "idle"]);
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

test("the pane speaks the language empstack's settings name", () => {
  assert.equal(labelsFor('{"language":"Korean"}').Build, "구현");
  assert.equal(labelsFor('{"language":"한국어"}'), LABELS.Korean);
  assert.equal(labelsFor('{"language":"Japanese"}'), LABELS.English);
  assert.equal(labelsFor("not json"), LABELS.English);
  assert.equal(labelsFor(undefined), LABELS.English);
});
