import { test } from "node:test";
import assert from "node:assert/strict";
import { findCodex, findNode } from "../../../plugin/hooks/lib/codex.mjs";

const on = (...files) => ({ exists: async (path) => files.includes(path) });
const NPM = "C:\\Users\\kim\\AppData\\Roaming\\npm";
const NATIVE = `${NPM}\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe`;

test("on Windows the native codex.exe is found beside npm's codex.cmd, which starts no process from a hook", async () => {
  const path = `C:\\Windows;"${NPM}\\"`;
  assert.deepEqual(await findCodex({ windows: true, path, ...on(`${NPM}\\codex.cmd`, NATIVE) }), { program: NATIVE, login: "codex.cmd login" });
  const hoisted = `${NPM}\\node_modules\\@openai\\codex-win32-arm64\\vendor\\aarch64-pc-windows-msvc\\bin\\codex.exe`;
  assert.deepEqual(await findCodex({ windows: true, path, ...on(`${NPM}\\codex.cmd`, hoisted) }), { program: hoisted, login: "codex.cmd login" });
  assert.deepEqual(await findCodex({ windows: true, path: "C:\\tools", ...on("C:\\tools\\codex.exe") }), { program: "C:\\tools\\codex.exe", login: "codex login" });
});

test("a missing Codex CLI, or a shim with no codex.exe behind it, gives its reason", async () => {
  assert.match((await findCodex({ windows: true, path: "C:\\Windows", ...on() })).reason, /Codex CLI is not installed/);
  assert.match((await findCodex({ windows: true, path: "", ...on() })).reason, /npm\.cmd install -g @openai\/codex, then codex\.cmd login/, "PowerShell's default policy refuses npm's .ps1 files");
  assert.match((await findCodex({ windows: false, path: "", ...on() })).reason, /\(npm install -g @openai\/codex, then codex login\)/);
  assert.match((await findCodex({ windows: true, path: NPM, ...on(`${NPM}\\codex.cmd`) })).reason, /codex\.cmd.*no codex\.exe/);
  assert.match((await findCodex({ windows: false, path: "/usr/bin", ...on() })).reason, /Codex CLI is not installed/);
  assert.deepEqual(await findCodex({ windows: false, path: "/usr/bin:/opt/bin/", ...on("/opt/bin/codex") }), { program: "/opt/bin/codex", login: "codex login" });
});

test("node is found on the PATH, as a hook starts a program by its whole path", async () => {
  assert.equal(await findNode({ windows: true, path: 'C:\\Windows;"C:\\Program Files\\nodejs\\"', ...on("C:\\Program Files\\nodejs\\node.exe") }), "C:\\Program Files\\nodejs\\node.exe");
  assert.equal(await findNode({ windows: false, path: "/usr/bin:/opt/bin", ...on("/opt/bin/node") }), "/opt/bin/node");
  assert.equal(await findNode({ windows: false, path: undefined, ...on() }), undefined);
});
