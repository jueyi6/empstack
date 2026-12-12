// One event through the hooks module's checks, from stdin to stdout as a command hook, in a process and an environment of its own.
import { json } from "node:stream/consumers";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { merge } from "../../../plugin/hooks/lib/result.mjs";
import { release } from "../../../plugin/hooks/lib/te/events.mjs";
import { nodeIo } from "./node-io.mjs";
import { format } from "./run.mjs";

const input = await json(process.stdin);
const io = nodeIo();
const answers = await handle(input, io);
// The next event runs in a process of its own.
await release(input, io);
const out = format(input.hook_event_name, merge(answers));
if (out) process.stdout.write(out);
