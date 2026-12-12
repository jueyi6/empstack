import { openStore } from "../lib/store.mjs";

export function UserPromptSubmit(input) {
  if (input.agent_id) return;
  if (String(input.prompt ?? "").trimStart().startsWith("<task-notification>")) return;
  openStore(input.session_id).save("cycle", { id: input.prompt_id || "none" });
}
