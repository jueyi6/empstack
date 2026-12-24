// What the hooks module runs at each hook event.
import { afterCompaction, postCompact, preCompact } from "./compact.mjs";
import { entry } from "./entry.mjs";
import { replyLanguage, stop, subagentStop } from "./finish.mjs";
import { ledger } from "./ledger.mjs";
import { heldInstructions } from "./mcp-instructions.mjs";
import { postToolUse } from "./posttool.mjs";
import { turnStart, userPromptSubmit } from "./prompt.mjs";
import { runChecks } from "./result.mjs";
import * as te from "./te/events.mjs";

// A check that sent an adaptive-compaction turn back would make the Lead go on with the old work first.
const unlessCompacting = (check) => async (input, io) => (io.isCompacting() ? undefined : check(input, io));

const CHECKS = {
  SessionEnd: { te: te.sessionEnd, ledger },
  SessionStart: { entry, compact: afterCompaction, te: te.sessionStart },
  UserPromptSubmit: { guard: userPromptSubmit, te: te.userPrompt, instructions: heldInstructions },
  // Not a hook of settings.json: module.tsx sends it at turn.start.
  TurnStart: { finish: turnStart },
  PostToolUse: { guard: postToolUse, te: te.postTool, instructions: heldInstructions },
  PostToolUseFailure: { guard: postToolUse, te: te.postTool, instructions: heldInstructions },
  Stop: { finish: unlessCompacting(stop), language: unlessCompacting(replyLanguage), te: te.stop, ledger },
  SubagentStop: { finish: subagentStop },
  PreCompact: { compact: preCompact },
  PostCompact: { compact: postCompact },
};

export const handle = async (input, io) => (await runChecks(CHECKS[input.hook_event_name] ?? {}, input.hook_event_name, input, io)).filter(Boolean);
