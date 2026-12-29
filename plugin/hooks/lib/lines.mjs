
// Hooks run under a 5 s timeout and transcripts reach hundreds of MB (a 763 MB
// one took 16.9 s to read whole).
export const TAIL_BYTES = 16 * 1024 * 1024;
// Where what is looked for is recent most of the time.
export const NEAR_BYTES = 1024 * 1024;

export const json = (text) => {
  try {
    return JSON.parse(typeof text === "string" ? text.replace(/^\uFEFF/, "") : text);
  } catch {
    return undefined;
  }
};

// The object in a model's answer that `isIt`. The answer can say more around it, braces too.
export function jsonIn(text, isIt) {
  for (let from = text.indexOf("{"); from >= 0; from = text.indexOf("{", from + 1)) {
    let [depth, isString, to] = [0, false, from];
    for (const { 0: mark, index } of text.slice(from).matchAll(/\\[^]|["{}]/g)) {
      if (mark === '"') isString = !isString;
      else if (!isString && mark.length === 1) depth += mark === "{" ? 1 : -1;
      if (depth) continue;
      to = from + index + 1;
      break;
    }
    const read = json(text.slice(from, to));
    if (read && isIt(read)) return read;
  }
  return undefined;
}

export function parseJsonl(text, match) {
  const lines = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || (match && !match(line))) continue;
    try {
      lines.push(JSON.parse(line));
    } catch {}
  }
  return lines;
}

// A transcript's latest lines, those whose text passes `match`. None when it cannot be read.
export const readLines = async (path, io, match, bytes = TAIL_BYTES) => parseJsonl((await io.tail(path, bytes)) ?? "", match);

// Claude Code keeps a subagent's own transcript and meta file in
// <session transcript without .jsonl>/subagents/agent-<id>.<ext>. The session
// transcript holds only the lead's lines.
export const agentFile = (transcriptPath, agentId, ext = "jsonl") =>
  `${String(transcriptPath).replace(/\.jsonl$/, "")}/subagents/agent-${agentId}.${ext}`;

export function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join("\n");
}

// A turn-starting message: typed, from another session (meta with an origin), or a task notification; not a tool result, skill text or compaction summary.
export const opensTurn = (line) => {
  if (line?.type !== "user" || line.isCompactSummary || (line.isMeta && !line.origin)) return false;
  const content = line.message?.content;
  return typeof content === "string" || (Array.isArray(content) && !content.some((b) => b?.type === "tool_result"));
};

export const isPrompt = (line) => opensTurn(line) && !line.isMeta && (!line.origin || line.origin.kind === "human");

// The reminders the app may put before a message.
// Each ends at its first closing tag; a lazy body could stretch over the next ones, and n reminders took 2^n tries.
const REMINDERS = String.raw`^(?:\s*<system-reminder>(?:(?!</system-reminder>)[\s\S])*</system-reminder>)*\s*`;
// The app's own note, on a session it started or a pull request it watches.
const APP_EVENT = new RegExp(`${REMINDERS}<[a-z-]+-event[\\s>]`);
export const isAppEvent = (text) => APP_EVENT.test(text);

export const isNotification = (text) => text.trimStart().startsWith("<task-notification>");

// Claude Code opens a subagent's report with this mark, at the start of a line or after its own words, and indents the report.
const HAND_BACK = /^(?:Another Claude session sent a message[^\n]*:\s*)?(?:<[^<>\n]*>\s*)*\[Subagent hand-back\]/m;
export const isHandBack = (text) => text.includes("[Subagent hand-back]") && HAND_BACK.test(text);
const RELAYED = new RegExp(`${REMINDERS}(?:<task-notification>|Another Claude session sent a message|The \\S+ plugin sent a message:)`);
// empstack's own prompt to a chat left alone (idle-compaction.ts).
const IDLE_PROMPT = new RegExp(`${REMINDERS}(?:The empstack plugin sent a message:\\s*)?empstack adaptive idle compaction:`);
export const isIdlePrompt = (text) => IDLE_PROMPT.test(text);
// A prompt the person did not write: a report, a note, or another session's message.
export const isRelayed = (text) => isAppEvent(text) || isHandBack(text) || isIdlePrompt(text) || RELAYED.test(text);

// The app opens a session another one started with one of these headers.
const STARTED_BY_SESSION = new RegExp(`${REMINDERS}(?:Background|Task) \\(from the session that started this one\\):`);
export async function startedBySession(io, transcriptPath) {
  const head = (await io.head(transcriptPath, 256 * 1024)) ?? "";
  const first = parseJsonl(head, (raw) => raw.includes('"type":"user"')).find(isPrompt);
  return STARTED_BY_SESSION.test(textOf(first?.message?.content));
}

// A resumed or forked transcript can repeat a tool_use line.
export function* toolUses(lines, from = 0) {
  const seen = new Set();
  for (let i = from; i < lines.length; i++) {
    const content = lines[i]?.type === "assistant" ? lines[i].message?.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type !== "tool_use" || (block.id && seen.has(block.id))) continue;
      if (block.id) seen.add(block.id);
      yield block;
    }
  }
}

export const isBoundary = (line) => line?.type === "system" && line.subtype === "compact_boundary";

// The lines above a tool call on the live branch, nearest first, to the last compaction; chained by parentUuid, so a rewound branch and sibling results are excluded. Nothing when the tool_use line is absent.
export function* linesAbove(lines, toolUseId) {
  const byUuid = new Map();
  let call;
  for (const line of lines) {
    if (line?.uuid) byUuid.set(line.uuid, line);
    if ([...toolUses([line])].some((b) => b.id === toolUseId)) call = line;
  }
  for (let line = call && byUuid.get(call.parentUuid); line && !isBoundary(line); line = byUuid.get(line.parentUuid)) yield line;
}
