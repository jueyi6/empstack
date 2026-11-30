import { createHash } from "node:crypto";
import { agentKey, callSignature } from "../lib/identity.mjs";
import { openStore } from "../lib/store.mjs";
import { agentFile, linesAbove, readJsonl } from "../lib/transcript.mjs";

// Below this the note saves too little to send the model back to an earlier result.
const MIN_CHARS = 2000;

export const NOTE =
  "[empstack] This Read returned the same text as your earlier Read of this file with the same offset and limit, so it was not sent again. Use that earlier result. If it is no longer in your context, Read with a different offset or limit.";

// Read stops at its default line limit, or a size cap, without a mark in the text.
function complete(limit, { startLine, numLines, totalLines }) {
  const end = limit ? Math.min(startLine + limit - 1, totalLines) : totalLines;
  return startLine + numLines - 1 >= end;
}

const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.text ?? "").join("") : "");

// Whether one of the `earlier` Read results is above this call in the agent's
// transcript, at full length.
function stillInContext(input, earlier, chars) {
  const transcript = input.agent_id ? agentFile(input.transcript_path, input.agent_id) : input.transcript_path;
  for (const line of linesAbove(readJsonl(transcript), input.tool_use_id)) {
    if (line.type !== "user" || !Array.isArray(line.message?.content)) continue;
    const result = line.message.content.find((b) => b?.type === "tool_result" && earlier.has(b.tool_use_id));
    if (result) return textOf(result.content).length >= chars;
  }
  return false;
}

// A Read that returns the same text as an earlier full Read by the same agent,
// still in its context, is answered with a one-line note. Each full Read is its
// own fact, so the hooks of parallel Reads, which run at the same time, write
// no shared file, and no sibling's result is above another's call.
export function PostToolUse(input) {
  const file = input.tool_response?.file;
  if (input.tool_name !== "Read" || input.tool_response?.type !== "text" || typeof file?.content !== "string") return;
  if (file.content.length < MIN_CHARS) return;
  const key = createHash("sha1")
    .update(agentKey(input))
    .update("\0")
    .update(callSignature(input.tool_name, input.tool_input, input.cwd))
    .update("\0")
    .update(file.content)
    .digest("hex");
  const store = openStore(input.session_id);
  const earlier = new Set(store.facts("read", key).map((f) => f.id));
  if (earlier.size && stillInContext(input, earlier, file.content.length))
    return { toolOutput: { ...input.tool_response, file: { ...file, content: NOTE, numLines: 1 } } };
  if (complete(Number(input.tool_input?.limit), file)) store.fact("read", key, input.tool_use_id, { id: input.tool_use_id });
}
