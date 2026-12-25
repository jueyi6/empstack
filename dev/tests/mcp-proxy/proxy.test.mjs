import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NODE_FLAGS } from "../../../plugin/mcp-proxy/lib.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const PROXY = join(here, "..", "..", "..", "plugin", "mcp-proxy", "proxy.mjs");
const FAKE = join(here, "fake-server.mjs");
const IDLE_MINUTES = "0.01"; // 600 ms
const dirs = [];
const procs = new Set();
// A test that fails mid-way leaves its proxy open, and an open proxy keeps this file's
// process alive. Close every proxy the way a client does, then remove the folders.
after(async () => {
  await Promise.all([...procs].map((p) => stop(p)));
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const it = (name, fn, opts = {}) => test(name, { timeout: 60_000, ...opts }, fn);

function stop(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  const exited = new Promise((r) => proc.once("exit", r));
  proc.stdin.end();
  const timer = setTimeout(() => proc.kill(), 8000);
  return exited.finally(() => clearTimeout(timer));
}

function setup(tools = "echo,ask") {
  const dir = mkdtempSync(join(tmpdir(), "mcp-proxy-test-"));
  dirs.push(dir);
  const env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: dir,
    FAKE_LOG: join(dir, "starts.log"),
    FAKE_TOOLS: join(dir, "tools.txt"),
    FAKE_CALLS: join(dir, "calls.log"),
  };
  writeFileSync(env.FAKE_TOOLS, tools);
  const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
  const starts = () => lines(env.FAKE_LOG);
  const lastTree = () => starts().at(-1).split(" ").slice(1).map(Number);
  return { dir, env, starts, lastTree, calls: () => lines(env.FAKE_CALLS), setTools: (t) => writeFileSync(env.FAKE_TOOLS, t) };
}

function client(env, idle = IDLE_MINUTES, server = [process.execPath, FAKE], nodeFlags = []) {
  const proc = spawn(process.execPath, [...nodeFlags, PROXY, "--idle-minutes", idle, "--", ...server], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  procs.add(proc);
  const waiting = new Map();
  const inbox = [];
  const listeners = new Set();
  let seq = 0;
  let pending = [];
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    let start = 0;
    for (let i = chunk.indexOf("\n"); i >= 0; i = chunk.indexOf("\n", start)) {
      pending.push(chunk.slice(start, i));
      start = i + 1;
      const msg = JSON.parse(pending.join(""));
      pending = [];
      if (msg.method === undefined) waiting.get(msg.id)?.(msg);
      else {
        inbox.push(msg);
        listeners.forEach((l) => l(msg));
      }
    }
    if (start < chunk.length) pending.push(chunk.slice(start));
  });
  proc.on("exit", (code) => waiting.forEach((resolve) => resolve({ exit: code })));
  let stderr = "";
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (d) => (stderr += d));
  const send = (msg) => proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
  const c = {
    proc,
    inbox,
    send,
    stderr: () => stderr,
    request(method, params) {
      const id = ++seq;
      const p = new Promise((resolve) => waiting.set(id, resolve));
      send({ id, method, ...(params ? { params } : {}) });
      return p;
    },
    next(method) {
      const seen = inbox.find((m) => m.method === method);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve) => {
        const l = (m) => m.method === method && (listeners.delete(l), resolve(m));
        listeners.add(l);
      });
    },
    async open() {
      const init = await c.request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { roots: {} },
        clientInfo: { name: "test", version: "1" },
      });
      send({ method: "notifications/initialized" });
      return init;
    },
    close: () => stop(proc),
  };
  return c;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (res) => res.result.content[0].text;

async function warmCache(env) {
  const c = client(env, "0");
  await c.open();
  await c.request("tools/list");
  const cacheDir = join(env.CLAUDE_CONFIG_DIR, "empstack", "mcp-proxy", "cache");
  // The cache is written after the server answers, so wait for the file itself.
  assert.ok(await until(() => existsSync(cacheDir) && readdirSync(cacheDir).some((f) => f.endsWith(".json"))));
  await c.close();
}

it("the first run starts the real server once and fills the cache", async () => {
  const t = setup();
  const c = client(t.env);
  const init = await c.open();
  assert.equal(init.result.serverInfo.name, "fake");
  const list = await c.request("tools/list");
  assert.deepEqual(list.result.tools.map((x) => x.name), ["echo", "ask"]);
  assert.equal(t.starts().length, 1);
  await c.close();
  const cached = readdirSync(join(t.dir, "empstack", "mcp-proxy", "cache"));
  assert.equal(cached.length, 1);
});

it("with a cache, startup and lists never start the real server", async () => {
  const t = setup();
  await warmCache(t.env);
  const before = t.starts().length;
  const c = client(t.env);
  const init = await c.open();
  assert.equal(init.result.serverInfo.name, "fake");
  assert.deepEqual((await c.request("tools/list")).result.tools.map((x) => x.name), ["echo", "ask"]);
  assert.equal((await c.request("prompts/list")).error.code, -32601);
  assert.deepEqual((await c.request("ping")).result, {});
  await sleep(300);
  assert.equal(t.starts().length, before);
  await c.close();
});

it("a call starts the server, idle stops its whole tree, the next call restarts it", async () => {
  const t = setup();
  await warmCache(t.env);
  const before = t.starts().length;
  const c = client(t.env);
  await c.open();

  const first = await c.request("tools/call", { name: "echo", arguments: { n: 1 } });
  assert.match(text(first), /^echo \{"n":1\}/);
  assert.equal(t.starts().length, before + 1);
  const [pid, childPid] = t.lastTree();
  assert.ok(alive(pid) && alive(childPid));

  assert.ok(await until(() => !alive(pid) && !alive(childPid)), "server and its child are gone after idle");

  const second = await c.request("tools/call", { name: "echo", arguments: { n: 2 } });
  assert.match(text(second), /^echo \{"n":2\}/);
  assert.equal(t.starts().length, before + 2);
  const [pid2] = t.lastTree();
  assert.notEqual(pid2, pid);
  await c.close();
});

it("an idle time past the timer limit, 597 hours, still waits instead of stopping the server at once", async () => {
  const t = setup();
  const c = client(t.env, String(600 * 60));
  await c.open();
  await c.request("tools/call", { name: "echo" });
  const [pid, childPid] = t.lastTree();
  await sleep(1500);
  assert.ok(alive(pid) && alive(childPid), "the server is still up");
  await c.close();
});

it("calls in flight keep the server alive past the idle time", async () => {
  const t = setup();
  await warmCache(t.env);
  const c = client(t.env);
  await c.open();
  const asked = c.request("tools/call", { name: "ask" });
  const roots = await c.next("roots/list");
  await sleep(1000); // longer than the idle time, with the call still open
  const [pid] = t.lastTree();
  assert.ok(alive(pid));
  c.send({ id: roots.id, result: { roots: [{ uri: "file:///a" }, { uri: "file:///b" }] } });
  assert.equal(text(await asked), "roots 2");
  await c.close();
});

it("a cancelled call no longer keeps the server alive past the idle time", async () => {
  const t = setup();
  await warmCache(t.env);
  const c = client(t.env);
  await c.open();
  c.request("tools/call", { name: "hang" }); // id 2
  assert.ok(await until(() => t.calls().includes("hang")), "the server got the call");
  const [pid, childPid] = t.lastTree();
  c.send({ method: "notifications/cancelled", params: { requestId: 2, reason: "user" } });
  assert.ok(await until(() => !alive(pid) && !alive(childPid)), "the server stops after idle");
  await c.close();
});

it("a call cancelled while the server starts is never sent, and the server still stops after idle", async () => {
  const t = setup();
  await warmCache(t.env);
  const before = t.starts().length;
  const c = client(t.env);
  await c.open();
  c.request("tools/call", { name: "hang" }); // id 2
  c.send({ method: "notifications/cancelled", params: { requestId: 2 } });
  assert.ok(await until(() => t.starts().length > before), "the call started the server");
  const [pid] = t.lastTree();
  assert.ok(await until(() => !alive(pid)), "the server stops after idle");
  assert.deepEqual(t.calls(), []);
  await c.close();
});

it("a 20 MB message, a screenshot's size, relays through a proxy run with the configs' Node flags", async () => {
  const t = setup();
  const c = client(t.env, "0", undefined, NODE_FLAGS);
  await c.open();
  const bytes = 20_000_000;
  const res = await c.request("tools/call", { name: "big", arguments: { bytes } });
  assert.equal(res.exit, undefined, `the proxy exited with code ${res.exit}`);
  assert.equal(res.result.content[0].data.length, bytes);
  await c.close();
});

it("a changed tool list is announced and served after the server runs", async () => {
  const t = setup("echo");
  await warmCache(t.env);
  t.setTools("echo,fresh");
  const c = client(t.env, "0");
  await c.open();
  assert.deepEqual((await c.request("tools/list")).result.tools.map((x) => x.name), ["echo"]);
  await c.request("tools/call", { name: "echo" });
  await c.next("notifications/tools/list_changed");
  assert.deepEqual((await c.request("tools/list")).result.tools.map((x) => x.name), ["echo", "fresh"]);
  await c.close();

  const later = client(t.env);
  await later.open();
  assert.deepEqual((await later.request("tools/list")).result.tools.map((x) => x.name), ["echo", "fresh"]);
  await later.close();
});

it("a call the server dies on is answered with an error, and the next call starts it again", async () => {
  const t = setup();
  const c = client(t.env, "0");
  await c.open();
  const dead = await Promise.race([c.request("tools/call", { name: "crash" }), sleep(8000)]);
  // A server that ends by itself leaves its child, which the proxy can no longer reach.
  const child = t.lastTree()[1];
  if (alive(child)) process.kill(child, "SIGKILL");
  assert.match(dead?.error?.message ?? "no answer", /real server stopped \(exit code 3\)/);
  assert.match(text(await c.request("tools/call", { name: "echo" })), /^echo/);
  assert.equal(t.starts().length, 2);
  await c.close();
});

it("the cache holds every page of a long tool list", async () => {
  const t = setup("a,b,c,d,e");
  const env = { ...t.env, FAKE_PAGE: "2" };
  await warmCache(env);
  const before = t.starts().length;
  const c = client(env);
  await c.open();
  const { tools, nextCursor } = (await c.request("tools/list")).result;
  assert.deepEqual([tools.map((x) => x.name), nextCursor, t.starts().length], [["a", "b", "c", "d", "e"], undefined, before]);
  await c.close();
});

it("a tool list that failed once is asked for again by the next session, and a good one stays", async () => {
  for (const page of ["", "2"]) {
    const t = setup("a,b,c");
    const broken = join(t.dir, "broken");
    const env = { ...t.env, FAKE_PAGE: page, FAKE_LIST_ERROR: broken };
    const names = async () => {
      const c = client(env);
      await c.open();
      const found = [];
      for (let cursor, more = true; more; more = cursor !== undefined) {
        const { result } = await c.request("tools/list", cursor && { cursor });
        found.push(...(result?.tools ?? []).map((x) => x.name));
        cursor = result?.nextCursor;
      }
      await c.request("tools/call", { name: "a" });
      await c.close();
      return found;
    };
    writeFileSync(broken, "");
    await names();
    rmSync(broken);
    assert.deepEqual(await names(), ["a", "b", "c"], `pages of ${page || "all"}`);
    writeFileSync(broken, "");
    await names();
    rmSync(broken);
    assert.deepEqual(await names(), ["a", "b", "c"], "a later failure leaves the list alone");
  }
});

it("tools a running server adds are still listed after its idle stop", async () => {
  const t = setup("echo");
  const c = client(t.env);
  await c.open();
  await c.request("tools/call", { name: "grow" });
  await c.next("notifications/tools/list_changed");
  const [pid] = t.lastTree();
  assert.ok(await until(() => !alive(pid)), "the server stops after idle");
  assert.deepEqual((await c.request("tools/list")).result.tools.map((x) => x.name), ["echo", "grown"]);
  assert.equal(t.starts().length, 1, "served from the cache");
  await c.close();
});

it("a client that speaks another protocol version is not answered from the cache of the first", async () => {
  const t = setup();
  await warmCache(t.env);
  const c = client(t.env, "0");
  const init = await c.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.protocolVersion, "2025-11-25");
  await c.close();
});

it("a server that ignores the polite stop is ended all the same", async () => {
  const t = setup();
  const c = client({ ...t.env, FAKE_DEAF: "1" });
  await c.open();
  await c.request("tools/call", { name: "echo" });
  const [pid] = t.lastTree();
  try {
    assert.ok(await until(() => !alive(pid), 10_000), "the server is gone");
  } finally {
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  await c.close();
});

it("a line that is not a message object, such as null, does not take the proxy down", async () => {
  const t = setup();
  const c = client(t.env, "0");
  await c.open();
  const res = await c.request("tools/call", { name: "null" });
  assert.equal(res.exit, undefined, `the proxy exited with code ${res.exit}`);
  assert.match(text(res), /^null/);
  await c.close();
});

// A crash skips the shutdown that stops the server tree. On Windows the proxy's job object then ends the
// server at once, and a child the server started detached, as launchers do, lives on holding its folder.
it("a proxy that dies of an error it did not expect still stops the server and its child", async () => {
  const t = setup();
  const crash = "data:text/javascript,setTimeout(()=>{throw new Error('boom')},1500)";
  const c = client(t.env, "0", undefined, ["--import", crash]);
  await c.open();
  await c.request("tools/call", { name: "echo" });
  const [pid, childPid] = t.lastTree();
  assert.ok(alive(pid) && alive(childPid));
  assert.ok(await until(() => c.proc.exitCode !== null), "the proxy died");
  assert.ok(await until(() => !alive(pid) && !alive(childPid)), `server ${alive(pid) ? "up" : "gone"}, child ${alive(childPid) ? "up" : "gone"}`);
});

// Claude Code acts on notifications/tools/list_changed only for a server that declared listChanged, and the proxy sends them itself.
it("a server that declares tools without listChanged is served with listChanged, from the server and from the cache", async () => {
  const t = setup();
  const env = { ...t.env, FAKE_PLAIN_TOOLS: "1" };
  const first = client(env, "0");
  const fresh = await first.open();
  assert.deepEqual(fresh.result.capabilities, { tools: { listChanged: true } });
  await first.request("tools/list");
  await first.close();
  const before = t.starts().length;
  const second = client(env, "0");
  const cached = await second.open();
  assert.equal(t.starts().length, before, "served from the cache");
  assert.deepEqual(cached.result.capabilities, { tools: { listChanged: true } });
  await second.close();
});

// An argument can carry a key (`--api-key ...`); the proxy needs it to start the server, and nowhere else.
it("the command's arguments are neither cached nor logged", async () => {
  const t = setup();
  const secret = "notARealKeyJustAMarker0123";
  const c = client(t.env, "0", [process.execPath, FAKE, "--api-key", secret]);
  await c.open();
  await c.request("tools/list");
  const cacheDir = join(t.dir, "empstack", "mcp-proxy", "cache");
  assert.ok(await until(() => existsSync(cacheDir) && readdirSync(cacheDir).some((f) => f.endsWith(".json"))));
  await c.request("tools/call", { name: "echo" });
  await c.close();
  for (const f of readdirSync(cacheDir)) assert.ok(!readFileSync(join(cacheDir, f), "utf8").includes(secret), `${f} holds the argument`);
  assert.match(c.stderr(), /starting real server/);
  assert.ok(!c.stderr().includes(secret), "the log holds the argument");
});

it("closing the proxy stops the real server tree", async () => {
  const t = setup();
  await warmCache(t.env);
  const c = client(t.env, "0");
  await c.open();
  await c.request("tools/call", { name: "echo" });
  const [pid, childPid] = t.lastTree();
  await c.close();
  assert.ok(await until(() => !alive(pid) && !alive(childPid)));
});

it("a server that cannot start fails the call, not the proxy", async () => {
  const t = setup();
  const proc = spawn(process.execPath, [PROXY, "--", join(t.dir, "missing-server.exe")], {
    env: t.env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  procs.add(proc);
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x" } })}\n`);
  assert.ok(await until(() => out.includes("\n")));
  assert.match(JSON.parse(out).error.message, /could not start the real server/);
  await stop(proc);
});

it("a server named -- is read as the name, and the next -- starts the command", async () => {
  const t = setup();
  const proc = spawn(process.execPath, [PROXY, "--idle-minutes", "0", "--name", "--", "--empty-args", "--", process.execPath, FAKE], {
    env: t.env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  procs.add(proc);
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } })}\n`);
  assert.ok(await until(() => out.includes("\n")));
  assert.equal(JSON.parse(out).result?.serverInfo.name, "fake");
  await stop(proc);
});

for (const viaCmd of [false, true]) {
  it(`a .cmd launcher ${viaCmd ? "under cmd /c " : ""}starts, and idle stops its tree`, async () => {
    const t = setup();
    const dir = mkdtempSync(join(tmpdir(), "mcp proxy cmd-"));
    dirs.push(dir);
    copyFileSync(FAKE, join(dir, "fake-server.mjs"));
    const launcher = join(dir, "fake server.cmd");
    writeFileSync(launcher, `@"${process.execPath}" "${join(dir, "fake-server.mjs")}"\r\n`);
    const c = client(t.env, IDLE_MINUTES, viaCmd ? ["cmd", "/c", launcher] : [launcher]);
    await c.open();
    assert.match(text(await c.request("tools/call", { name: "echo" })), /^echo/);
    const [pid, childPid] = t.lastTree();
    assert.ok(await until(() => !alive(pid) && !alive(childPid)), "the launcher's tree is gone after idle");
    await c.close();
  }, { skip: process.platform !== "win32" });
}

// Batch launchers that pass every argument they got to fake-server.mjs, `fake` being
// its path from the launcher's folder: one line, as npx.cmd ends, or inside an
// IF ( ... ) block, as older npm node_modules/.bin shims do.
const LAUNCHERS = {
  line: (fake) => `@"${process.execPath}" "%~dp0${fake}" %*\r\n`,
  // Names each argument, as a launcher that forwards only some does; batch names %1 to %9.
  numbered: (fake) => `@"${process.execPath}" "%~dp0${fake}" ${Array.from({ length: 9 }, (_, i) => `%${i + 1}`).join(" ")}\r\n`,
  block: (fake) =>
    `@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe" "%~dp0${fake}" %*\r\n) ELSE (\r\n  "${process.execPath}" "%~dp0${fake}" %*\r\n)\r\n`,
};
function launcherDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  copyFileSync(FAKE, join(dir, "fake-server.mjs"));
  return dir;
}

// npx is both npx.cmd and an extensionless sh script in Node's folder; cmd.exe runs npx.cmd.
it("a bare command finds name.cmd on PATH, not the extensionless file beside it", async () => {
  const t = setup();
  const dir = launcherDir("mcp-proxy-path-");
  writeFileSync(join(dir, "fake"), '#!/bin/sh\nexec node fake-server.mjs "$@"\n');
  writeFileSync(join(dir, "fake.cmd"), LAUNCHERS.line("fake-server.mjs"));
  const pathKey = Object.keys(t.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const env = { ...t.env, [pathKey]: `${dir}${delimiter}${t.env[pathKey] ?? ""}` };
  const c = client(env, "0", ["fake"]);
  await c.open();
  assert.match(text(await c.request("tools/call", { name: "echo" })), /^echo/);
  await c.close();
}, { skip: process.platform !== "win32" });

// A dot in the name is not an extension cmd.exe knows: `srv.v2` is still tried as srv.v2.cmd.
it("a bare command with a dot in its name finds name.cmd on PATH", async () => {
  const t = setup();
  const dir = launcherDir("mcp-proxy-dot-");
  writeFileSync(join(dir, "fake.v2.cmd"), LAUNCHERS.line("fake-server.mjs"));
  const pathKey = Object.keys(t.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const env = { ...t.env, [pathKey]: `${dir}${delimiter}${t.env[pathKey] ?? ""}` };
  const c = client(env, "0", ["fake.v2"]);
  await c.open();
  assert.match(text(await c.request("tools/call", { name: "echo" })), /^echo/);
  await c.close();
}, { skip: process.platform !== "win32" });

const ODD_ARGS = ["%PATH%", "trail\\", "next", 'say "hi"', 'back\\"q', "a&b|c<d>e", "x^y", "!bang!", "(x)", "a,b;c=d", "*?", "a b", "", "한글"];
for (const [kind, parts, body, args = ODD_ARGS] of [
  ["a .cmd launcher", ["launch.cmd"], LAUNCHERS.line("fake-server.mjs")],
  ["a .cmd launcher that names its arguments %1 %2 ...", ["numbered.cmd"], LAUNCHERS.numbered("fake-server.mjs"), ODD_ARGS.slice(0, 9)],
  ["an npm node_modules/.bin shim", ["node_modules", ".bin", "shim.cmd"], LAUNCHERS.block("..\\..\\fake-server.mjs")],
]) {
  it(`${kind} in a folder with spaces and Korean gets every argument as written`, async () => {
    const t = setup();
    const path = join(launcherDir("mcp proxy 한글 "), ...parts);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
    const env = { ...t.env, FAKE_ARGV: join(t.dir, "argv.json") };
    const c = client(env, "0", [path, ...args]);
    await c.open();
    assert.deepEqual(JSON.parse(readFileSync(env.FAKE_ARGV, "utf8")), args);
    await c.close();
  }, { skip: process.platform !== "win32" });
}

// The real npx, as Windows configs name it: npx.cmd beside node.exe, run through cmd.exe, which starts the package's bin through its own .cmd shim. The package is a local folder with spaces and Korean in its path, so nothing goes to the registry.
it("a bare npx runs a package through the real npx.cmd, and its server gets every argument as written", async () => {
  const t = setup();
  const dir = launcherDir("mcp proxy npx 한글 ");
  writeFileSync(join(dir, "bin.mjs"), '#!/usr/bin/env node\nimport "./fake-server.mjs";\n');
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fake-mcp", version: "1.0.0", type: "module", bin: { "fake-mcp": "bin.mjs" } }));
  const env = {
    ...t.env,
    FAKE_ARGV: join(t.dir, "argv.json"),
    npm_config_cache: join(t.dir, "npm-cache"),
    npm_config_update_notifier: "false",
    npm_config_audit: "false",
    npm_config_fund: "false",
  };
  const c = client(env, "0", ["npx", "-y", dir, ...ODD_ARGS]);
  await c.open();
  assert.deepEqual(JSON.parse(readFileSync(env.FAKE_ARGV, "utf8")), ODD_ARGS);
  assert.match(text(await c.request("tools/call", { name: "echo" })), /^echo/);
  await c.close();
}, { skip: process.platform !== "win32" });
