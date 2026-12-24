// A small stdio MCP server for the proxy tests.
// FAKE_LOG: file that gets "start <pid> <childPid>" on each start.
// FAKE_TOOLS: file holding comma-separated tool names, read at start.
// FAKE_CALLS (optional): file that gets the name of each tool called.
// FAKE_PLAIN_TOOLS (optional): declare `tools: {}`, as a server does that never sets listChanged.
// FAKE_LIST_ERROR (optional): a file; while it is there, tools/list fails from the second page on, or at once without pages.
// FAKE_PAGE (optional): how many tools each page of tools/list holds.
// FAKE_DEAF (optional): keep running at the end of stdin and at SIGTERM.
// FAKE_ARGV (optional): file that gets this server's arguments as JSON.
// It spawns one long-lived child, as launchers do, so the tests can see the tree die.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

// Detached on Windows, where a node parent would otherwise take it down through its
// job object. A launcher's python child outlives its parent the same way.
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], { stdio: "ignore", detached: process.platform === "win32" });
appendFileSync(process.env.FAKE_LOG, `start ${process.pid} ${child.pid}\n`);
if (process.env.FAKE_ARGV) writeFileSync(process.env.FAKE_ARGV, JSON.stringify(process.argv.slice(2)));
const tools = readFileSync(process.env.FAKE_TOOLS, "utf8")
  .trim()
  .split(",")
  .map((name) => ({ name, description: `tool ${name}`, inputSchema: { type: "object" } }));

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
const waiting = new Map();
let seq = 0;

const handlers = {
  initialize: (p) => ({
    protocolVersion: p.protocolVersion,
    capabilities: { tools: process.env.FAKE_PLAIN_TOOLS ? {} : { listChanged: true } },
    serverInfo: { name: "fake", version: "1" },
  }),
  "tools/list": (p) => {
    const size = Number(process.env.FAKE_PAGE) || tools.length;
    const end = Number(p.cursor ?? 0) + size;
    if ((p.cursor || size >= tools.length) && process.env.FAKE_LIST_ERROR && existsSync(process.env.FAKE_LIST_ERROR)) throw new Error("no key");
    return { tools: tools.slice(end - size, end), ...(end < tools.length && { nextCursor: String(end) }) };
  },
  "tools/call": async (p) => {
    if (process.env.FAKE_CALLS) appendFileSync(process.env.FAKE_CALLS, `${p.name}\n`);
    if (p.name === "hang") return new Promise(() => {});
    if (p.name === "crash") process.exit(3);
    if (p.name === "grow") {
      tools.push({ name: "grown", description: "tool grown", inputSchema: { type: "object" } });
      send({ method: "notifications/tools/list_changed" });
    }
    if (p.name === "big") return { content: [{ type: "image", mimeType: "image/png", data: "A".repeat(p.arguments.bytes) }] };
    if (p.name === "null") process.stdout.write("null\n");
    if (p.name === "ask") {
      const id = `ask-${++seq}`;
      const answer = new Promise((resolve) => waiting.set(id, resolve));
      send({ id, method: "roots/list" });
      const { result } = await answer;
      return { content: [{ type: "text", text: `roots ${result.roots.length}` }] };
    }
    return { content: [{ type: "text", text: `${p.name} ${JSON.stringify(p.arguments ?? {})} pid ${process.pid}` }] };
  },
};

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
    const msg = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (msg.method === undefined) {
      waiting.get(msg.id)?.(msg);
      continue;
    }
    if (msg.id === undefined) continue;
    const handler = handlers[msg.method];
    if (!handler) send({ id: msg.id, error: { code: -32601, message: "Method not found" } });
    else Promise.resolve(msg.params ?? {}).then(handler).then((result) => send({ id: msg.id, result }), (e) => send({ id: msg.id, error: { code: -32603, message: e.message } }));
  }
});
if (process.env.FAKE_DEAF) {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1e9);
}
process.stdin.on("end", () => {
  if (process.env.FAKE_DEAF) return;
  child.kill();
  process.exit(0);
});
