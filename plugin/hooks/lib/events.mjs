// What the hooks module runs at each hook event.
import { afterCompaction, postCompact, preCompact } from "./compact.mjs";
import { entry } from "./entry.mjs";
import { replyLanguage, stop, subagentStop } from "./finish.mjs";
import { postToolUse } from "./posttool.mjs";
import { userPromptSubmit } from "./prompt.mjs";
import * as te from "./te/events.mjs";

// A check that sent an adaptive-compaction turn back would make the Lead go on with the old work first.
const unlessCompacting = (check) => async (input, io) => ((await io.isCompacting()) ? undefined : check(input, io));

const CHECKS = {
  SessionEnd: { te: te.sessionEnd },
  SessionStart: { entry, compact: afterCompaction, te: te.sessionStart },
  UserPromptSubmit: { guard: userPromptSubmit, te: te.userPrompt },
  PostToolUse: { guard: postToolUse, te: te.postTool },
  PostToolUseFailure: { guard: postToolUse, te: te.postTool },
  Stop: { finish: unlessCompacting(stop), language: unlessCompacting(replyLanguage), te: te.stop },
  SubagentStop: { finish: subagentStop },
  PreCompact: { compact: preCompact },
  PostCompact: { compact: postCompact },
};

export async function handle(input, io) {
  const event = input.hook_event_name;
  const answers = await Promise.all(Object.entries(CHECKS[event] ?? {}).map(([name, check]) => check(input, io).catch((error) => void io.report(`${event} ${name}`, error))));
  return answers.filter(Boolean);
}
