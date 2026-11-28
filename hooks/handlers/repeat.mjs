// Refuses a call that already failed 3 times, identically, with no success by
// the same agent since. Each failure is its own fact file, because the hooks
// for parallel calls run at the same time, filed per agent and call signature
// so a call that never failed reads none. Only the latest success matters, so
// it is one small doc per agent; parallel writers all store "now", and
// whichever lands last loses nothing.
import { agentKey, callSignature } from "../lib/identity.mjs";
import { openStore } from "../lib/store.mjs";

const LIMIT = 3;
const REASON =
  "[mpstack repeat-failure guard] This exact call already failed 3 times with no success since. It was not run again. Change its inputs or the thing it acts on, or report the blocker.";

const failKey = (input) => `${agentKey(input)}-${callSignature(input.tool_name, input.tool_input, input.cwd)}`;

export function PostToolUseFailure(input) {
  if (input.is_interrupt) return;
  openStore(input.session_id).fact("fail", failKey(input), input.tool_use_id, { at: Date.now() });
}

export function PostToolUse(input) {
  openStore(input.session_id).save(`ok-${agentKey(input)}`, { at: Date.now() });
}

export function PreToolUse(input) {
  const store = openStore(input.session_id);
  const fails = store.facts("fail", failKey(input));
  if (fails.length < LIMIT) return;
  const lastOk = store.doc(`ok-${agentKey(input)}`)?.at ?? -Infinity;
  if (fails.filter((f) => f.at > lastOk).length >= LIMIT) return { deny: REASON };
}
