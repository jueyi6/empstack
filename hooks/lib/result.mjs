// A handler returns a Result, or nothing:
//   { context?: string, deny?: string, updatedInput?: object, stdout?: string }

export function merge(results) {
  const merged = {};
  const contexts = [];
  const stdouts = [];
  for (const r of results) {
    if (!r) continue;
    if (r.context) contexts.push(r.context);
    if (r.stdout) stdouts.push(r.stdout);
    if (r.deny && merged.deny === undefined) merged.deny = r.deny;
    if (r.updatedInput && merged.updatedInput === undefined) merged.updatedInput = r.updatedInput;
  }
  if (contexts.length) merged.context = contexts.join("\n\n");
  if (stdouts.length) merged.stdout = stdouts.join("\n");
  return merged;
}

// Which Result fields each event's documented output can carry. A field an
// event cannot carry is dropped.
const ACCEPTS = {
  SessionStart: ["context"],
  UserPromptSubmit: ["context"],
  PreToolUse: ["deny", "updatedInput", "context"],
  PostToolUse: ["context"],
  PostToolUseFailure: ["context"],
  Stop: ["context"],
  SubagentStart: ["context"],
  SubagentStop: ["context"],
  PreCompact: ["stdout"],
  PostCompact: [],
};

// The text the hook prints for this event, or "" for nothing.
export function format(event, result) {
  const accepts = ACCEPTS[event] ?? [];
  if (accepts.includes("stdout")) return result.stdout ?? "";
  const out = { hookEventName: event };
  if (accepts.includes("deny") && result.deny) {
    out.permissionDecision = "deny";
    out.permissionDecisionReason = result.deny;
  } else if (accepts.includes("updatedInput") && result.updatedInput) {
    out.updatedInput = result.updatedInput;
  }
  if (accepts.includes("context") && result.context) out.additionalContext = result.context;
  return Object.keys(out).length > 1 ? JSON.stringify({ hookSpecificOutput: out }) : "";
}
