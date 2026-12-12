// What the hooks module runs at each hook event.
import { postCompact, preCompact } from "./compact.mjs";
import { subagentStop } from "./finish.mjs";
import { flushQueue, postToolUse } from "./posttool.mjs";
import { userPromptSubmit } from "./prompt.mjs";
import { userPrompt } from "./te/events.mjs";

// The queue goes to disk first: userPrompt hands the prompt to the Python when calls are left in it.
async function tokenEconomizer(input, io) {
  await flushQueue(io);
  return userPrompt(input, io);
}

const CHECKS = {
  UserPromptSubmit: [userPromptSubmit, tokenEconomizer],
  PostToolUse: [postToolUse],
  PostToolUseFailure: [postToolUse],
  SubagentStop: [subagentStop],
  PreCompact: [preCompact],
  PostCompact: [postCompact],
};

export async function handle(input, io) {
  const event = input.hook_event_name;
  const answers = await Promise.all((CHECKS[event] ?? []).map((check) => check(input, io).catch((error) => void io.report(`${event} ${check.name}`, error))));
  return answers.filter(Boolean);
}
