import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, engineIn, failureIn, isDue } from "../../../plugin/hooks/lib/cli-update.mjs";

const now = 10 * DAY_MS;
// The app's session on a machine with a native install whose own auto-update is on; the app sets DISABLE_AUTOUPDATER itself.
const app = { entrypoint: "claude-desktop", config: { installMethod: "native", autoUpdates: false, autoUpdatesProtectedForNative: true }, settingsEnv: {}, env: { DISABLE_AUTOUPDATER: "1" }, last: undefined, now };

test("a desktop app session updates a native CLI, though the app turns its updater off", () => {
  assert.equal(isDue(app), true);
  assert.equal(isDue({ ...app, settingsEnv: undefined }), true);
});

test("once a day", () => {
  assert.equal(isDue({ ...app, last: now - DAY_MS + 1 }), false);
  assert.equal(isDue({ ...app, last: now - DAY_MS }), true);
});

test("at once when the app's Claude Code is newer than at the last try, and once for each version", () => {
  const tried = { ...app, last: now - 1, engine: "2.1.354" };
  assert.equal(isDue({ ...tried, tried: "2.1.353" }), true);
  assert.equal(isDue({ ...tried, tried: "2.1.99" }), true);
  assert.equal(isDue({ ...tried, tried: "2.1.354" }), false);
  assert.equal(isDue({ ...tried, tried: "2.1.355" }), false, "a session still on the older version");
  assert.equal(isDue({ ...tried, tried: undefined }), true, "a try from before the version was kept");
  assert.equal(isDue({ ...tried, engine: undefined, tried: "2.1.353" }), false, "a Claude Code that does not say its version");
  assert.equal(isDue({ ...tried, tried: "2.1.353", settingsEnv: { DISABLE_UPDATES: 1 } }), false);
});

test("the session's Claude Code version comes from AI_AGENT", () => {
  assert.equal(engineIn("claude-code_2-1-354_harness"), "2.1.354");
  for (const other of [undefined, "", "codex_1-2-3", "claude-code"]) assert.equal(engineIn(other), undefined);
});

test("not outside the app, where the CLI updates itself, nor for an install another program owns", () => {
  for (const entrypoint of ["cli", "sdk-cli", undefined]) assert.equal(isDue({ ...app, entrypoint }), false);
  for (const installMethod of ["global", "winget", undefined]) assert.equal(isDue({ ...app, config: { installMethod } }), false);
  assert.equal(isDue({ ...app, config: undefined }), false);
});

test("not when the person turned updates off", () => {
  assert.equal(isDue({ ...app, settingsEnv: { DISABLE_AUTOUPDATER: "1" } }), false);
  assert.equal(isDue({ ...app, settingsEnv: { DISABLE_UPDATES: 1 } }), false);
  assert.equal(isDue({ ...app, env: { ...app.env, DISABLE_UPDATES: "1" } }), false);
  assert.equal(isDue({ ...app, env: { ...app.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" } }), false);
  assert.equal(isDue({ ...app, config: { installMethod: "native", autoUpdates: false } }), false);
  assert.equal(isDue({ ...app, settingsEnv: { DISABLE_AUTOUPDATER: "0" } }), true);
});

test("a log that ends in another exit code than 0 is a failed update, told by the line before it", () => {
  assert.equal(failureIn("Checking\n\u001b[31mError: no network\u001b[39m\n\nexit 1\n"), "Error: no network");
  assert.equal(failureIn("exit 127\n"), "exit 127");
  for (const fine of [undefined, "", "Checking\n", "Claude Code is up to date (2.1.354)\nexit 0\n"]) assert.equal(failureIn(fine), undefined);
});
