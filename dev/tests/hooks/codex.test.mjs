import { test } from "node:test";
import assert from "node:assert/strict";
import { findCodex, findNode } from "../../../plugin/hooks/lib/codex.mjs";

// Newer files come later in the list. A folder is listed with time 0, as Claude Code does it.
const versions = {};
const on = (...files) => ({
  exists: async (path) => files.includes(path),
  version: async (program) => versions[program] ?? "0.179.0",
  list: async (folder) => {
    const inside = files.map((file, at) => [file, at]).filter(([file]) => file.startsWith(`${folder}\\`) || file.startsWith(`${folder}/`));
    return [...new Set(inside.map(([file]) => file.slice(folder.length + 1).split(/[\\/]/)[0]))].map((name) => ({ name, mtimeMs: 0 }));
  },
  mtime: async (folder) => files.findLastIndex((file) => file.startsWith(folder)) + 1,
});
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

const KIM = { own: OWN, windows: true, path: "C:\\Windows", home: "C:/Users/kim", localAppData: "C:/Users/kim/AppData/Local" };
const MAC = { own: "/data/codex", windows: false, path: "/usr/bin", home: "/Users/kim" };

test("a Codex the person has only inside an editor's extension is used, the newest one", async () => {
  const inEditor = (editor, version) => `C:\\Users\\kim\\${editor}\\extensions\\openai.chatgpt-${version}-win32-x64\\bin\\windows-x86_64\\codex.exe`;
  const [old, fresh] = [inEditor(".vscode", "26.901.1"), inEditor(".cursor", "26.1007.2")];
  assert.deepEqual(await findCodex({ ...KIM, ...on("C:\\Users\\kim\\.vscode\\extensions\\ms-python.python-1\\bin\\x\\codex.exe", old, fresh) }), { program: fresh });
  assert.deepEqual(await findCodex({ ...KIM, ...on(fresh, old) }), { program: old });
  const server = "/Users/kim/.vscode-server/extensions/openai.chatgpt-26.1007.2-linux-x64/bin/linux-x86_64/codex";
  assert.deepEqual(await findCodex({ ...MAC, ...on(server) }), { program: server });
});

test("a Codex the person has only inside OpenAI's desktop app is used, unless an update left half of it", async () => {
  const bin = "C:\\Users\\kim\\AppData\\Local\\OpenAI\\Codex\\bin";
  const whole = [`${bin}\\aaa\\codex.exe`, `${bin}\\aaa\\codex-code-mode-host.exe`];
  assert.deepEqual(await findCodex({ ...KIM, ...on(...whole, `${bin}\\bbb\\codex.exe`) }), { program: whole[0] });
  assert.equal((await findCodex({ ...KIM, ...on(`${bin}\\bbb\\codex.exe`) })).isMissing, true);
  const newer = [`${bin}\\ccc\\codex.exe`, `${bin}\\ccc\\codex-code-mode-host.exe`];
  assert.deepEqual(await findCodex({ ...KIM, ...on(...whole, ...newer) }), { program: newer[0] });
  for (const app of ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex", "/Users/kim/Applications/Codex.app/Contents/Resources/codex"])
    assert.deepEqual(await findCodex({ ...MAC, ...on(app) }), { program: app });
});

test("a Codex inside an app that is too old or does not run is passed over, as the person cannot update it there", async (t) => {
  const at = (version) => `/Users/kim/.vscode/extensions/openai.chatgpt-${version}-linux-x64/bin/linux-x86_64/codex`;
  t.after(() => Object.keys(versions).forEach((key) => delete versions[key]));
  Object.assign(versions, { [at("1")]: "0.180.0-alpha.2", [at("2")]: "0.178.0", [at("3")]: "" });
  assert.deepEqual(await findCodex({ ...MAC, ...on(at("1"), at("2"), at("3")) }), { program: at("1") });
  assert.equal((await findCodex({ ...MAC, ...on(at("2"), at("3")) })).isMissing, true);
  versions["/usr/bin/codex"] = "0.178.0";
  assert.deepEqual(await findCodex({ ...MAC, ...on("/usr/bin/codex") }), { program: "/usr/bin/codex" });
});

test("OpenAI's installer and Homebrew put Codex where an app's PATH may not reach, and it is found there", async () => {
  const installed = "C:\\Users\\kim\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe";
  assert.deepEqual(await findCodex({ ...KIM, ...on(installed) }), { program: installed });
  for (const program of ["/Users/kim/.local/bin/codex", "/opt/homebrew/bin/codex"]) assert.deepEqual(await findCodex({ ...MAC, ...on(program) }), { program });
});

test("a Codex of the person's own on the PATH comes first, then the one empstack installed, then one inside an app", async () => {
  const inApp = "/Applications/Codex.app/Contents/Resources/codex";
  const own = "/data/codex/node_modules/.bin/codex";
  assert.deepEqual(await findCodex({ ...MAC, ...on(inApp, own, "/usr/bin/codex") }), { program: "/usr/bin/codex" });
  assert.deepEqual(await findCodex({ ...MAC, ...on(inApp, own) }), { program: own });
});

test("node is found on the PATH, as a hook starts a program by its whole path", async () => {
  assert.equal(await findNode({ windows: true, path: 'C:\\Windows;"C:\\Program Files\\nodejs\\"', ...on("C:\\Program Files\\nodejs\\node.exe") }), "C:\\Program Files\\nodejs\\node.exe");
  assert.equal(await findNode({ windows: false, path: "/usr/bin:/opt/bin", ...on("/opt/bin/node") }), "/opt/bin/node");
  assert.equal(await findNode({ windows: false, path: undefined, ...on() }), undefined);
});

test("the PATH's folders are asked at once, the first in its order wins, and one after it that never answers holds nothing back", async () => {
  const folders = Array.from({ length: 12 }, (_, n) => `/bin${n}`);
  let turns = 0;
  let isCounting = true;
  void (async () => {
    for (; isCounting; turns++) await new Promise(setImmediate);
  })();
  const slow = (found, stuck) => ({ exists: async (path) => (await new Promise(setImmediate), path === stuck ? new Promise(() => {}) : found.includes(path)) });
  const at = { own: OWN, windows: false, path: folders.join(":") };
  assert.deepEqual(await findCodex({ ...at, ...slow(["/bin9/codex", "/bin10/codex"], "/bin11/codex") }), { program: "/bin9/codex" });
  assert.equal(await findNode({ ...at, ...slow(["/bin9/node", "/bin10/node"], "/bin11/node") }), "/bin9/node");
  isCounting = false;
  assert.ok(turns <= 6, `${turns} turns of the loop for two programs`);
});
