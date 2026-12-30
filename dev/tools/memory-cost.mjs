#!/usr/bin/env node
// What the notes of empstack's memory cost in real sessions: each fact's share, and the calls they held back.
//   node dev/tools/memory-cost.mjs <folder> [--top 30]    a folder of Claude Code transcripts, read with all below it: one project
// in ~/.claude/projects, or all of them. --top: facts listed, those with the most tokens first.
// given: times a fact entered a context, by what brought it. tokens: its text, chars/4. carried: those tokens times the
// later requests that still held them, until a compaction; read from the prompt cache, at 0.025 to 0.1 of the input price.
// around: a note's words beside its facts, the names a start note lists among them.
// A held call counts as sent again when the same agent makes it unchanged before the next prompt. A request that does nothing
// else is extra, and its cost is its real usage, with the text written again in its output. It is the most the hold cost: some of its cache write was due anyway.
// Facts of one name are one row, also from two projects. A line that a fork or a resume copied counts once.
// Notes are known by the words they have now, so older ones that were worded otherwise are missed.
// Not in transcripts, so not here: the small model that picks facts, and the memory's import, filing and weekly check.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { matters } from "../../plugin/hooks/lib/cues.mjs";
import { agentOf } from "../../plugin/hooks/lib/ledger.mjs";
import { isBoundary, json, opensTurn, textOf } from "../../plugin/hooks/lib/lines.mjs";
import { addedNote, heldBeside, heldNote, heldPick, touchedNote } from "../../plugin/hooks/lib/memory-give.mjs";
import { pickedNote } from "../../plugin/hooks/lib/memory-pick.mjs";
import { costOf } from "../../plugin/hooks/lib/usage-totals.mjs";
import { count, fmt, isMain, table } from "./measure.mjs";

// A note's own words up to its facts.
const opening = (note) => note.split("\0")[0].trimEnd();
const HEADS = [
  ["request", opening(pickedNote("\0", ""))],
  ["file", opening(touchedNote("\0"))],
  ["command", opening(heldNote("\0"))],
  ["beside", opening(heldBeside(["\0"]))],
  ["new", opening(addedNote("\0"))],
];
const STARTS = ["empstack keeps this project's memory in `", "The memory of this project is kept in `"];
const TELLS_WHOLE = /(?:It holds this|These rules of it hold from now on):$/;
const MARKS = [...STARTS, ...HEADS.map(([, head]) => head)];
const BROUGHT_BY = { start: "session start", new: "new since the start", request: "request", file: "file opened", command: "command held", beside: "held, names only" };
const HOLDS = [opening(heldNote("\0")), opening(heldBeside(["\0"])), heldPick("").trim()];
const holds = (line) => HOLDS.some((words) => line?.startsWith(words));

function noteOf(way, text) {
  const [head, ...lines] = text.split(/\r?\n/);
  const facts = [];
  let end = 0;
  // A start note that tells no fact whole lists topics, which look like facts.
  if (way !== "start" || TELLS_WHOLE.test(head))
    for (; end < lines.length; end++) {
      const name = /^- ([^\s:]+): /.exec(lines[end])?.[1];
      if (name) facts.push({ name, chars: lines[end].length });
      else if (facts.length && /^(?: {2}|$)/.test(lines[end])) facts.at(-1).chars += 1 + lines[end].length;
      else break;
    }
  const rest = lines.slice(end);
  // Another check's words can follow, except in a start note.
  const after = way === "start" ? rest : rest.slice(0, holds(rest[1]) ? 2 : 1);
  return { way, facts, around: [head, ...after].join("\n").length, isHeld: [head, ...after].some(holds) };
}

// The memory's notes in one hook text.
export function notesIn(text) {
  const start = STARTS.map((words) => text.indexOf(words)).find((at) => at >= 0);
  if (start !== undefined) return [noteOf("start", text.slice(start))];
  return text.split(/\n(?=\[empstack\] )/).flatMap((part) => {
    const way = HEADS.find(([, head]) => part.startsWith(head))?.[0];
    return way ? [noteOf(way, part)] : [];
  });
}

// What makes two calls the same one: the model words a description anew.
const callOf = ({ name, input: { description: _, ...input } = {} }) => JSON.stringify([name, input]);

// Reads transcripts one after the other. A copied line meets the note or request it was first read as.
export function tally() {
  const notes = new Map();
  const requests = new Map();

  function transcript(agent) {
    const live = new Set();
    const calls = new Map();
    let open = [];

    function give(text, at, id) {
      return notesIn(text).map((found) => {
        const key = [agent, at, id, found.way, text].join(" ");
        if (!notes.has(key)) notes.set(key, { ...found, sent: 0 });
        live.add(notes.get(key));
        return notes.get(key);
      });
    }

    function assistant({ id, model, usage, content }) {
      if (model === "<synthetic>") return;
      if (!requests.has(id)) {
        requests.set(id, { id, calls: new Map() });
        for (const note of live) note.sent++;
      }
      const request = requests.get(id);
      // A message comes in several lines, and the last has its final usage.
      Object.assign(request, { model, usage });
      for (const block of Array.isArray(content) ? content : []) {
        if (block?.type !== "tool_use") continue;
        const call = callOf(block);
        const held = open.find((one) => one.call === call && one.request !== request);
        if (held) {
          held.note.again = request;
          held.note.retyped = call.length;
          open = open.filter((one) => one !== held);
        }
        calls.set(block.id, { call, request });
        if (!request.calls.get(block.id)) request.calls.set(block.id, held !== undefined);
      }
    }

    function user(line) {
      if (opensTurn(line)) open = [];
      for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
        if (block?.type !== "tool_result" || !block.is_error) continue;
        const text = textOf(block.content).replace(/^<tool_use_error>|<\/tool_use_error>$/g, "");
        if (!text.startsWith("[empstack] ")) continue;
        const note = give(text, line.timestamp, block.tool_use_id).find(({ isHeld }) => isHeld);
        if (note) open.push({ note, ...calls.get(block.tool_use_id) });
      }
    }

    return (raw) => {
      const line = matters(raw) ? json(raw) : undefined;
      if (line?.type === "assistant" && line.message) assistant(line.message);
      else if (line?.type === "user") user(line);
      else if (line?.attachment?.type === "hook_additional_context") {
        for (const text of [line.attachment.content].flat()) if (typeof text === "string") give(text, line.timestamp, line.attachment.toolUseID);
      } else if (isBoundary(line)) live.clear();
    };
  }

  function result() {
    const all = [...notes.values()].map(({ sent, ...note }) => ({ ...note, carried: Math.max(0, sent - 1) }));
    const isExtra = ({ calls }) => [...calls.values()].every(Boolean);
    const holds = all.filter(({ isHeld }) => isHeld).map(({ again, retyped = 0 }) => ({ again, retyped, isAlone: again !== undefined && isExtra(again) }));
    return { notes: all, holds, extra: [...new Set(holds.filter(({ isAlone }) => isAlone).map(({ again }) => again))] };
  }

  return { transcript, result, size: () => notes.size };
}

const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const tokens = (chars) => fmt(chars / 4);
const plural = (n, word) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;

function byWay(notes) {
  const row = (label, some) => {
    const [inFacts, around] = [sum(some, ({ facts }) => sum(facts, ({ chars }) => chars)), sum(some, (note) => note.around)];
    const carried = sum(some, (note) => note.carried * (note.around + sum(note.facts, ({ chars }) => chars)));
    return [label, fmt(some.length), fmt(sum(some, ({ facts }) => facts.length)), tokens(inFacts), tokens(around), tokens(inFacts + around), tokens(carried)];
  };
  const ways = Object.entries(BROUGHT_BY).map(([way, label]) => [label, notes.filter((note) => note.way === way)]);
  return table(["brought by", "notes", "facts", "in facts", "around", "tokens", "carried"], [...ways.filter(([, some]) => some.length), ["all", notes]].map((one) => row(...one)));
}

function byFact(notes, top) {
  const ways = Object.keys(BROUGHT_BY).filter((way) => way !== "beside");
  const given = notes.flatMap(({ way, carried, facts }) => facts.map(({ name, chars }) => ({ name, way, chars, carried: chars * carried })));
  const rows = [...Map.groupBy(given, ({ name }) => name)]
    .map(([name, some]) => ({ name, some, chars: sum(some, ({ chars }) => chars), carried: sum(some, ({ carried }) => carried) }))
    .sort((a, b) => b.chars - a.chars);
  const listed = table(["fact", "given", ...ways, "tokens", "carried"], rows.slice(0, top).map(({ name, some, chars, carried }) => [name, fmt(some.length), ...ways.map((way) => fmt(some.filter((one) => one.way === way).length)), tokens(chars), tokens(carried)]));
  return rows.length > top ? `${listed}\n${plural(rows.length - top, "more fact")}: --top ${rows.length}` : listed;
}

function sentAgain({ holds, extra }) {
  const again = holds.filter((hold) => hold.again);
  const used = (kind) => fmt(sum(extra, ({ usage }) => usage?.[kind] ?? 0));
  const costs = extra.map(({ model, usage }) => costOf(model ?? "", usage ?? {}));
  const unpriced = costs.filter((cost) => cost === undefined).length;
  const dollars = `$${sum(costs, (cost) => cost ?? 0).toFixed(4)} at list price${unpriced ? `, ${unpriced} of an unknown price left out` : ""}`;
  return [
    `${plural(holds.length, "call")} held: ${fmt(again.length)} sent again as ${again.length === 1 ? "it was" : "they were"} (${tokens(sum(again, ({ retyped }) => retyped))} tokens written again), ${fmt(holds.length - again.length)} not`,
    `${plural(extra.length, "request")} only to send again: ${used("input_tokens")} fresh, ${used("cache_creation_input_tokens")} cache write, ${used("cache_read_input_tokens")} cache read, ${used("output_tokens")} output tokens, ${dollars}`,
    `${plural(again.filter(({ isAlone }) => !isAlone).length, "call")} sent again beside other calls, with no extra request`,
  ].join("\n");
}

function* linesOf(bytes) {
  for (let from = 0; from < bytes.length; ) {
    const end = bytes.indexOf(10, from);
    const to = end < 0 ? bytes.length : end;
    yield bytes.toString("utf8", from, to);
    from = to + 1;
  }
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { top: { type: "string", default: "30" } } });
  const [folder] = positionals;
  if (positionals.length !== 1 || !existsSync(folder)) {
    console.error(`${folder && !existsSync(folder) ? `No folder ${folder}. ` : ""}Usage: node dev/tools/memory-cost.mjs <folder> [--top 30], a folder of Claude Code transcripts (.jsonl)`);
    process.exit(2);
  }
  const top = count("top", values.top);
  const files = readdirSync(folder, { recursive: true }).filter((name) => name.endsWith(".jsonl"));
  const all = tally();
  let withNotes = 0;
  for (const name of files) {
    const bytes = readFileSync(join(folder, name));
    // Most transcripts hold no note, and their lines need no reading.
    if (!MARKS.some((mark) => bytes.includes(mark))) continue;
    const before = all.size();
    const read = all.transcript(agentOf(basename(name)) ?? "main");
    for (const raw of linesOf(bytes)) read(raw);
    if (all.size() > before) withNotes++;
  }
  const result = all.result();
  console.log(`${fmt(withNotes)} of ${plural(files.length, "transcript")} with notes of the memory; tokens est (chars/4)`);
  if (result.notes.length) console.log(["", byWay(result.notes), "", byFact(result.notes, top), "", sentAgain(result)].join("\n"));
}

if (isMain(import.meta.url)) main();
