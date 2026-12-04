import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { nodeIo } from "../lib/node-io.mjs";
import { postToolUse } from "../lib/posttool.mjs";
import { format } from "../lib/result.mjs";
import { stateRoot } from "../lib/store.mjs";
import { switchesFile } from "../lib/switches.mjs";

const pluginRoot = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

function report(where, error) {
  if (process.env.EMPSTACK_DEBUG !== "1") return;
  const dir = stateRoot();
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "hook-errors.log"), `${new Date().toISOString()} ${where}\n${error?.stack ?? error}\n\n`);
}

const input = await json(process.stdin);
const io = {
  ...nodeIo(process.env),
  report,
  stateRoot: async () => stateRoot(),
  switchesFile: async () => switchesFile(),
  pluginRoot,
};
const result = await postToolUse(input, io);
const out = format(input.hook_event_name, result);
if (out) process.stdout.write(out);
