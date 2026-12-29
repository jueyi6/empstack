// A process of its own, started by agy.ts: serves Claude's Messages API on 127.0.0.1 for Gemini subagents, each task done by Google's Antigravity CLI on the
// person's own Google plan (lib/agy-bridge.mjs). Arguments: the agy program, empstack's data folder. The first output line is JSON, { port, token } or
// { reason }. Later lines: { ask: { id, cwd, step } } for a step agy wants to take, or with the kind `repository` before it starts where files
// of the repository name programs it would run, answered by a line { id, isAllowed } on the input;
// { unask: id } when its task ended first; { limits } after each task;
// { lost } (guest-server.mjs). Ends with its input.
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { agyBridge } from "./lib/agy-bridge.mjs";
import { programFiles } from "./lib/agy-programs.mjs";
import { SETTINGS, limitsOf } from "./lib/agy.mjs";
import { reasonOf } from "./lib/guest-messages.mjs";
import { newId, say, serve } from "./lib/guest-server.mjs";
import { rpcProcess } from "./lib/rpc-process.mjs";

const ENDS_MS = 1500;
const USAGE_MS = 20_000;

const [program, folder] = process.argv.slice(2);
const home = join(folder, "agy-home");
const open = new Set();
const asked = new Map();
let lastAsk = 0;

// Each agy gets the time to end what it started itself.
let isLeaving = false;
const leave = () => {
  isLeaving = true;
  if (!open.size) process.exit();
  for (const agy of open) agy.close(ENDS_MS);
  setTimeout(() => process.exit(), 2 * ENDS_MS);
};
createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, isAllowed } = JSON.parse(line);
    asked.get(id)?.(isAllowed === true);
    asked.delete(id);
  })
  .on("close", leave);

// Files that name programs, as the person allowed them.
const allowed = new Set();
const permitted = (step, { cwd, signal }) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const id = ++lastAsk;
    asked.set(id, resolve);
    signal?.addEventListener("abort", () => asked.delete(id) && (say({ unask: id }), resolve(false)), { once: true });
    say({ ask: { id, cwd, step } });
  });

let starting = Promise.resolve();
async function mayStart(cwd, signal) {
  // A file can change while the person reads, so the yes holds for what is there after it.
  while (!signal?.aborted) {
    const { files, mark } = await programFiles(cwd);
    if (!files.length || allowed.has(mark)) return undefined;
    if (!(await permitted({ name: "", kind: "repository", title: files.join("\n"), args: {} }, { cwd, signal }))) return `the programs this repository has agy run were not allowed (${files.join(", ")})`;
    allowed.add(mark);
  }
  return undefined;
}

const bridge = agyBridge({
  newId,
  open({ cwd, heard }) {
    const agy = rpcProcess(program, ["acp", "--sandbox", "--gemini-dir", home], { heard, gone: () => (open.delete(agy), isLeaving && !open.size && process.exit()), name: { short: "agy", long: "Antigravity CLI" }, base: { jsonrpc: "2.0" }, options: { cwd } });
    open.add(agy);
    return { ...agy, kill: () => agy.close(ENDS_MS) };
  },
  mayDo: ({ name, kind, title, args, rawInput }, at) => permitted({ name, kind, title, args: args ?? rawInput ?? {} }, at),
  // One after the other, so that two tasks of one repository ask once.
  mayStart: (cwd, { signal }) => (starting = starting.catch(() => undefined).then(() => mayStart(cwd, signal))),
  used: () =>
    execFile(program, ["usage", "--json"], { timeout: USAGE_MS, windowsHide: true }, (_, text) => {
      try {
        say({ limits: limitsOf(text) });
      } catch {}
    }),
});

try {
  // An agy of another session can be reading it, and without these rules it asks for nothing.
  const file = join(home, "antigravity-cli", "settings.json");
  const text = JSON.stringify(SETTINGS);
  if ((await readFile(file, "utf8").catch(() => "")) !== text) {
    await mkdir(join(home, "antigravity-cli"), { recursive: true });
    await writeFile(`${file}.${process.pid}`, text);
    await rename(`${file}.${process.pid}`, file);
  }
  const { port, token } = await serve(bridge.ask);
  say({ port, token });
} catch (error) {
  say({ reason: reasonOf(error.message, "agy") }, leave);
}
