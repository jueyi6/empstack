import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, isDue } from "../../../plugin/hooks/lib/cli-update.mjs";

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
