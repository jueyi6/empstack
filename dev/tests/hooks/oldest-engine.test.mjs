import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const HOOKS = new URL("../../../plugin/hooks/", import.meta.url);

// The README promises Claude Code 2.1.334. A version that lacks one event a module hooks loads none of the module, and `claude plugin validate`
// of a newer one says nothing. These passed 2.1.332, turn.start 2.1.334. Add an event only after `claude plugin validate plugin` passes on the oldest version promised.
const KNOWN = `
  agent.report agent.spawn classic.PostCompact classic.PostModelSwitch classic.PostToolUse classic.PostToolUseFailure classic.PreCompact classic.SessionEnd
  classic.SessionStart classic.Stop classic.SubagentStart classic.SubagentStop classic.UserPromptSubmit command.describe command.run http.fetch plugin.register
  prompt.attachment
  prompt.submit session.append session.compact session.end session.measure session.start skill.prompt tool.call tool.check tool.describe tool.offer tool.run
  turn.complete turn.start turn.step ui.close ui.render`.trim().split(/\s+/);

test("the module hooks only events the oldest promised Claude Code has", () => {
  const files = readdirSync(HOOKS).filter((name) => /\.tsx?$/.test(name));
  const hooked = new Set(files.flatMap((name) => [...readFileSync(new URL(name, HOOKS), "utf8").matchAll(/\bon\('([\w.]+)'/g)].map((m) => m[1])));
  assert.ok(hooked.has("session.start"));
  assert.deepEqual([...hooked].filter((event) => !KNOWN.includes(event)), []);
});
