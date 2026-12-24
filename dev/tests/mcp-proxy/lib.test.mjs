import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NODE_FLAGS, PROXY_SOURCE, applyMcpIdle, desktopConfigPaths, isWrapped, parseMcpIdle, syncMcpIdle } from "../../../plugin/mcp-proxy/lib.mjs";

const WRAP = fileURLToPath(new URL("../../../plugin/mcp-proxy/wrap.mjs", import.meta.url));
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), "mcp-idle-test-"));
  dirs.push(d);
  return d;
};

const SERVERS = {
  comfy: { command: "cmd", args: ["/c", "C:\\tools\\comfy-mcp.cmd"], env: { COMFY_BIN: "C:\\comfy" } },
  windows: { env: { A: "1" }, command: "C:\\bin\\windows-mcp.exe", args: ["serve", "--exclude-tools", "PowerShell"] },
  bare: { command: "some-server" },
  typed: { type: "stdio", command: "uvx", args: ["thing"] },
  remote: { type: "http", url: "https://example.invalid/mcp" },
  sse: { type: "sse", url: "https://example.invalid/sse" },
};
const ORIGINAL = JSON.stringify({ globalShortcut: "", mcpServers: SERVERS, preferences: { x: 1 } }, null, 2) + "\n";
const OPTS = { proxyPath: "/home/u/.claude/empstack/mcp-proxy/proxy.mjs", node: "/usr/bin/node" };
const servers = (text) => JSON.parse(text).mcpServers;

test("the switch value reads as a time or off", () => {
  assert.deepEqual(parseMcpIdle("60m"), { minutes: 60 });
  assert.deepEqual(parseMcpIdle(" 90 "), { minutes: 90 });
  assert.deepEqual(parseMcpIdle("2h"), { minutes: 120 });
  assert.deepEqual(parseMcpIdle("OFF"), { off: true });
  for (const bad of ["", "0", "auto", "-5m", "60s", undefined]) assert.equal(parseMcpIdle(bad), null);
});

test("on wraps every stdio server and nothing else", () => {
  const out = servers(applyMcpIdle(ORIGINAL, "60m", OPTS));
  assert.deepEqual(out.windows, {
    env: { A: "1" },
    command: "/usr/bin/node",
    args: [...NODE_FLAGS, OPTS.proxyPath, "--idle-minutes", "60", "--name", "windows", "--", "C:\\bin\\windows-mcp.exe", "serve", "--exclude-tools", "PowerShell"],
  });
  assert.deepEqual(Object.keys(out.windows), ["env", "command", "args"]);
  assert.deepEqual(out.bare.args.slice(-2), ["--", "some-server"]);
  assert.ok(isWrapped(out.comfy) && isWrapped(out.typed));
  assert.deepEqual(out.remote, SERVERS.remote);
  assert.deepEqual(out.sse, SERVERS.sse);
  assert.deepEqual(JSON.parse(applyMcpIdle(ORIGINAL, "60m", OPTS)).preferences, { x: 1 });
});

test("applying the same value twice changes nothing the second time", () => {
  const once = applyMcpIdle(ORIGINAL, "60m", OPTS);
  assert.equal(applyMcpIdle(once, "60m", OPTS), undefined);
  assert.equal(applyMcpIdle(ORIGINAL, "off", OPTS), undefined);
});

test("off gives back the original bytes, whatever the file's format", () => {
  const formats = [
    ORIGINAL,
    JSON.stringify({ mcpServers: SERVERS }, null, 4).replace(/\n/g, "\r\n"),
    String.fromCharCode(0xfeff) + JSON.stringify({ mcpServers: SERVERS }, null, "\t") + "\n",
  ];
  for (const text of formats) {
    const wrapped = applyMcpIdle(text, "30m", OPTS);
    assert.ok(wrapped);
    assert.equal(applyMcpIdle(wrapped, "off", OPTS), text);
  }
});

test("a kept server stays direct, and one wrapped earlier is unwrapped", () => {
  const wrapped = applyMcpIdle(ORIGINAL, "60m", OPTS);
  const out = servers(applyMcpIdle(wrapped, "60m", { ...OPTS, keep: ["windows"] }));
  assert.deepEqual(out.windows, SERVERS.windows);
  assert.ok(isWrapped(out.comfy));
});

test("a new time, node or proxy path rewrites the wrapped entries", () => {
  const wrapped = applyMcpIdle(ORIGINAL, "60m", OPTS);
  const minutes = (text) => { const args = servers(text).bare.args; return args[args.indexOf("--idle-minutes") + 1]; };
  assert.equal(minutes(applyMcpIdle(wrapped, "2h", OPTS)), "120");
  assert.equal(servers(applyMcpIdle(wrapped, "60m", { ...OPTS, node: "/opt/node/bin/node" })).bare.command, "/opt/node/bin/node");
});

test("the proxy runs with the Node flags; an entry wrapped with other flags is rewritten, and unwraps to the same bytes", () => {
  const wrapped = applyMcpIdle(ORIGINAL, "60m", OPTS);
  assert.deepEqual(servers(wrapped).bare.args.slice(0, NODE_FLAGS.length + 1), [...NODE_FLAGS, OPTS.proxyPath]);
  const older = JSON.parse(wrapped);
  for (const entry of Object.values(older.mcpServers)) if (isWrapped(entry)) entry.args = entry.args.slice(NODE_FLAGS.length);
  const olderText = JSON.stringify(older, null, 2) + "\n";
  assert.ok(isWrapped(older.mcpServers.bare));
  assert.equal(applyMcpIdle(olderText, "60m", OPTS), wrapped);
  assert.equal(applyMcpIdle(olderText, "off", OPTS), ORIGINAL);
  assert.equal(applyMcpIdle(wrapped, "off", OPTS), ORIGINAL);
});

test("wrap and off round-trip an empty args list and a server named --", () => {
  const text = JSON.stringify({ mcpServers: { empty: { command: "npx", args: [] }, "--": { command: "npx", args: ["x"] }, none: { command: "uvx" } } }, null, 2) + "\n";
  const wrapped = applyMcpIdle(text, "60m", OPTS);
  assert.ok(Object.values(servers(wrapped)).every(isWrapped));
  assert.equal(applyMcpIdle(wrapped, "60m", OPTS), undefined);
  assert.equal(applyMcpIdle(wrapped, "off", OPTS), text);
  // args that are not a list is no entry the proxy can run, so it stays as it is.
  assert.equal(applyMcpIdle('{"mcpServers": {"odd": {"command": "x", "args": "y"}}}', "60m", OPTS), undefined);
});

// As the version with a 16 MB heap cap wrote them; the desktop configs out there hold these.
test("entries the previous version wrapped are rewritten and unwrap to the original", () => {
  const before = ["--lite-mode", "--max-semi-space-size=1", "--max-old-space-size=16", OPTS.proxyPath, "--idle-minutes", "60", "--name"];
  const original = { mcpServers: { windows: SERVERS.windows, bare: SERVERS.bare } };
  const old = {
    mcpServers: {
      windows: { env: { A: "1" }, command: OPTS.node, args: [...before, "windows", "--", SERVERS.windows.command, ...SERVERS.windows.args] },
      bare: { command: OPTS.node, args: [...before, "bare", "--", "some-server"] },
    },
  };
  const oldText = JSON.stringify(old, null, 2) + "\n";
  const originalText = JSON.stringify(original, null, 2) + "\n";
  assert.equal(applyMcpIdle(oldText, "off", OPTS), originalText);
  assert.equal(applyMcpIdle(oldText, "60m", OPTS), applyMcpIdle(originalText, "60m", OPTS));
});

test("text that does not parse, an invalid value, or no mcpServers gives undefined", () => {
  assert.equal(applyMcpIdle("{ not json", "60m", OPTS), undefined);
  assert.equal(applyMcpIdle(ORIGINAL, "soon", OPTS), undefined);
  assert.equal(applyMcpIdle('{"preferences": {}}', "60m", OPTS), undefined);
  assert.equal(applyMcpIdle('{"mcpServers": []}', "60m", OPTS), undefined);
});

function touch(path, text = ORIGINAL) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("configs are found where each platform's desktop app keeps them", () => {
  const home = tempDir();
  const roaming = join(home, "AppData", "Roaming");
  const local = join(home, "AppData", "Local");
  touch(join(roaming, "Claude", ".user-data-left.claude_abc123"), "");
  const packaged = touch(join(local, "Claude-Data", "claude_abc123", "claude_desktop_config.json"));
  const msix = touch(join(local, "Packages", "Claude_abc123", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"));
  touch(join(local, "Claude-Data", "README.txt"), "");
  const env = { APPDATA: roaming, LOCALAPPDATA: local };
  assert.deepEqual(desktopConfigPaths({ env, platform: "win32", home }), [packaged, msix]);
  const classic = touch(join(roaming, "Claude", "claude_desktop_config.json"));
  assert.deepEqual(desktopConfigPaths({ env, platform: "win32", home }), [classic, packaged, msix]);

  const mac = touch(join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"));
  assert.deepEqual(desktopConfigPaths({ env: {}, platform: "darwin", home }), [mac]);
  const linux = touch(join(home, "xdg", "Claude", "claude_desktop_config.json"));
  assert.deepEqual(desktopConfigPaths({ env: { XDG_CONFIG_HOME: join(home, "xdg") }, platform: "linux", home }), [linux]);
  assert.deepEqual(desktopConfigPaths({ env: {}, platform: "linux", home }), []);
});

test("sync wraps, keeps the first backup, follows new servers, and off restores the file", () => {
  const home = tempDir();
  const env = { CLAUDE_CONFIG_DIR: join(home, "claude config") };
  const config = touch(join(home, "Claude", "claude_desktop_config.json"));
  const sync = (value, keep) => syncMcpIdle({ value, keep, env, home, node: "/usr/bin/node", paths: [config] });

  const first = sync("60m");
  assert.deepEqual(first.changed.map((c) => c.wrapped), [["comfy", "windows", "bare", "typed"]]);
  const proxy = join(home, "claude config", "empstack", "mcp-proxy", "proxy.mjs");
  assert.ok(existsSync(proxy));
  assert.equal(servers(readFileSync(config, "utf8")).bare.args[NODE_FLAGS.length], proxy);
  assert.equal(readFileSync(`${config}.empstack-backup`, "utf8"), ORIGINAL);

  assert.deepEqual(sync("60m"), { changed: [], failed: [] });

  // The proxy an older empstack installed.
  writeFileSync(proxy, "// old\n");
  sync("60m");
  assert.deepEqual(readFileSync(proxy), readFileSync(PROXY_SOURCE));

  // The app or the person adds a server; the next sync wraps it and keeps the first backup.
  const now = JSON.parse(readFileSync(config, "utf8"));
  now.mcpServers.added = { command: "new-server" };
  writeFileSync(config, JSON.stringify(now, null, 2) + "\n");
  assert.deepEqual(sync("60m").changed[0].wrapped, ["added"]);
  assert.equal(readFileSync(`${config}.empstack-backup`, "utf8"), ORIGINAL);

  const off = sync("off");
  assert.deepEqual(off.changed[0].unwrapped, ["comfy", "windows", "bare", "typed", "added"]);
  const restored = JSON.parse(ORIGINAL);
  restored.mcpServers.added = { command: "new-server" };
  assert.equal(readFileSync(config, "utf8"), JSON.stringify(restored, null, 2) + "\n");
});

test("sync leaves a config that does not parse, and does nothing for an invalid value", () => {
  const home = tempDir();
  const broken = touch(join(home, "a", "claude_desktop_config.json"), "{ broken");
  const res = syncMcpIdle({ value: "60m", env: { CLAUDE_CONFIG_DIR: join(home, "c") }, home, node: "node", paths: [broken] });
  assert.deepEqual(res.failed, [{ path: broken, reason: "does not parse as JSON" }]);
  assert.equal(readFileSync(broken, "utf8"), "{ broken");
  assert.ok(!existsSync(`${broken}.empstack-backup`));
  assert.deepEqual(syncMcpIdle({ value: "later", home, paths: [broken] }), { changed: [], failed: [] });
});

test("the CLI dry run does not print an entry's env values", () => {
  const home = tempDir();
  const token = "ghp_notARealTokenJustAMarker0123456789";
  const config = join(home, "claude_desktop_config.json");
  writeFileSync(config, JSON.stringify({ mcpServers: { github: { command: "npx", args: ["-y", "gh-mcp"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: token } } } }, null, 2));
  const out = execFileSync(process.execPath, [WRAP, "--dry-run", "--node", "node", config], { env: { ...process.env, CLAUDE_CONFIG_DIR: home }, encoding: "utf8" });
  assert.match(out, /would wrap github/);
  assert.match(out, /GITHUB_PERSONAL_ACCESS_TOKEN/);
  assert.ok(!out.includes(token), "the token is not in the output");
});

test("the CLI dry run prints the diff and writes nothing; a real run wraps", () => {
  const home = tempDir();
  const config = touch(join(home, "claude_desktop_config.json"));
  const run = (...args) =>
    execFileSync(process.execPath, [WRAP, ...args, config], { env: { ...process.env, CLAUDE_CONFIG_DIR: home }, encoding: "utf8" });
  const dry = run("--dry-run", "--node", "node");
  assert.match(dry, /would wrap comfy, windows, bare, typed/);
  assert.match(dry, /^- {3}"command": "C:\\\\bin\\\\windows-mcp\.exe",$/m);
  assert.equal(readFileSync(config, "utf8"), ORIGINAL);
  assert.match(run("--keep", "comfy", "--node", "node"), /wrapped windows, bare, typed/);
  assert.match(run("--undo"), /unwrapped windows, bare, typed/);
  assert.equal(readFileSync(config, "utf8"), ORIGINAL);
});
