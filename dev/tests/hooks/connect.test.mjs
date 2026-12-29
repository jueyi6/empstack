import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { clipboardReaders } from "../../../plugin/hooks/lib/browser.mjs";
import { outputOf } from "../../../plugin/hooks/lib/powershell.mjs";
import { dropKey, isKeyText, keepKey, keptKey } from "../../../plugin/hooks/lib/kept-key.mjs";

const CONNECT = fileURLToPath(new URL("../../../plugin/hooks/connect.mjs", import.meta.url));
const KEY = `AQ.${"a".repeat(40)}`;

// A hosted Mac has no Keychain a person can unlock, so there the key lands in a file and the last event carries a note about it.
const sansNote = ({ note, ...event }) => event;

async function folderFor(t) {
  const folder = await mkdtemp(join(tmpdir(), "empstack-connect-"));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  return folder;
}

// The process, with its lines as they come. SSH_TTY keeps it off this computer's browser and clipboard.
function connecting(t, args, { env = {}, cwd } = {}) {
  const child = spawn(process.execPath, [CONNECT, ...args], { cwd, env: { ...process.env, BROWSER: "", GEMINI_API_KEY: "", GOOGLE_API_KEY: "", GEMINI_CLI_HOME: args[1], SSH_TTY: "far", ...env }, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = [];
  let wake;
  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (piece) => {
    const all = (rest + piece).split("\n");
    rest = all.pop();
    lines.push(...all.map((line) => JSON.parse(line)));
    wake?.();
  });
  let isClosed = false;
  child.on("close", () => {
    isClosed = true;
    wake?.();
  });
  const next = async () => {
    while (!lines.length) {
      if (isClosed) throw new Error("connect.mjs ended");
      await new Promise((resolve) => (wake = resolve));
    }
    return lines.shift();
  };
  return { child, ends: new Promise((resolve) => child.on("close", resolve)), next, type: (text) => child.stdin.write(`${text}\n`) };
}

// Google, for which `answers` gives the status a key gets, one after the other, the last one for good.
async function google(t, answers) {
  const server = createServer((req, res) => {
    const statuses = answers[req.headers["x-goog-api-key"]] ?? [400];
    const status = statuses.length > 1 ? statuses.shift() : statuses[0];
    res.writeHead(status).end(JSON.stringify(status === 200 ? { models: [] } : { error: { message: status === 503 ? "Overloaded" : "API key not valid." } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return { GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${server.address().port}` };
}

test("the clipboard of an X11 desktop is not asked of Wayland's program, which can be installed there too", () => {
  const names = (env) => clipboardReaders("linux", env).map(([name]) => name);
  assert.deepEqual(names({ DISPLAY: ":0" }), ["xclip", "xsel"]);
  assert.deepEqual(names({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" }), ["wl-paste", "xclip", "xsel"]);
  assert.deepEqual(clipboardReaders("darwin", {}), [["pbpaste"]]);
});

test("a child that never answers is stopped and fails, so a locked Keychain cannot hold setup", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: ["pipe", "pipe", "ignore"] });
  const early = new Promise((resolve) => setTimeout(resolve, 3000, "still waiting"));
  const ended = await Promise.race([outputOf(child, "", 200).then(() => "answered", () => "failed"), early]);
  child.kill();
  assert.equal(ended, "failed");
});

test("a kept key comes back whole, is in no readable file on Windows, and is gone once dropped", async (t) => {
  const folder = await folderFor(t);
  assert.equal(await keptKey(folder), undefined);
  await keepKey(folder, KEY);
  assert.equal(await keptKey(folder), KEY);
  const file = join(folder, "gemini-key.json");
  if (process.platform === "win32") assert.ok(!(await readFile(file, "utf8")).includes(KEY));
  else assert.equal((await stat(file)).mode & 0o777, 0o600);
  await dropKey(folder);
  assert.equal(await keptKey(folder), undefined);
  // Where the system's own store fails, the file holds it.
  await keepKey(folder, KEY, "linux");
  assert.equal(await keptKey(folder), KEY);
  assert.deepEqual([isKeyText(KEY), isKeyText('a"; rm -rf ~; aaaaaaaaaaaa'), isKeyText("short")], [true, false, false]);
});

// Node 22.21 and 24.5 brought both the flag and the proxy for node:https.
const SKIPS_PROXY = !process.allowedNodeEnvironmentFlags.has("--use-env-proxy") && "this Node has no proxy support";
test("Google is asked through the proxy the person set, at the whole address they set", { skip: SKIPS_PROXY }, async (t) => {
  const asked = [];
  const proxy = createServer((req, res) => (asked.push(req.url), res.end('{"models":[]}')));
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => proxy.close());
  const env = { GOOGLE_GEMINI_BASE_URL: "http://google.invalid/gateway/", HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, http_proxy: "", NO_PROXY: "", no_proxy: "", GEMINI_API_KEY: KEY };
  // On Windows the two spellings are one variable.
  if (process.platform === "win32") delete env.http_proxy, delete env.no_proxy;
  assert.deepEqual(await connecting(t, ["gemini", await folderFor(t)], { env }).next(), { done: true });
  assert.deepEqual(asked, ["http://google.invalid/gateway/v1beta/models?pageSize=1"]);
});

test("a pasted key is checked with Google and kept, and a wrong one says why and leaves the field open", async (t) => {
  const folder = await folderFor(t);
  const { next, type } = connecting(t, ["gemini", folder], { env: await google(t, { [KEY]: [200] }) });
  const page = { at: "key", url: "https://aistudio.google.com/apikey", watches: false };
  assert.deepEqual(await next(), page);
  type("not a key");
  assert.deepEqual(await next(), { ...page, refused: "this is not an API key" });
  type(`AIza${"b".repeat(35)}`);
  assert.deepEqual([await next(), await next()], [{ at: "checking" }, { ...page, refused: "API key not valid." }]);
  assert.equal(await keptKey(folder), undefined);
  type(`  ${KEY} `);
  assert.deepEqual([await next(), sansNote(await next())], [{ at: "checking" }, { done: true }]);
  assert.equal(await keptKey(folder), KEY);
});

test("disconnecting forgets the kept key, though nothing is on the process's input", async (t) => {
  const folder = await folderFor(t);
  await keepKey(folder, KEY);
  const { child, next } = connecting(t, ["forget", folder]);
  child.stdin.end();
  assert.deepEqual(await next(), { done: true });
  assert.equal(await keptKey(folder), undefined);
});

test("a kept key Google refuses gives way to a good one in the environment", async (t) => {
  const folder = await folderFor(t);
  await keepKey(folder, `AQ.${"b".repeat(40)}`);
  const env = { ...(await google(t, { [KEY]: [200] })), GEMINI_API_KEY: KEY };
  assert.deepEqual(await connecting(t, ["gemini", folder], { env }).next(), { done: true });
  assert.equal(await keptKey(folder), undefined);
});

test("a press takes the key the person has for Google's other tools, and asks for one only where none works", async (t) => {
  const OTHER = `AIza${"c".repeat(35)}`;
  const answers = { [KEY]: [200], [OTHER]: [403] };
  const inVariable = await folderFor(t);
  assert.deepEqual(sansNote(await connecting(t, ["gemini", inVariable], { env: { ...(await google(t, answers)), GOOGLE_API_KEY: KEY } }).next()), { done: true });
  assert.equal(await keptKey(inVariable), KEY);
  const inFile = await folderFor(t);
  await mkdir(join(inFile, ".gemini"));
  await writeFile(join(inFile, ".gemini", ".env"), `# mine\nGOOGLE_CLOUD_PROJECT=x\nexport GEMINI_API_KEY="${KEY}"\n`);
  assert.deepEqual(sansNote(await connecting(t, ["gemini", inFile], { env: { ...(await google(t, answers)), GOOGLE_API_KEY: OTHER } }).next()), { done: true });
  assert.equal(await keptKey(inFile), KEY);
  assert.equal((await connecting(t, ["gemini", await folderFor(t)], { env: { ...(await google(t, answers)), GOOGLE_API_KEY: OTHER } }).next()).at, "key");
});

test("a key that could not be encrypted is kept all the same, and that is told", async (t) => {
  const folder = await folderFor(t);
  assert.equal(await keepKey(folder, KEY, "linux"), undefined);
  const failing = process.platform === "win32" ? "darwin" : "win32";
  assert.match(await keepKey(folder, KEY, failing), /not encrypted/);
  assert.equal(await keptKey(folder), KEY);
});

test("a new key that Google does not take yet is asked about again", async (t) => {
  const folder = await folderFor(t);
  const { next, type } = connecting(t, ["gemini", folder], { env: await google(t, { [KEY]: [401, 200] }) });
  await next();
  type(KEY);
  assert.deepEqual([await next(), sansNote(await next())], [{ at: "checking" }, { done: true }]);
});

test("a key that is there already connects without a question, and Google being down is no reason to ask for another", async (t) => {
  const folder = await folderFor(t);
  const env = { ...(await google(t, { [KEY]: [200, 503] })), GEMINI_API_KEY: KEY };
  assert.deepEqual(await connecting(t, ["gemini", folder], { env }).next(), { done: true });
  assert.equal(await keptKey(folder), undefined, "the person's own variable stays the only copy");
  assert.deepEqual(await connecting(t, ["gemini", folder], { env }).next(), { reason: "Overloaded" });
});

// Codex is this Node with a script named as Codex's first argument is. `account` is what it holds at the start, `end` how the sign-in ends.
async function codex(t, { account = null, end = { success: true, error: null } } = {}) {
  const cwd = await folderFor(t);
  await writeFile(
    join(cwd, "app-server"),
    `const say = (line) => console.log(JSON.stringify(line));
    require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      if (method === "account/read") return say({ id, result: { account: ${JSON.stringify(account)}, requiresOpenaiAuth: true } });
      if (method !== "account/login/start") return say({ id, result: {} });
      const isCode = params.type === "chatgptDeviceCode";
      say({ id, result: isCode ? { type: params.type, loginId: "1", verificationUrl: "https://code", userCode: "AB-12" } : { type: params.type, loginId: "1", authUrl: "https://auth" } });
      setTimeout(() => say({ method: "account/login/completed", params: { loginId: "1", ...${JSON.stringify(end)} } }), 50);
    });`,
  );
  return cwd;
}

test("Codex signs in on its own page, or with a code where the browser is on another computer", async (t) => {
  const cwd = await codex(t);
  const args = ["gpt", cwd, process.execPath];
  // BROWSER stands for the program that opens pages; this one fails without harm.
  const here = connecting(t, args, { cwd, env: { BROWSER: join(cwd, "none") } });
  assert.deepEqual([await here.next(), await here.next()], [{ at: "browser", url: "https://auth" }, { done: true }]);
  const far = connecting(t, args, { cwd });
  assert.deepEqual([await far.next(), await far.next()], [{ at: "browser", url: "https://code", code: "AB-12" }, { done: true }]);
});

// A signed-in Codex where empstack installs its own, and what `Connect` runs it with. `registry` stands for npm's.
async function ownCodex(t, registry, runs = basename(process.execPath), more = {}) {
  const folder = await codex(t, { account: { type: "chatgpt" } });
  const native = process.platform === "win32" ? join("@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe") : join(".bin", "codex");
  const modules = join(folder, "codex", "node_modules");
  for (const [file, text] of [[native, ""], [join("@openai", "codex", "package.json"), '{"version":"1.2.3"}']]) {
    await mkdir(dirname(join(modules, file)), { recursive: true });
    await writeFile(join(modules, file), text);
  }
  // This Node, under the folder Codex was installed in.
  await symlink(dirname(process.execPath), join(folder, "codex", "node"), "junction");
  const env = { npm_config_registry: registry, npm_config_fetch_retry_mintimeout: "1", npm_config_cache: join(folder, "cache"), ...more };
  return { folder, ...connecting(t, ["gpt", folder, join(folder, "codex", "node", runs)], { cwd: folder, env }) };
}
async function listening(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => (server.closeAllConnections?.(), server.close()));
  return `http://127.0.0.1:${server.address().port}/`;
}

test("Connect renews the Codex empstack installed, and goes on with the old one where that fails", async (t) => {
  // Nothing listens there.
  const { next } = await ownCodex(t, "http://127.0.0.1:9/");
  assert.deepEqual(await next(), { at: "installing" });
  const { done, note } = await next();
  assert.equal(done, true);
  assert.match(note, /^Codex could not be updated: npm error/);
});

test("Connect goes on with the Codex that is there where npm's registry never answers, or stops halfway", async (t) => {
  const answers = { never: () => {}, halfway: (req, res) => res.writeHead(200, { "content-type": "application/json", "content-length": "5000" }).write("{") };
  await Promise.all(Object.entries(answers).map(async ([how, answer]) => {
    const { next } = await ownCodex(t, await listening(t, createServer(answer)));
    assert.deepEqual(await next(), { at: "installing" });
    assert.deepEqual(await Promise.race([next(), new Promise((resolve) => setTimeout(resolve, 45_000, "still installing").unref())]), { done: true, note: "Codex could not be updated: npm's registry did not answer" }, how);
  }));
});

// As on a busy computer, where npm can take longer to start than the registry is given to answer.
test("Connect waits for an npm that starts slowly, and does not blame the registry", async (t) => {
  const slow = join(await folderFor(t), "slow.cjs");
  await writeFile(slow, `if (/[\\\\/]npm(-cli\\.js)?$/.test(process.argv[1] ?? "")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 11_000);`);
  const registry = createServer((req, res) => res.setHeader("content-type", "application/json").end(JSON.stringify({ name: "@openai/codex", "dist-tags": { latest: "1.2.3" }, versions: { "1.2.3": { name: "@openai/codex", version: "1.2.3" } } })));
  const { next } = await ownCodex(t, await listening(t, registry), undefined, { NODE_OPTIONS: `--require "${slow.replaceAll("\\", "/")}"` });
  assert.deepEqual([await next(), await next()], [{ at: "installing" }, { done: true }]);
});

test("Connect installs nothing where the newest Codex is there already, and installs it again where that one does not run", async (t) => {
  let asked = [];
  const registry = createServer((req, res) => {
    asked.push(decodeURIComponent(req.url));
    res.setHeader("content-type", "application/json").end(JSON.stringify({ name: "@openai/codex", "dist-tags": { latest: "1.2.3" }, versions: { "1.2.3": { name: "@openai/codex", version: "1.2.3", dist: { tarball: `http://${req.headers.host}/codex.tgz` } } } }));
  });
  const { folder, next } = await ownCodex(t, await listening(t, registry));
  assert.deepEqual([await next(), await next()], [{ at: "installing" }, { done: true }]);
  assert.deepEqual(asked, ["/@openai/codex"]);
  // The weekly renewal counts from here.
  assert.equal(await readFile(join(folder, "codex", "renewed"), "utf8"), "");
  asked = [];
  // npm leaves such a one on a Mac or Linux when its download of the program itself fails.
  await (await ownCodex(t, `http://127.0.0.1:${registry.address().port}/`, "gone")).ends;
  assert.ok(asked.includes("/codex.tgz"), asked.join(" "));
});

test("a Codex that is signed in connects at once, and a sign-in that fails says why", async (t) => {
  const signedIn = await codex(t, { account: { type: "chatgpt" } });
  assert.deepEqual(await connecting(t, ["gpt", signedIn, process.execPath], { cwd: signedIn }).next(), { done: true });
  const failing = await codex(t, { end: { success: false, error: "Denied" } });
  const { next } = connecting(t, ["gpt", failing, process.execPath], { cwd: failing });
  assert.deepEqual([(await next()).at, await next()], ["browser", { reason: "Denied" }]);
});

// Google's CLI is played by Node, which runs the file `login` of the folder it is in.
test("a Google plan connects at once where its CLI is signed in, else once the browser is done with it", async (t) => {
  const folder = await folderFor(t);
  const connects = (env) => connecting(t, ["antigravity", folder, process.execPath], { cwd: folder, env });
  const signedIn = (code) => writeFile(join(folder, "login"), `
    if (process.argv[2] === "--status") process.exit(${code});
    process.stdout.write("Open https://accounts.google.com/o/oauth2/auth?x=1 to sign in\\n", () => process.exit(process.env.LOGIN_ENDS));
  `);
  await signedIn(0);
  assert.deepEqual(await connects().next(), { done: true });
  await signedIn(1);
  assert.match((await connects().next()).reason, /sign in once in a terminal on that computer: .* login/);
  // Linux with no display counts as a computer far away.
  const near = { SSH_TTY: "", SSH_CONNECTION: "", SSH_CLIENT: "", DISPLAY: ":0" };
  for (const [code, last] of [["0", { done: true }], ["1", { reason: "the sign-in did not finish" }]]) {
    const { next } = connects({ ...near, LOGIN_ENDS: code });
    assert.deepEqual([await next(), await next()], [{ at: "browser", url: "https://accounts.google.com/o/oauth2/auth?x=1" }, last]);
  }
});
