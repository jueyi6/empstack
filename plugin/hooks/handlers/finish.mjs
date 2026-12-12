import { stop } from "../lib/finish.mjs";
import { nodeIo } from "../lib/node-io.mjs";
import { openStore } from "../lib/store.mjs";

export function UserPromptSubmit(input) {
  if (input.agent_id) return;
  if (String(input.prompt ?? "").trimStart().startsWith("<task-notification>")) return;
  openStore(input.session_id).save("cycle", { id: input.prompt_id || "none" });
}

export const Stop = (input) => stop(input, nodeIo());
