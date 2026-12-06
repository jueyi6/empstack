import { openStore } from "../lib/store.mjs";
import { readSwitchesText, settingLines, switchesFile } from "../lib/switches.mjs";


export function UserPromptSubmit(input) {
  if (!input.session_id) return;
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
