// What a session, and a subagent, is told of the memory at its start: its rules whole and the names of the rest, or all of it while it is small.
import { giveNote } from "./memory-give.mjs";
import { MEMORY_TOOL, RULES, fitsStart, isOnPerson } from "./memory.mjs";

// With the rules it stays under the 25 KB at which Claude Code cuts its own list.
const NAMES = 25_000 - RULES - 2_000;
function map(facts, place) {
  const topics = [...new Set(facts.map(({ topic }) => topic))].sort();
  const lines = (say) => topics.map((topic) => `- ${topic || "(no topic)"}: ${say(facts.filter((one) => one.topic === topic))}`).join("\n");
  const names = lines((some) => some.map((one) => `${one.name}${isOnPerson(one, place) ? "*" : ""}`).join(", "));
  const others = `The other facts come to you by themselves: with a request that needs one, when you open a file one is about, and before a command one is about.`;
  return names.length <= NAMES
    ? `${others} These are their names by topic. Where one sounds like what you do and has not come, read \`<name>.md\` in the folder, or in the second one for a name with a \`*\`:\n${names}`
    : `${others} These are their topics. Where one sounds like what you do and nothing of it has come, search the files for \`topic: <topic>\` and read their \`fact\` lines:\n${lines((some) => `${some.length} fact${some.length > 1 ? "s" : ""}`)}`;
}
// The facts told whole: all while there are few, otherwise the rules.
export const toldWhole = (facts) => (fitsStart(facts) ? facts : facts.filter(({ isAlways }) => isAlways));
async function body(facts, place, io) {
  const rules = toldWhole(facts);
  if (rules === facts) return `It holds this:\n${await giveNote(facts, place, io, Infinity)}`;
  const rest = map(facts.filter(({ isAlways }) => !isAlways), place);
  return rules.length ? `These rules of it hold from now on:\n${await giveNote(rules, place, io, Infinity)}\n${rest}` : rest;
}
const folders = ({ folder, person }) => `\`${folder}\`${person ? `, and what holds in every project of this person in \`${person}\`` : ""}`;

export async function indexNote(facts, place, io) {
  return ` empstack keeps this project's memory in ${folders(place)}. Only the tool \`${MEMORY_TOOL}\` changes it: when the person says how you should work or answer from now on, or asks you to remember something, call it in that same turn, before you answer. It takes the place of Claude Code's auto memory: save nothing there. ${facts.length ? await body(facts, place, io) : "It is empty so far."}`;
}
export async function agentNote(facts, place, io) {
  return facts.length ? `The memory of this project is kept in ${folders(place)}. You cannot change it: if you learn something that belongs there, or that one of its facts is wrong, say so in your report. ${await body(facts, place, io)}` : undefined;
}
