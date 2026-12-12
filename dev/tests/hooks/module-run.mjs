// One event through the hooks module's checks, from stdin to stdout as a command hook, in a process and an environment of its own.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { nodeIo } from "../../../plugin/hooks/lib/node-io.mjs";
import { flushQueue } from "../../../plugin/hooks/lib/posttool.mjs";
import { format, merge } from "../../../plugin/hooks/lib/result.mjs";
import { stateRoot } from "../../../plugin/hooks/lib/store.mjs";

function report(where, error) {
  if (process.env.EMPSTACK_DEBUG !== "1") return;
  const dir = stateRoot();
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "hook-errors.log"), `${new Date().toISOString()} ${where}\n${error?.stack ?? error}\n\n`);
}

const input = await json(process.stdin);
const io = { ...nodeIo(), report };
const answers = await handle(input, io);
// The process ends here, so the calls waiting for TokenEconomizer's next hook reach its queue now.
await flushQueue(io);
const out = format(input.hook_event_name, merge(answers));
if (out) process.stdout.write(out);
