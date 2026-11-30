import { fileURLToPath } from "node:url";
import { isPrompt, readJsonl, subagent, textOf, toolUses } from "../lib/transcript.mjs";

const REFERENCE = fileURLToPath(new URL("../../skills/empstack/references/subagents.md", import.meta.url));
const ENTRY = fileURLToPath(new URL("../../skills/empstack/SKILL.md", import.meta.url));
const WORKER = fileURLToPath(new URL("../../skills/empstack/worker.md", import.meta.url));
const READ = `[empstack] Read ${REFERENCE} before this session's first subagent, then call Agent again.`;
const APPROVE = `[empstack] No subagent yet: show the delegation plan that **Approval** in ${ENTRY} asks for and end your turn. Spawn after the user's yes.`;
const UNBRIEFED = `[empstack] Nobody watches a session you start, so it follows the worker rules. Make the brief's first line \`Read ${WORKER} before anything else.\`, follow "Sessions you start" in ${REFERENCE}, then call start_session again.`;
const NESTED = (why) => `[empstack] ${why} Do the work yourself, or report what is left to your lead.`;

// Loaded only for Agent calls. This handler runs on every tool call.
const switches = () => import("../lib/switches.mjs");

const slash = (path) => (typeof path === "string" ? path.replace(/\\/g, "/").toLowerCase() : "");
const isEntry = (use) =>
  (use.name === "Skill" && use.input?.skill === "empstack:empstack") ||
  (use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/skill.md"));
const isReference = (use) => use.name === "Read" && slash(use.input?.file_path).endsWith("skills/empstack/references/subagents.md");
// The person typed /empstack:empstack, which runs no tool.
const isTypedEntry = (line) => textOf(line.message?.content).includes("<command-name>/empstack:empstack</command-name>");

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
function nested({ transcript_path, agent_id }, allowed, { switchLine, switchesFile }) {
  const caller = subagent(transcript_path, agent_id);
  if (!caller) return;
  if (caller.depth > 1) return { deny: NESTED("A nested subagent may not start agents.") };
  if (allowed === "on") return;
  if (allowed === "off") return { deny: NESTED(`Subagents may not start agents: "nested subagents: off" in ${switchesFile()}.`) };
  if (switchLine(caller.brief) === "autopilot owner") return;
  return {
    deny: NESTED(
      `Only an autopilot owner may start agents ("nested subagents: autopilot" in ${switchesFile()}), and your brief has no "Switch: autopilot owner" line.`,
    ),
  };
}

// The desktop app's tool for a linked session. A call with no brief only
// offers one or starts a card the person approved.
const START = "mcp__ccd_session__start_session";
// A path with spaces is often quoted: `Read "C:/My Docs/.../worker.md" before ...`.
const KICKOFF = /^\s*Read\s.*\bworker\.md["'`]?\s+before anything else\b/;

// Spawns in an empstack session. The lead's first spawn waits for the reference
// read since the last compaction, and with `approval: on` also for the person's
// yes after that read. A subagent may start agents as `nested subagents` allows,
// and a nested subagent never may.
export async function PreToolUse(input) {
  if (input.tool_name === START) {
    const brief = input.tool_input?.prompt;
    if (typeof brief !== "string" || KICKOFF.test(brief)) return;
    return scan(input.transcript_path).entry ? { deny: UNBRIEFED } : undefined;
  }
  if (input.tool_name !== "Agent") return;
  const lib = await switches();
  const board = lib.readSwitches();
  if (input.agent_id) {
    const denial = nested(input, board.nestedSubagents, lib);
    return denial && scan(input.transcript_path).entry ? denial : undefined;
  }
  const session = scan(input.transcript_path);
  if (!session.entry) return;
  if (!session.read) return { deny: READ };
  if (board.approval === "on" && !session.approved) return { deny: APPROVE };
}
