import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { events, runGuard } from "./run.mjs";

// Captured from hooks/session-start.mjs before guard.mjs replaced it.
const sessionStartBefore = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");

const hooksJson = JSON.parse(readFileSync(new URL("../hooks.json", import.meta.url), "utf8"));

for (const source of ["startup", "resume", "clear"]) {
  test(`SessionStart(${source}) prints the old entry output byte for byte`, () => {
    const r = runGuard({ ...events.SessionStart, source });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, sessionStartBefore);
  });
}

// PreCompact, PostCompact and SubagentStart print by design; their own test files cover them.
for (const event of Object.keys(events).filter((e) => !["SessionStart", "PreCompact", "PostCompact", "SubagentStart"].includes(e))) {
  test(`${event} prints nothing`, () => {
    const r = runGuard(events[event]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
  });
}

for (const [label, stdin] of [
  ["empty stdin", ""],
  ["truncated JSON", '{"hook_event_name":"SessionStart"'],
  ["JSON null", "null"],
  ["JSON array", "[]"],
  ["unknown event", { hook_event_name: "NoSuchEvent" }],
  ["no event name", { session_id: "x" }],
]) {
  test(`${label} exits 0 with no output`, () => {
    const r = runGuard(stdin);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  });
}

test("hooks.json sends every fixture event to guard.mjs with a short timeout", () => {
  assert.deepEqual(Object.keys(hooksJson.hooks).sort(), Object.keys(events).sort());
  for (const [event, groups] of Object.entries(hooksJson.hooks)) {
    for (const { hooks } of groups) {
      for (const h of hooks) {
        assert.equal(h.command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard.mjs"', event);
        assert.ok(h.timeout > 0 && h.timeout <= 10, event);
      }
    }
  }
  assert.equal(hooksJson.hooks.SessionStart[0].matcher, "startup|resume|clear|compact|fork");
});
