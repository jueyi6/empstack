export function merge(results) {
  const merged = {};
  const contexts = [];
  for (const r of results) {
    if (!r) continue;
    if (r.context) contexts.push(r.context);
    if (r.deny && merged.deny === undefined) merged.deny = r.deny;
    if (r.updatedInput && merged.updatedInput === undefined) merged.updatedInput = r.updatedInput;
    if (r.toolOutput && merged.toolOutput === undefined) merged.toolOutput = r.toolOutput;
    if (r.notice && merged.notice === undefined) merged.notice = r.notice;
  }
  if (contexts.length) merged.context = contexts.join("\n\n");
  return merged;
}

const ACCEPTS = {
  SessionStart: ["context"],
  UserPromptSubmit: ["context"],
  PreToolUse: ["deny", "updatedInput", "context"],
  PostToolUse: ["toolOutput", "context"],
  PostToolUseFailure: ["context"],
  Stop: ["context"],
  SubagentStart: ["context"],
  SubagentStop: ["context"],
  PreCompact: ["plain"],
  PostCompact: [],
};

export function format(event, result) {
  const accepts = ACCEPTS[event] ?? [];
  if (accepts.includes("plain")) return result.context ?? "";
  const out = { hookEventName: event };
  if (accepts.includes("deny") && result.deny) {
    out.permissionDecision = "deny";
    out.permissionDecisionReason = result.deny;
  } else if (accepts.includes("updatedInput") && result.updatedInput) {
    out.updatedInput = result.updatedInput;
  }
  if (accepts.includes("toolOutput") && result.toolOutput) out.updatedToolOutput = result.toolOutput;
  if (accepts.includes("context") && result.context) out.additionalContext = result.context;
  return Object.keys(out).length > 1 ? JSON.stringify({ hookSpecificOutput: out }) : "";
}
