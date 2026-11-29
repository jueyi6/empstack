import { fileURLToPath } from "node:url";
import { isPrompt, readJsonl, toolUses } from "../lib/transcript.mjs";

const REFERENCE = fileURLToPath(new URL("../../skills/empstack/references/subagents.md", import.meta.url));
const READ = `[empstack] Read ${REFERENCE} before this session's first subagent, then call Agent again.`;
const APPROVE =
  "[empstack] No subagent yet: show the delegation plan that references/subagents.md asks for and end your turn. Spawn after the user's yes.";

const slash = (path) => (typeof path === "string" ? path.replace(/\\/g, "/").toLowerCase() : "");
const isEntry = (use) =>
  (use.name === "Skill" && use.input?.skill === "empstack:empstack") ||
  (use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/skill.md"));
const isReference = (use) => use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/references/subagents.md");

const relevant = (raw) =>
  raw.includes("compact_boundary") || raw.includes("empstack") || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

// The entry skill keeps only the approval rule and points at the reference for
// the rest. An empstack session's first spawn waits for both: the reference read
// since the last compaction, and a prompt from the person after a read.
export function PreToolUse(input) {
  if (input.tool_name !== "Agent" || input.agent_id) return;
  let entry = false, read = false, readOnce = false, approved = false;
  for (const line of readJsonl(input.transcript_path, { match: relevant })) {
    if (line?.type === "system" && line.subtype === "compact_boundary") read = false;
    else if (isPrompt(line)) approved ||= readOnce;
    else
      for (const use of toolUses([line])) {
        entry ||= isEntry(use);
        if (isReference(use)) read = readOnce = true;
      }
  }
  if (!entry || (read && approved)) return;
  return { deny: read ? APPROVE : READ };
}
