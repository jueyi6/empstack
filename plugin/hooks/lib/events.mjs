// What the hooks module runs at each hook event.
import { afterCompaction, postCompact, preCompact } from "./compact.mjs";
import { entry } from "./entry.mjs";
import { replyLanguage, stop, subagentStop } from "./finish.mjs";
import { handBack } from "./mcp-instructions.mjs";
import { postToolUse } from "./posttool.mjs";
import { userPromptSubmit } from "./prompt.mjs";
import { runChecks } from "./result.mjs";
import * as te from "./te/events.mjs";

// A check that sent an adaptive-compaction turn back would make the Lead go on with the old work first.
const unlessCompacting = (check) => async (input, io) => (io.isCompacting() ? undefined : check(input, io));

// Tool pruning's lifts come through ToolSearch or a call of the pruned tool; the person's, before a prompt.
async function heldInstructions(input, io) {
  const tool = String(input.tool_name ?? "");
  if (input.hook_event_name !== "UserPromptSubmit" && tool !== "ToolSearch" && !tool.startsWith("mcp__")) return undefined;
  const context = io.toolNames && (await handBack(input, io));
  return context ? { context } : undefined;
}

const CHECKS = {
  SessionEnd: { te: te.sessionEnd },
  SessionStart: { entry, compact: afterCompaction, te: te.sessionStart },
  UserPromptSubmit: { guard: userPromptSubmit, te: te.userPrompt, instructions: heldInstructions },
  PostToolUse: { guard: postToolUse, te: te.postTool, instructions: heldInstructions },
  PostToolUseFailure: { guard: postToolUse, te: te.postTool, instructions: heldInstructions },
  Stop: { finish: unlessCompacting(stop), language: unlessCompacting(replyLanguage), te: te.stop },
  SubagentStop: { finish: subagentStop },
  PreCompact: { compact: preCompact },
  PostCompact: { compact: postCompact },
};

export const handle = async (input, io) => (await runChecks(CHECKS[input.hook_event_name] ?? {}, input.hook_event_name, input, io)).filter(Boolean);
