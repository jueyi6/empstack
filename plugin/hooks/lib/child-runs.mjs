// A session that a session's shell starts, however it is launched (a script's `claude -p`, its forks, theirs), writes a record into the folder
// EMPSTACK_CHILD_RECORDS names, which each session sets to its own: a child reads it before setting its own, so each level names its parent.
import { segment } from "./layout.mjs";
import { under } from "./paths.mjs";

export const PROMPT_CHARS = 200;

export const recordsDir = (root, session) => under(root, "children", segment(session));
export const recordFile = (dir, session) => under(dir, `${segment(session)}.json`);

// The folder a child writes to, unless the variable names the child's own.
export const parentDir = (inherited, session) =>
  typeof inherited === "string" && inherited !== "" && !/[\\/]$/.test(inherited) && inherited.split(/[\\/]/).at(-1) !== segment(session) ? inherited : undefined;

export const promptHead = (text) => String(text).trim().slice(0, PROMPT_CHARS);

export const recordText = ({ session, transcript, cwd, model, prompt, start, end }) =>
  `${JSON.stringify({ session, transcript, cwd, model, prompt: promptHead(prompt), start, ...(end !== undefined && { end }) })}\n`;

const text = (value) => (typeof value === "string" && value !== "" ? value : undefined);
const time = (value) => (Number.isFinite(value) ? value : undefined);

export function parseRecord(source) {
  let record;
  try {
    record = JSON.parse(source);
  } catch {
    return;
  }
  const session = text(record?.session);
  const start = time(record?.start);
  if (session === undefined || start === undefined) return;
  return { session, start, end: time(record.end), transcript: text(record.transcript), cwd: text(record.cwd), model: text(record.model), prompt: text(record.prompt) };
}
