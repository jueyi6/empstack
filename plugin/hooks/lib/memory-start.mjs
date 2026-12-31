// What a session, and a subagent, is told of the memory at its start: its rules whole and the topics of the rest, or all of it while it is small.
import { giveNote } from "./memory-give.mjs";
import { withoutNote } from "./memory-import.mjs";
import { MEMORY_TOOL, fitsStart } from "./memory.mjs";

// Files a person wrote by hand, until the memory files them. No topic leads to them, so they are named.
const LOOSE = 20;
function map(facts) {
  const topics = [...new Set(facts.map(({ topic }) => topic))].filter(Boolean).sort();
  const loose = facts.filter(({ topic }) => !topic).map(({ name }) => `\`${name}.md\``);
  const more = loose.length > LOOSE ? ` and ${loose.length - LOOSE} more` : "";
  return [
    "The other facts come by themselves, with the request, file or command that needs them.",
    topics.length && `Where one of these topics touches your work and nothing of it has come, search the memory's folders for \`topic: <topic>\` and read the \`fact\` lines: ${topics.join(", ")}.`,
    loose.length && `Under no topic yet: ${loose.slice(0, LOOSE).join(", ")}${more}.`,
  ].filter(Boolean).join(" ");
}
// The facts told whole: all while there are few, otherwise the rules.
export const toldWhole = (facts) => (fitsStart(facts) ? facts : facts.filter(({ isAlways }) => isAlways));
async function body(facts, place, io) {
  const whole = toldWhole(facts);
  const told = await giveNote(whole.map((one) => ({ ...one, basis: withoutNote(one.basis) })), place, io, Infinity);
  if (whole === facts) return `It holds this:\n${told}`;
  const rest = map(facts.filter(({ isAlways }) => !isAlways));
  return whole.length ? `These rules of it hold from now on:\n${told}\n${rest}` : rest;
}
const folders = ({ folder, person }) => `\`${folder}\`${person ? `, and what holds in all of this person's projects in \`${person}\`` : ""}`;

export async function indexNote(facts, place, io) {
  return ` empstack keeps this project's memory in ${folders(place)}. Only the tool \`${MEMORY_TOOL}\` changes it: call it before you answer when the person asks you to remember something or says how to work or answer from now on. Save nothing in Claude Code's auto memory. ${facts.length ? await body(facts, place, io) : "It is empty so far."}`;
}
export async function agentNote(facts, place, io) {
  return facts.length ? `The memory of this project is kept in ${folders(place)}. You cannot change it: say in your report what belongs there and which of its facts is wrong. ${await body(facts, place, io)}` : undefined;
}
