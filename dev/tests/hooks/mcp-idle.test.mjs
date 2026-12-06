import assert from "node:assert/strict";
import { test } from "node:test";
import { applyMcpIdle, isTemporaryNode, isWrapped, nodeCandidates, pickNode, planMcpIdle, wrappedNodes } from "../../../plugin/hooks/lib/mcp-idle.mjs";

const PROXY = "/home/u/.claude/empstack/mcp-proxy/proxy.mjs";
const STABLE = "/usr/bin/node";
const OTHER = "/opt/node/bin/node";
const FNM = "/run/user/1000/fnm_multishells/4242_1733400000000/bin/node";
const config = (servers) => `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
const servers = (text) => JSON.parse(text).mcpServers;
const ORIGINAL = config({ files: { command: "files-mcp", args: ["--root", "/x"] }, bare: { command: "some-server" } });

test("an fnm per-shell link, a temp folder and a run's .bin folder are temporary nodes; an install is not", () => {
  for (const path of [
    FNM,
    "C:\\Users\\me\\AppData\\Local\\fnm_multishells\\4242_1733400000000\\node.exe",
    "C:\\Users\\me\\AppData\\Local\\Temp\\bun-node-1a2b\\node.exe",
    "/tmp/bun-node-1a2b/node",
    "/var/folders/xy/T/node",
    "/home/me/proj/node_modules/.bin/node",
    "/usr/lib/node_modules/npm/bin/node-gyp-bin/node",
  ])
    assert.ok(isTemporaryNode(path), path);
  assert.ok(isTemporaryNode("D:\\scratch\\x\\node.exe", ["D:\\scratch\\"]));
  for (const path of [STABLE, "C:\\Program Files\\nodejs\\node.exe", "/home/me/.volta/bin/node", "/home/me/.local/share/fnm/aliases/default/bin/node", "/home/me/.nvm/versions/node/v24.11.0/bin/node"])
    assert.ok(!isTemporaryNode(path), path);
});

test("the first stable node on PATH is chosen over an earlier temporary one, and a temporary one only when nothing else is there", () => {
  assert.equal(pickNode([FNM, STABLE]), STABLE);
  assert.equal(pickNode([FNM]), FNM);
  assert.equal(pickNode([]), undefined);
});

test("PATH folders are looked in, in order, then fnm's default alias", () => {
  assert.deepEqual(nodeCandidates({ path: "/a/bin:/b/", isWindows: false, fnmDir: "/home/me/.fnm" }), ["/a/bin/node", "/b/node", "/home/me/.fnm/aliases/default/bin/node"]);
  assert.deepEqual(nodeCandidates({ path: "C:\\a;;C:\\b\\", isWindows: true }), ["C:\\a\\node.exe", "C:\\b\\node.exe"]);
});

test("a wrapped entry keeps its node while that file exists, so a session whose PATH finds another node changes nothing", () => {
  const wrapped = applyMcpIdle(ORIGINAL, "60m", { proxyPath: PROXY, node: STABLE });
  assert.deepEqual(wrappedNodes(wrapped), [STABLE]);
  assert.equal(planMcpIdle(wrapped, "60m", { proxyPath: PROXY, node: OTHER, liveNodes: [STABLE] }), undefined);
  // A new time still rewrites, with the node the entry had.
  assert.equal(servers(applyMcpIdle(wrapped, "2h", { proxyPath: PROXY, node: OTHER, liveNodes: [STABLE] })).files.command, STABLE);
  // A server added later gets the node this session found.
  const added = JSON.parse(wrapped);
  added.mcpServers.added = { command: "new-server" };
  const plan = planMcpIdle(config(added.mcpServers), "60m", { proxyPath: PROXY, node: OTHER, liveNodes: [STABLE] });
  assert.deepEqual(plan.wrapped, ["added"]);
  assert.equal(servers(plan.text).files.command, STABLE);
  assert.equal(servers(plan.text).added.command, OTHER);
});

test("a wrapped entry whose node is gone, or temporary while a stable one is found, gets the node found", () => {
  const wrapped = applyMcpIdle(ORIGINAL, "60m", { proxyPath: PROXY, node: STABLE });
  assert.equal(servers(applyMcpIdle(wrapped, "60m", { proxyPath: PROXY, node: OTHER, liveNodes: [] })).files.command, OTHER);
  const onFnm = applyMcpIdle(ORIGINAL, "60m", { proxyPath: PROXY, node: FNM });
  assert.equal(servers(applyMcpIdle(onFnm, "60m", { proxyPath: PROXY, node: STABLE, liveNodes: [FNM] })).files.command, STABLE);
  // With only another temporary node found, the live one stays: two shells do not trade it back and forth.
  const otherShell = FNM.replace("4242_", "5151_");
  assert.equal(planMcpIdle(onFnm, "60m", { proxyPath: PROXY, node: otherShell, liveNodes: [FNM] }), undefined);
});

const FOREIGN = { command: "node", args: ["/opt/mcp-proxy/proxy.mjs", "--", "python", "-m", "srv"] };

test("someone else's mcp-proxy/proxy.mjs is not empstack's: off leaves it, and on wraps it rather than replacing it", () => {
  const text = config({ theirs: FOREIGN });
  assert.ok(!isWrapped(FOREIGN));
  assert.equal(applyMcpIdle(text, "off", { proxyPath: PROXY, node: STABLE }), undefined);
  const wrapped = servers(applyMcpIdle(text, "60m", { proxyPath: PROXY, node: STABLE })).theirs;
  assert.equal(wrapped.command, STABLE);
  assert.deepEqual(wrapped.args.slice(-7), ["--", "node", "/opt/mcp-proxy/proxy.mjs", "--", "python", "-m", "srv"]);
  assert.equal(applyMcpIdle(config({ theirs: wrapped }), "off", { proxyPath: PROXY, node: STABLE }), text);
});

test("empstack's proxy counts as wrapped under any config folder, and at another path only with its --idle-minutes", () => {
  const under = (proxy, options) => ({ command: STABLE, args: ["--lite-mode", proxy, ...options, "--", "srv"] });
  assert.ok(isWrapped(under("D:\\claude config\\empstack\\mcp-proxy\\proxy.mjs", ["--name", "x"])));
  assert.ok(isWrapped(under("/plugins/cache/empstack/empstack/0.15.51/mcp-proxy/proxy.mjs", ["--idle-minutes", "60", "--name", "x"])));
  assert.ok(!isWrapped(under("/plugins/cache/other/mcp-proxy/proxy.mjs", ["--name", "x"])));
  assert.equal(applyMcpIdle(config({ s: under("/elsewhere/mcp-proxy/proxy.mjs", ["--idle-minutes", "60", "--name", "s"]) }), "off", { proxyPath: PROXY, node: STABLE }), config({ s: { command: "srv" } }));
});
