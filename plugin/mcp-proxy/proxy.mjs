#!/usr/bin/env node
// Stdio MCP idle proxy, launched by the MCP client in place of a heavy server:
//   node proxy.mjs [--idle-minutes 60] [--name label] [--empty-args] -- <real command> [real args...]
// `--empty-args` only marks a config entry whose args were [], so unwrapping gives them back.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join } from "node:path";

const WIN = process.platform === "win32";
const OWN_ID = "empstack-proxy-";
const HANDSHAKE_MS = 120_000;
const LIST_MS = 30_000;

const LISTS = {
  "tools/list": { key: "tools", capability: "tools", changed: "notifications/tools/list_changed" },
  "prompts/list": { key: "prompts", capability: "prompts", changed: "notifications/prompts/list_changed" },
  "resources/list": { key: "resources", capability: "resources", changed: "notifications/resources/list_changed" },
  "resources/templates/list": { key: "resourceTemplates", capability: "resources", changed: "notifications/resources/list_changed" },
};
const SERVER_LIST_CHANGED = new Set(Object.values(LISTS).map((l) => l.changed));

// The proxy's options that take a value. The `--` that starts the real command is the
// first one in option position, so a value such as `--name --` is not mistaken for it.
const VALUE_OPTIONS = new Set(["--idle-minutes", "--name"]);

function parseArgs(argv, env) {
  let sep = 0;
  while (sep < argv.length && argv[sep] !== "--") sep += VALUE_OPTIONS.has(argv[sep]) ? 2 : 1;
  if (sep >= argv.length - 1) {
    process.stderr.write("usage: proxy.mjs [--idle-minutes N] [--name label] -- <command> [args...]\n");
    process.exit(2);
  }
  const opts = { idleMinutes: Number(env.EMPSTACK_MCP_IDLE_MINUTES ?? 60), name: "" };
  const flags = argv.slice(0, sep);
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === "--idle-minutes") opts.idleMinutes = Number(flags[++i]);
    else if (flags[i] === "--name") opts.name = flags[++i] ?? "";
  }
  if (!Number.isFinite(opts.idleMinutes) || opts.idleMinutes < 0) {
    process.stderr.write("--idle-minutes must be a number >= 0 (0 never stops the server)\n");
    process.exit(2);
  }
  const [command, ...args] = argv.slice(sep + 1);
  return { ...opts, command, args };
}

const cfg = parseArgs(process.argv.slice(2), process.env);
const label = cfg.name || basename(cfg.command).replace(/\.[^.]*$/, "");
const idleMs = Math.min(cfg.idleMinutes * 60_000, 2 ** 31 - 1); // a longer timer fires at once; this is 24 days
const log = (text) => process.stderr.write(`[empstack mcp-proxy ${label}] ${text}\n`);


const cacheFile = (() => {
  const dir =
    process.env.EMPSTACK_MCP_PROXY_CACHE ||
    join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "empstack", "mcp-proxy", "cache");
  const key = createHash("sha256").update(JSON.stringify([cfg.command, ...cfg.args])).digest("hex").slice(0, 16);
  return join(dir, `${label.replace(/[^\w.-]/g, "_")}-${key}.json`);
})();

// A list the server could not give, which says nothing of the tools it has. "Method not found" is an answer.
const isFailed = (list) => list.error !== undefined && list.error.code !== -32601;

function readCache() {
  try {
    const c = JSON.parse(readFileSync(cacheFile, "utf8"));
    if (c?.v !== 1 || !c.initialize || !c.lists) return null;
    for (const [method, list] of Object.entries(c.lists)) if (isFailed(list)) delete c.lists[method];
    return c;
  } catch {
    return null;
  }
}

function writeCache(c) {
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(c));
    renameSync(tmp, cacheFile);
  } catch (err) {
    log(`cache write failed: ${err.message}`);
  }
}


// Each chunk is searched once for line ends; the pieces of a long line (a base64
// screenshot can be tens of MB) are joined only when its end arrives.
function readLines(stream, onMessage) {
  let pending = [];
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    let start = 0;
    for (let i = chunk.indexOf("\n"); i >= 0; i = chunk.indexOf("\n", start)) {
      pending.push(chunk.slice(start, i));
      start = i + 1;
      const line = pending.join("").trim();
      pending = [];
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        log(`dropped a line that is not JSON: ${line.slice(0, 80)}`);
        continue;
      }
      if (msg === null || typeof msg !== "object" || Array.isArray(msg)) {
        log(`dropped a line that is not a message object: ${line.slice(0, 80)}`);
        continue;
      }
      onMessage(msg);
    }
    if (start < chunk.length) pending.push(chunk.slice(start));
  });
}

const write = (stream, msg) => stream.write(`${JSON.stringify(msg)}\n`);
const toClient = (msg) => write(process.stdout, msg);
const reply = (id, result) => toClient({ jsonrpc: "2.0", id, result });
const replyError = (id, message, code = -32603) => toClient({ jsonrpc: "2.0", id, error: { code, message } });


// As cmd.exe finds a command: a bare name without an extension is tried only with the
// PATHEXT extensions, so `npx` is npx.cmd, not the extensionless sh script beside it.
// A dot in the name may not be an extension, so `srv.v2` is tried as srv.v2.cmd too.
function which(command) {
  const hasDir = /[\\/]/.test(command);
  const pathext = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const exts = extname(command) ? ["", ...pathext] : hasDir ? [...pathext, ""] : pathext;
  const dirs = hasDir ? [""] : (process.env.PATH || "").split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const p = dir ? join(dir, command + ext) : command + ext;
      try {
        if (statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return null;
}

// Quoting for `cmd /d /s /c "<line>"`, as cross-spawn does for npm shims: MSVCRT quoting, then every cmd metacharacter gets a ^ twice, once for cmd /c
// and once for the batch file, which parses its arguments again at `%*`. Otherwise an odd number of quotes flips cmd's quote state there and a later `&` or `|` splits the command.
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
const cmdEscape = (s) => s.replace(CMD_META, "^$1");
const msvcrtQuote = (a) => `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`;

// Node cannot spawn .cmd or .bat files directly, so those go through cmd.exe.
function launchSpec(command, args) {
  if (!WIN) return { file: command, argv: args, verbatim: false };
  const found = which(command) || command;
  if (/\.(cmd|bat)$/i.test(found)) {
    const line = [cmdEscape(found), ...args.map((a) => cmdEscape(cmdEscape(msvcrtQuote(a))))].join(" ");
    return { file: process.env.ComSpec || "cmd.exe", argv: ["/d", "/s", "/c", `"${line}"`], verbatim: true };
  }
  return { file: found, argv: args, verbatim: false };
}

// Launchers (cmd /c, uv shims) spawn the real interpreter as a child, so stop the tree.
function killTree(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  if (WIN) {
    spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () =>
      proc.kill(),
    );
    return;
  }
  proc.stdin.destroy();
  const signal = (sig) => {
    try {
      process.kill(-proc.pid, sig);
    } catch {}
  };
  signal("SIGTERM");
  setTimeout(() => proc.exitCode === null && proc.signalCode === null && signal("SIGKILL"), 3000).unref();
}


let cache = readCache();
let clientInit = null; // the client's initialize params, replayed to every real server start
let clientReady = false;
let logLevel = null;
const served = new Set(); // list methods the client has received, so a change is worth announcing
const open = new Map(); // client request id -> { server, method }, server null while queued
let server = null; // { proc, state: "starting" | "ready" | "stopping", own, ready, exited, initResult }
let ownSeq = 0;
let idleTimer = null;
let shuttingDown = false;

function armIdle() {
  clearTimeout(idleTimer);
  if (!idleMs || !server || server.state !== "ready" || open.size) return;
  idleTimer = setTimeout(() => {
    log(`idle for ${cfg.idleMinutes} min, stopping the real server (pid ${server.proc.pid})`);
    stopServer();
  }, idleMs);
}

function request(s, method, params, timeoutMs) {
  const id = `${OWN_ID}${++ownSeq}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.own.delete(id);
      reject(new Error(`${method} got no answer in ${timeoutMs / 1000}s`));
    }, timeoutMs);
    s.own.set(id, {
      resolve: (msg) => (clearTimeout(timer), resolve(msg)),
      reject: (err) => (clearTimeout(timer), reject(err)),
    });
    write(s.proc.stdin, { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
  });
}

function ensureServer() {
  if (server?.state === "stopping") return server.exited.then(ensureServer);
  if (!server) server = startServer();
  return server.ready;
}

function startServer() {
  const spec = launchSpec(cfg.command, cfg.args);
  const proc = spawn(spec.file, spec.argv, {
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
    windowsVerbatimArguments: spec.verbatim,
    detached: !WIN, // own process group, so the whole tree can be signalled
  });
  const s = { proc, state: "starting", own: new Map(), initResult: null };
  let gone;
  s.exited = new Promise((resolve) => (gone = resolve));
  const onGone = (why) => {
    if (s.state === "gone") return;
    s.state = "gone";
    if (server === s) server = null;
    clearTimeout(idleTimer);
    log(`real server stopped (${why})`);
    for (const p of s.own.values()) p.reject(new Error(`real server stopped (${why})`));
    s.own.clear();
    for (const [id, o] of open) {
      if (o.server !== s) continue;
      open.delete(id);
      replyError(id, `real server stopped (${why})`);
    }
    gone();
  };
  proc.on("error", (err) => onGone(err.message));
  // "exit" can come before stdout has been read to its end, which would drop the last answer.
  proc.on("exit", (code, sig) => {
    const why = sig ? `signal ${sig}` : `exit code ${code}`;
    if (proc.stdout.readableEnded) return onGone(why);
    const late = setTimeout(() => onGone(why), 2000);
    proc.stdout.once("end", () => {
      clearTimeout(late);
      onGone(why);
    });
  });
  proc.stdin.on("error", () => {});
  readLines(proc.stdout, (msg) => onServer(s, msg));
  log(`starting real server: ${cfg.command}`);

  s.ready = (async () => {
    const init = await request(s, "initialize", clientInit ?? defaultInit(), HANDSHAKE_MS);
    if (init.error) throw new Error(`real server refused initialize: ${init.error.message}`);
    s.initResult = init.result;
    write(proc.stdin, { jsonrpc: "2.0", method: "notifications/initialized" });
    if (logLevel) request(s, "logging/setLevel", { level: logLevel }, LIST_MS).catch(() => {});
    s.state = "ready";
    log(`real server ready (pid ${proc.pid})`);
    refreshCache(s, true).catch((err) => log(`cache refresh failed: ${err.message}`));
    armIdle();
    return s;
  })();
  s.ready.catch((err) => {
    log(err.message);
    if (s.state !== "gone") stopServer(s);
  });
  return s;
}

function stopServer(s = server) {
  if (!s || s.state === "stopping" || s.state === "gone") return;
  s.state = "stopping";
  killTree(s.proc);
}

const defaultInit = () => ({
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "empstack-mcp-proxy", version: "1" },
});

async function listAll(s, method) {
  const { key, capability } = LISTS[method];
  if (!s.initResult.capabilities?.[capability]) return { error: { code: -32601, message: "Method not found" } };
  const first = await request(s, method, undefined, LIST_MS);
  if (first.error) return { error: first.error };
  const result = { ...first.result };
  for (let page = 0; result.nextCursor && page < 100; page++) {
    const next = await request(s, method, { cursor: result.nextCursor }, LIST_MS);
    if (next.error) return { error: next.error };
    result[key] = [...(result[key] ?? []), ...(next.result[key] ?? [])];
    result.nextCursor = next.result.nextCursor;
  }
  delete result.nextCursor;
  return { result };
}

async function refreshCache(s, announce) {
  const old = cache;
  const lists = {};
  for (const method of Object.keys(LISTS)) {
    const list = await listAll(s, method);
    // Kept, a failure would hide the tools from every later session, since only a tool call starts the server. Without a list the next one asks.
    lists[method] = isFailed(list) ? old?.lists[method] : list;
  }
  if (s.state === "gone") return;
  cache = {
    v: 1,
    protocolVersion: (clientInit ?? defaultInit()).protocolVersion,
    initialize: s.initResult,
    lists,
  };
  writeCache(cache);
  if (!announce || !clientReady || !old) return;
  const changed = new Set();
  for (const method of Object.keys(LISTS)) {
    if (served.has(method) && JSON.stringify(old.lists[method]) !== JSON.stringify(lists[method])) {
      changed.add(LISTS[method].changed);
    }
  }
  for (const method of changed) toClient({ jsonrpc: "2.0", method });
}


function onServer(s, msg) {
  if (msg.method === undefined) {
    const own = s.own.get(msg.id);
    if (own) {
      s.own.delete(msg.id);
      own.resolve(msg);
      return;
    }
    if (open.get(msg.id)?.server === s) {
      open.delete(msg.id);
      toClient(msg);
      armIdle();
    }
    return;
  }
  if (msg.id === undefined && SERVER_LIST_CHANGED.has(msg.method)) {
    refreshCache(s, false).catch((err) => log(`cache refresh failed: ${err.message}`));
  }
  toClient(msg); // the server's own requests (sampling, roots, elicitation) and notifications
}

function forward(msg) {
  clearTimeout(idleTimer);
  open.set(msg.id, { server: null, method: msg.method });
  ensureServer().then(
    (s) => {
      if (!open.has(msg.id)) return;
      if (s.state !== "ready") {
        open.delete(msg.id);
        return replyError(msg.id, "real server stopped before the request could be sent");
      }
      open.get(msg.id).server = s;
      write(s.proc.stdin, msg);
    },
    (err) => {
      if (!open.delete(msg.id)) return;
      replyError(msg.id, `could not start the real server: ${err.message}`);
      armIdle();
    },
  );
}

// A cancelled request is no longer open, so it no longer holds off the idle stop. One
// still queued behind the server's start is never sent; forward() finds it gone.
function cancel(msg) {
  const o = open.get(msg.params?.requestId);
  if (o) open.delete(msg.params.requestId);
  const s = o ? o.server : server;
  if (s?.state === "ready") write(s.proc.stdin, msg);
  armIdle();
}

const cacheFits = (params) => cache && cache.protocolVersion === params?.protocolVersion;

const LIST_HANDLER = (msg) => {
  served.add(msg.method);
  const hit = cache?.lists[msg.method];
  if (server?.state === "ready" || msg.params?.cursor || !hit) return forward(msg);
  if (hit.error) return toClient({ jsonrpc: "2.0", id: msg.id, error: hit.error });
  reply(msg.id, hit.result);
};

// The proxy sends the list_changed notifications itself, and a client such as Claude Code
// acts on them only for a capability that declared listChanged, which servers often omit.
function announcing(init) {
  const capabilities = { ...init.capabilities };
  for (const key of new Set(Object.values(LISTS).map((l) => l.capability))) {
    if (capabilities[key]) capabilities[key] = { ...capabilities[key], listChanged: true };
  }
  return { ...init, capabilities };
}

const REQUESTS = {
  initialize(msg) {
    clientInit = msg.params;
    if (cacheFits(msg.params)) return reply(msg.id, announcing(cache.initialize));
    ensureServer().then(
      (s) => reply(msg.id, announcing(s.initResult)),
      (err) => replyError(msg.id, `could not start the real server: ${err.message}`),
    );
  },
  ping: (msg) => reply(msg.id, {}),
  "logging/setLevel"(msg) {
    logLevel = msg.params?.level ?? null;
    if (server?.state === "ready") request(server, "logging/setLevel", msg.params, LIST_MS).catch(() => {});
    reply(msg.id, {});
  },
  ...Object.fromEntries(Object.keys(LISTS).map((m) => [m, LIST_HANDLER])),
};

function onClient(msg) {
  if (msg.method === undefined) {
    if (server && server.state !== "gone") write(server.proc.stdin, msg);
    return;
  }
  if (msg.id === undefined) {
    if (msg.method === "notifications/initialized") clientReady = true;
    else if (msg.method === "notifications/cancelled") cancel(msg);
    else if (server?.state === "ready") write(server.proc.stdin, msg);
    return;
  }
  (REQUESTS[msg.method] ?? forward)(msg);
}


async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const s = server;
  if (s) {
    stopServer(s);
    await Promise.race([s.exited, new Promise((r) => setTimeout(r, 5000))]);
  }
  process.exit(0);
}

process.stdout.on("error", shutdown);
process.stdin.on("end", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
// A crash skips shutdown(). On Windows the proxy's job object would then end the server at once,
// leaving any child it started detached running, so stop the tree before exiting.
process.on("uncaughtException", (err) => {
  log(`crashed: ${err?.stack ?? err}`);
  const proc = server?.proc;
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    if (WIN) spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else {
      try {
        process.kill(-proc.pid, "SIGTERM");
      } catch {}
    }
  }
  process.exit(1);
});
readLines(process.stdin, onClient);
