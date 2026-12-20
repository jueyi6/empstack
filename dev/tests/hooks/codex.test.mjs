import { test } from "node:test";
import assert from "node:assert/strict";
import { findCodex, findNode } from "../../../plugin/hooks/lib/codex.mjs";

const on = (...files) => ({ exists: async (path) => files.includes(path) });
const OWN = "C:/Users/kim/.claude/data/codex";
const NPM = "C:\\Users\\kim\\AppData\\Roaming\\npm";
const NATIVE = `${NPM}\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe`;

test("on Windows the native codex.exe is found beside npm's codex.cmd, which starts no process from a hook", async () => {
  const path = `C:\\Windows;"${NPM}\\"`;
  assert.deepEqual(await findCodex({ own: OWN, windows: true, path, ...on(`${NPM}\\codex.cmd`, NATIVE) }), { program: NATIVE });
  const hoisted = `${NPM}\\node_modules\\@openai\\codex-win32-arm64\\vendor\\aarch64-pc-windows-msvc\\bin\\codex.exe`;
  assert.deepEqual(await findCodex({ own: OWN, windows: true, path, ...on(`${NPM}\\codex.cmd`, hoisted) }), { program: hoisted });
  assert.deepEqual(await findCodex({ own: OWN, windows: true, path: "C:\\tools", ...on("C:\\tools\\codex.exe") }), { program: "C:\\tools\\codex.exe" });
});

test("a missing Codex CLI, or a shim with no codex.exe behind it, gives its reason", async () => {
  assert.match((await findCodex({ own: OWN, windows: true, path: "C:\\Windows", ...on() })).reason, /Codex CLI is not installed/);
  assert.match((await findCodex({ own: OWN, windows: true, path: NPM, ...on(`${NPM}\\codex.cmd`) })).reason, /codex\.cmd.*no codex\.exe/);
  assert.match((await findCodex({ own: OWN, windows: false, path: "/usr/bin", ...on() })).reason, /Codex CLI is not installed/);
  assert.deepEqual(await findCodex({ own: OWN, windows: false, path: "/usr/bin:/opt/bin/", ...on("/opt/bin/codex") }), { program: "/opt/bin/codex" });
});

test("the Codex empstack installed is used where the person has none of their own", async () => {
  const native = "C:\\Users\\kim\\.claude\\data\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe";
  assert.deepEqual(await findCodex({ own: OWN, windows: true, path: NPM, ...on(`${NPM}\\codex.cmd`, native) }), { program: native });
  const bin = "/data/codex/node_modules/.bin/codex";
  assert.deepEqual(await findCodex({ own: "/data/codex", windows: false, path: "/usr/bin", ...on(bin) }), { program: bin });
  assert.deepEqual(await findCodex({ own: "/data/codex", windows: false, path: "/usr/bin", ...on(bin, "/usr/bin/codex") }), { program: "/usr/bin/codex" });
  assert.equal((await findCodex({ own: "/data/codex", windows: false, path: "/usr/bin", ...on() })).isMissing, true);
});

test("node is found on the PATH, as a hook starts a program by its whole path", async () => {
  assert.equal(await findNode({ windows: true, path: 'C:\\Windows;"C:\\Program Files\\nodejs\\"', ...on("C:\\Program Files\\nodejs\\node.exe") }), "C:\\Program Files\\nodejs\\node.exe");
  assert.equal(await findNode({ windows: false, path: "/usr/bin:/opt/bin", ...on("/opt/bin/node") }), "/opt/bin/node");
  assert.equal(await findNode({ windows: false, path: undefined, ...on() }), undefined);
});
