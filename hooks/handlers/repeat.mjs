import { agentKey, callSignature } from "../lib/identity.mjs";
import { openStore } from "../lib/store.mjs";

const LIMIT = 3;
const REASON =
  "[empstack repeat-failure guard] This exact call already failed 3 times with no success since. It was not run again. Change its inputs or the thing it acts on, or report the blocker.";

const failKey = (input) => `${agentKey(input)}-${callSignature(input.tool_name, input.tool_input, input.cwd)}`;

// The hooks for parallel tool calls run at the same time.
export function PostToolUseFailure(input) {
  if (input.is_interrupt) return;
  openStore(input.session_id).fact("fail", failKey(input), input.tool_use_id, { at: Date.now() });
}

// Parallel hooks may save this doc at once. Each saves the current time, so any one of them winning is right.
export function PostToolUse(input) {
  const store = openStore(input.session_id);
  if (store.hasFacts("fail")) store.save(`ok-${agentKey(input)}`, { at: Date.now() });
}

export function PreToolUse(input) {
  const store = openStore(input.session_id);
  if (!store.hasFacts("fail")) return;
  const fails = store.facts("fail", failKey(input));
  if (fails.length < LIMIT) return;
  const lastOk = store.doc(`ok-${agentKey(input)}`)?.at ?? -Infinity;
  if (fails.filter((f) => f.at > lastOk).length >= LIMIT) return { deny: REASON };
}
