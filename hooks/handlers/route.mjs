import { openStore } from "../lib/store.mjs";

// Loaded only for Agent calls and prompts. This handler runs on every tool call,
// and the import costs about 1 ms.
const switches = () => import("../lib/switches.mjs");

// A pinned switch replaces the call's model, and its effort when the pin names one.
// `inherit` drops both so the subagent runs on its agent type's default. `auto`
// leaves the call as the lead wrote it.
export async function PreToolUse(input) {
  if (input.tool_name !== "Agent") return;
  const { readSwitches, valueFor } = await switches();
  const toolInput = input.tool_input ?? {};
  const value = valueFor(readSwitches().models, toolInput.prompt);
  if (value === "auto") return;
  const { model, effort, ...rest } = toolInput;
  const next = value === "inherit" ? rest : { ...toolInput, model: value.model, ...(value.effort && { effort: value.effort }) };
  if (next.model === model && next.effort === effort) return;
  return { updatedInput: next };
}

export async function UserPromptSubmit(input) {
  if (!input.session_id) return;
  const { readSwitchesText, settingLines, switchesFile } = await switches();
  const store = openStore(input.session_id);
  const text = readSwitchesText();
  const seen = store.doc("switches");
  if (seen?.text === text) return;
  store.save("switches", { text });
  if (!seen) return;
  const before = settingLines(seen.text);
  const after = settingLines(text);
  const diff = [
    ...before.filter((l) => !after.includes(l)).map((l) => `- ${l}`),
    ...after.filter((l) => !before.includes(l)).map((l) => `+ ${l}`),
  ];
  if (!diff.length) return;
  return {
    context: [
      `[empstack] ${switchesFile()} changed during this session. These lines changed:`,
      ...diff,
      "Use the + lines from now on. An Agent call's `Switch:` line reads the current file.",
    ].join("\n"),
  };
}
