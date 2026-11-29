import { fileURLToPath } from "node:url";
import { isPrompt, readJsonl, subagent, toolUses } from "../lib/transcript.mjs";

const REFERENCE = fileURLToPath(new URL("../../skills/empstack/references/subagents.md", import.meta.url));
const ENTRY = fileURLToPath(new URL("../../skills/empstack/SKILL.md", import.meta.url));
const READ = `[empstack] Read ${REFERENCE} before this session's first subagent, then call Agent again.`;
const APPROVE = `[empstack] No subagent yet: show the delegation plan that **Approval** in ${ENTRY} asks for and end your turn. Spawn after the user's yes.`;
const NESTED = (why) => `[empstack] ${why} Do the work yourself, or report what is left to your lead.`;

// Loaded only for Agent calls. This handler runs on every tool call.
const switches = () => import("../lib/switches.mjs");

const slash = (path) => (typeof path === "string" ? path.replace(/\\/g, "/").toLowerCase() : "");
const isEntry = (use) =>
  (use.name === "Skill" && use.input?.skill === "empstack:empstack") ||
  (use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/skill.md"));
const isReference = (use) => use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/references/subagents.md");
// The person typed /empstack:empstack, which runs no tool.
const isTypedEntry = (line) => {
  const content = line.message?.content;
  const text = Array.isArray(content) ? content.map((b) => b?.text ?? "").join("") : content;
  return typeof text === "string" && text.includes("<command-name>/empstack:empstack</command-name>");
};

const relevant = (raw) =>
  raw.includes("compact_boundary") || raw.includes("empstack") || (raw.includes('"type":"user"') && !raw.includes('"tool_result"'));

// The lead's transcript so far: whether empstack runs here, the reference read
// since the last compaction, and a prompt from the person after a read.
function scan(path) {
  let entry = false, read = false, readOnce = false, approved = false;
  for (const line of readJsonl(path, { match: relevant })) {
    if (line?.type === "system" && line.subtype === "compact_boundary") read = false;
    else if (isPrompt(line)) {
      approved ||= readOnce;
      entry ||= isTypedEntry(line);
    } else
      for (const use of toolUses([line])) {
        entry ||= isEntry(use);
        if (isReference(use)) read = readOnce = true;
      }
  }
  return { entry, read, approved };
}

// A subagent's own Agent call, judged by how deep the caller runs and the brief
// its lead wrote. A caller whose depth is unknown is left alone.
function nested({ transcript_path, agent_id }, grandchildren, { switchLine, switchesFile }) {
  const caller = subagent(transcript_path, agent_id);
  if (!caller) return;
  if (caller.depth > 1) return { deny: NESTED("A grandchild agent may not start agents.") };
  if (grandchildren === "on") return;
  if (grandchildren === "off") return { deny: NESTED(`Subagents may not start agents: "grandchildren: off" in ${switchesFile()}.`) };
  if (switchLine(caller.brief) === "autopilot owner") return;
  return {
    deny: NESTED(
      `Only an autopilot owner may start agents ("grandchildren: autopilot" in ${switchesFile()}), and your brief has no "Switch: autopilot owner" line.`,
    ),
  };
}

// Spawns in an empstack session. The lead's first spawn waits for the reference
// read since the last compaction, and with `approval: on` also for the person's
// yes after that read. A subagent may start agents as `grandchildren` allows,
// and a grandchild never may.
export async function PreToolUse(input) {
  if (input.tool_name !== "Agent") return;
  const lib = await switches();
  const board = lib.readSwitches();
  if (input.agent_id) {
    const denial = nested(input, board.grandchildren, lib);
    return denial && scan(input.transcript_path).entry ? denial : undefined;
  }
  const session = scan(input.transcript_path);
  if (!session.entry) return;
  if (!session.read) return { deny: READ };
  if (board.approval === "on" && !session.approved) return { deny: APPROVE };
}
