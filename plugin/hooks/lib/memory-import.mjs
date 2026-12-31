// Takes over what Claude Code's own memory of a project holds: its notes, which can run to pages, become entries of one fact each. The notes stay as they are.
// A model writes the entries. Code sees to it that each sentence of a note is in an entry or left out for a reason, and that no number, name in backticks or quotation is lost or made up.
import { json, jsonIn } from "./lines.mjs";
import { DETAIL, FACT, NAMES_PERSON, QUOTES, SUBJECT, dayOf, drop, entriesOf, factsIn, fileNamed, holdsSecret, isThere, notesIn, parts, projectEntries, slug, textOf } from "./memory.mjs";
import { under } from "./paths.mjs";

// About 2,000 tokens: a model asked for more at once summed up instead of moving.
export const PIECE = 8000;
const INDEX = "MEMORY.md";

export const MOVER = { model: "opus", effort: "medium" };

const BRIEF = `You move notes into a memory. The notes are what Claude Code kept about a project; one note often holds many facts and has grown for weeks. In the memory an entry is one thing to know: one decision, rule or finding. A session of the project does not read the memory: an entry comes to it, whole, when it opens a file or runs a command the entry is tied to, or when a small model picks the entry for a request by its \`fact\` line alone. So what no line shows is not found.

The sentences of the notes are numbered. Each number goes into an entry or is left out.

An entry:
- \`note\`: the name of the note it comes from. Do not mix notes.
- \`subject\`: what the fact is about, two to five words with hyphens. A later change of the fact is filed under it, so it names the question ("release-day"), not the answer or a time.
- \`fact\`: the thing itself in one line of up to ${FACT} characters: the rule, the decision, the value, not that there is one. Whoever sees only this line should do the right thing, and see from it for which work the entry matters.
- \`basis\`: what it rests on: the person's own words in quotation marks with the date, or what was measured, how, when and on which version. "" if the note does not say.
- \`detail\`: what the line leaves out and a session would miss, up to ${DETAIL} characters: reasons, exceptions, how to apply it, exact commands, names and numbers. "" if nothing. It does not repeat the line.
- \`files\`: the files or folders of the project that it is about, as the note names them, such as "src/db/": whoever opens one has to know it. Not those it only mentions. [] if none.
- \`commands\`: the commands it is about, by their first words, such as "git push": whoever is about to run one has to know it. [] if none.
- \`person\`: true if the note says or shows that the person said, decided, chose, asked for or wants it, also where a heading or an opening such as "(user, 2026-12-14)" says so for all below it, and when in doubt. false for what a session measured, found or built.
- \`from\`: the numbers of the sentences it holds.

An entry holds the decision, rule or finding its line tells, with its reasons, its exceptions, its numbers and how to apply it. Whatever else a session would go against, or work out a second time, without knowing it, is an entry of its own, whose line says it. So a list of things that were each decided, such as features turned down or methods that failed, becomes an entry for each. What only explains, or matters to nobody who does not have the line already, stays in the detail.

Write what holds now. Where a note tells an old value and the one that took its place, the new one stands alone, and not that it changed. Where two sentences contradict each other, the later one holds. Keep the language of the note, and keep quotations, numbers, names, paths and code as they are. Where a note points to another one with [[name]], say in words what is meant. Add nothing that the note does not say.

Leave out, with the reason as \`why\`:
- "done": work that is finished, a fault that is fixed, an open point that was closed, when nothing about it helps later work.
- "state": what was true for a moment: the latest version, what is running, not pushed or waiting.
- "history": how something came about, when the reason that still counts stands in an entry.
- "repeat": what an entry, or the memory already, says.
- "minor": a detail that changes nothing in how work is done.
- "secret": a key, a password or a token itself. Where it is kept can stand in an entry, without the value.
- "heading": a line that only introduces what follows.
Reasons for a decision, what was tried and did not work, what the person wants, and measured numbers that a decision rests on are none of these. Any other line stays only if you can name work that would go worse without it.

Answer with JSON alone:
{"entries": [{"note": "...", "subject": "...", "fact": "...", "basis": "...", "detail": "...", "files": [], "commands": [], "person": false, "from": [1, 2]}], "left": [{"from": [3], "why": "done"}]}`;
const WHY = ["done", "state", "history", "repeat", "minor", "secret", "heading"];

const field = (head, name) => {
  const raw = new RegExp(`^[ \\t]*${name}:[ \\t]*(.*?)\\r?$`, "m").exec(head)?.[1] ?? "";
  try {
    const read = JSON.parse(raw);
    if (typeof read === "string") return read;
  } catch {}
  return raw.replace(/^'(.*)'$/, "$1").replaceAll("''", "'");
};

const LINKED = /\]\(([^()\s]+\.md)\)/;
const fileIn = (line) => LINKED.exec(line)?.[1].replace(/^\.\//, "");
const nameOf = (file) => file.replace(/\.md$/, "");
// The notes of Claude Code's memory folder. What its index says of a note belongs to it, and a line of the index without a note is a note of its own.
export async function notesOf(folder, io) {
  if (!(await io.exists(folder))) return [];
  const names = (await io.list(folder)).filter(({ name }) => name.endsWith(".md") && name !== INDEX).sort((a, b) => (a.name < b.name ? -1 : 1));
  const files = await Promise.all(names.map(async ({ name, mtime }) => ({ file: name, mtime, text: await io.read(under(folder, name)) })));
  const lines = ((await io.read(under(folder, INDEX))) ?? "").split(/\r?\n/);
  const target = (line) => files.find(({ file }) => fileIn(line) === file);
  const notes = files.map((one) => {
    const { file, mtime, text = "" } = one;
    const [head] = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text) ?? [""];
    const said = lines.filter((line) => target(line) === one).map((line) => line.replace(/^\s*[-*+]\s+/, "").replace(/^\[([^\]]*)\]\([^)]*\)\s*(?:[—–:-]\s*)?/, "$1: "));
    const at = new Date(field(head, "modified") || mtime || 0);
    return { name: nameOf(file), type: field(head, "type"), date: dayOf(Number.isNaN(at.getTime()) ? new Date(mtime ?? 0) : at), body: [...new Set([field(head, "description"), ...said])].filter(Boolean).concat(text.slice(head.length).trim()).join("\n\n") };
  });
  const loose = lines.filter((line) => line.trim() && !target(line) && !/^\s*#/.test(line)).join("\n").trim();
  const newest = Math.max(0, ...names.map(({ mtime }) => mtime ?? 0));
  return loose ? [...notes, { name: nameOf(INDEX), type: "", date: dayOf(new Date(newest)), body: loose }] : notes;
}

// A full stop ends a sentence only before something that can start the next one.
const sentencesOf = (body) =>
  body
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?。](?:["”’)*]{0,3}))\s+(?=[\p{Lu}\p{Lo}"“‘(`*[])/u))
    .map((sentence) => sentence.trimEnd())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));

// What is taken over and saved in one go, each a list of what single calls of the model get: short notes together up to PIECE, or a longer note in parts.
export function unitsOf(notes) {
  const units = [];
  let open;
  const size = (texts) => texts.reduce((sum, text) => sum + text.length, 0);
  // Numbered through the whole call, since the model names a sentence by its number alone.
  const numbered = (texts, from = 0) => texts.map((text, i) => ({ n: from + i + 1, text }));
  for (const note of notes) {
    const cuts = [[]];
    for (const text of sentencesOf(note.body)) {
      if (cuts.at(-1).length && size(cuts.at(-1)) + text.length > PIECE) cuts.push([]);
      cuts.at(-1).push(text);
    }
    if (cuts.length > 1) {
      units.push(cuts.map((texts) => [{ ...note, isPart: true, sentences: numbered(texts) }]));
      continue;
    }
    const [texts] = cuts;
    if (!open || open.size + size(texts) > PIECE) units.push([(open = { size: 0, count: 0, piece: [] }).piece]);
    open.piece.push({ ...note, isPart: false, sentences: numbered(texts, open.count) });
    open.size += size(texts);
    open.count += texts.length;
  }
  return units;
}

export const promptOf = (piece, known = []) =>
  [
    BRIEF,
    known.length ? `The memory already holds these, and what they say is newer than the notes:\n${known.map(({ subject, fact }) => `- ${subject}: ${fact}`).join("\n")}` : "",
    ...piece.map(({ name, type, date, isPart, sentences }) => `<note name="${name}"${type && ` type="${type}"`} saved="${date}"${isPart ? ' part="true"' : ""}>\n${sentences.map(({ n, text }) => `[${n}] ${text}`).join("\n")}\n</note>`),
  ]
    .filter(Boolean)
    .join("\n\n");

export const againOf = (prompt, answer, wrong) =>
  `${prompt}\n\nYou answered:\n${answer}\n\nA program found this in it:\n${wrong.map((line) => `- ${line}`).join("\n")}\n\nSend the whole JSON again with these mended. A name, number or quotation that is reported missing may stay out when it belongs to an old value or to what you leave out for a reason; then say nothing of it and answer as before.`;

const squash = (text) => text.replace(/[\s*]+/g, " ").trim();
const plain = (text) => squash(text).replace(/[“”„«»「」『』]/g, '"').replace(/[‘’]/g, "'");
const NUMBER = /(?<![\p{L}\d.])[$#~]?\d[\d,.:/-]*\d%?|(?<![\p{L}\d.])\d+%?/gu;
const CODE = /`([^`\n]+)`/g;
const QUOTED = /"([^"\n]{4,})"/g;
const exact = (text) => ({
  numbers: [...text.replace(CODE, " ").matchAll(NUMBER)].map(([number]) => number.replace(/[.,:/-]+$/, "")),
  codes: [...text.matchAll(CODE)].map(([, code]) => code),
  quotes: [...plain(text).matchAll(QUOTED)].map(([, quote]) => quote),
});

// What a text says that its source does not: a quotation, something in backticks, one of its `commands`, a number.
export function strangeIn(text, source, commands = []) {
  const { quotes, codes, numbers } = exact(text);
  const inSource = plain(source);
  return [...new Set([...quotes.filter((quote) => !inSource.includes(quote.replace(/[.,]$/, ""))), ...[...codes, ...commands, ...numbers].filter((one) => !source.includes(one))])];
}

const written = (value) => (typeof value === "string" ? value.trim() : "");
const words = (list) => (Array.isArray(list) ? list.map(written).filter(Boolean) : []);
const numbers = (list) => (Array.isArray(list) ? list.filter(Number.isInteger) : []);
const cut = (text) => (text.length > 90 ? `${text.slice(0, 90)}…` : text);

// The entries of the model's answer to `piece`, with what is `wrong` with them, and the names `lost`, which are told to the model once: whether one belongs to an old value only it can say.
export function readAnswer(text, piece) {
  const answer = jsonIn(text, ({ entries, left }) => Array.isArray(entries) && Array.isArray(left));
  if (!answer) return { entries: [], wrong: ["The answer is not the JSON asked for."], lost: [], broken: piece.map(({ name }) => name) };
  const all = piece.flatMap((note) => note.sentences.map((sentence) => ({ ...sentence, note })));
  const at = new Map(all.map((sentence) => [sentence.n, sentence]));
  const wrong = [];
  const broken = new Set();
  const entries = answer.entries.map((raw) => ({ note: written(raw?.note), subject: slug(raw?.subject), fact: written(raw?.fact), basis: written(raw?.basis).replace(/\s*[\r\n]+\s*/g, " "), detail: written(raw?.detail), files: words(raw?.files), commands: words(raw?.commands).map((command) => command.replace(/\s+/g, " ")), ...(typeof raw?.person === "boolean" && { isPerson: raw.person }), from: numbers(raw?.from) }));
  const held = new Set();
  for (const entry of entries) {
    const { subject, fact, basis, detail, commands, from } = entry;
    const own = from.map((n) => at.get(n)).filter(Boolean);
    const note = piece.find(({ name }) => name === entry.note) ?? own[0]?.note;
    const bad = (line) => {
      wrong.push(`\`${subject || "?"}\`: ${line}`);
      if (note) broken.add(note.name);
    };
    if (!note) wrong.push(`\`${subject || "?"}\` names no note and no sentence that is there.`);
    if (!subject || subject.length > SUBJECT) bad(`\`subject\` is missing or longer than ${SUBJECT} characters.`);
    if (!fact || /[\r\n]/.test(fact)) bad("`fact` is one line and not empty.");
    if (fact.length > FACT) bad(`\`fact\` has ${fact.length} characters, ${FACT} at most.`);
    if (detail.length > DETAIL) bad(`\`detail\` has ${detail.length} characters, ${DETAIL} at most: split the entry if it holds more than one fact, or say it shorter.`);
    if (holdsSecret([fact, basis, detail, ...commands, ...entry.files].join("\n"))) bad("it holds a key or a password: say where it is kept, without the value, or leave its sentence out as \"secret\".");
    if (!from.length) bad("`from` names no sentence.");
    if (!note) continue;
    entry.of = note;
    const source = `${note.sentences.map((sentence) => sentence.text).join("\n")}\n${note.date} ${note.name}`;
    const strange = strangeIn([fact, basis, detail].join("\n"), source, commands);
    if (strange.length) bad(`the note does not say ${strange.map((one) => `"${cut(one)}"`).join(", ")}.`);
    for (const n of from) held.add(n);
  }
  const left = new Set(answer.left.flatMap((one) => (WHY.includes(one?.why) ? numbers(one.from) : [])));
  const missing = all.filter(({ n }) => !held.has(n) && !left.has(n));
  for (const { n, text: sentence, note } of missing) {
    wrong.push(`[${n}] is neither in an entry nor left out: ${cut(sentence)}`);
    broken.add(note.name);
  }
  // Without their marks, since a name may stand in the entry without its backticks.
  const lost = all
    .filter(({ n }) => held.has(n))
    .flatMap(({ n, text: sentence, note }) => {
      const body = plain(entries.filter((entry) => entry.of?.name === note.name).map(({ fact, basis, detail }) => `${fact}\n${basis}\n${detail}`).join("\n")).replaceAll("`", "");
      const { numbers: some, codes, quotes } = exact(sentence);
      const gone = [...new Set([...some, ...codes, ...quotes])].filter((one) => !body.includes(plain(one).replaceAll("`", "")));
      return gone.length ? [`[${n}] is in an entry without ${gone.map((one) => `"${cut(one)}"`).join(", ")}`] : [];
    });
  return { entries, wrong, lost, left: all.filter(({ n }) => left.has(n) && !held.has(n)).map(({ text: sentence, note, n }) => ({ note: note.name, text: sentence, why: answer.left.find((one) => numbers(one?.from).includes(n)).why })), broken: [...broken] };
}

// Does `work` for each item, some at once, and is done with all of them before it fails: a lock held over it is let go by then. One file after the other, 716 took over 3 minutes.
export async function each(items, work) {
  const inTurn = atMost(20);
  const failed = (await Promise.allSettled(items.map((item) => inTurn(() => work(item))))).find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
}
export function atMost(count) {
  const queue = [];
  let free = count;
  return async (work) => {
    if (free) free--;
    else await new Promise((go) => queue.push(go));
    try {
      return await work();
    } finally {
      if (queue.length) queue.shift()();
      else free++;
    }
  };
}

const TRIES = 3;
// A unit through the model. `broken` holds the notes that are not wholly in the entries.
export async function moved(unit, known, ask) {
  const read = await Promise.all(unit.map((piece) => movedPiece(piece, known, ask)));
  return { entries: read.flatMap(({ entries }) => entries), broken: new Set(read.flatMap(({ broken }) => broken)) };
}
// Sent back with what is wrong until it is right.
async function movedPiece(piece, known, ask) {
  if (!piece.some(({ sentences }) => sentences.length)) return { entries: [], broken: [] };
  const prompt = promptOf(piece, known);
  let answer = await ask(prompt);
  let read = readAnswer(answer, piece);
  for (let n = 1; n < TRIES && (read.wrong.length || (n === 1 && read.lost.length)); n++) {
    const next = await ask(againOf(prompt, answer, [...read.wrong, ...(n === 1 ? read.lost : [])]));
    const again = readAnswer(next, piece);
    if (again.wrong.length > read.wrong.length) break;
    [answer, read] = [next, again];
  }
  return { entries: read.entries.filter(({ of }) => of), broken: read.broken };
}

// Where the note says nothing, or names the person without their words, the note itself is what the fact rests on.
function basisOf({ basis, of: { name, type, date } }) {
  const said = NAMES_PERSON.test(basis) && !QUOTES.test(basis) ? "" : basis;
  const from = `Claude Code's memory \`${name}\`, saved ${date}`;
  const whose = said || !["user", "feedback"].includes(type) ? "" : ", which keeps what the person told, not in their words";
  return [said, `${from}${whose}`].filter(Boolean).join("; ");
}
// A basis without the note it was taken over from, which its file still names: a session gains nothing by it. That the person told it stays.
export const withoutNote = (basis) =>
  basis
    .replace(/(^|; )Claude Code's memory `[^`]*`, saved [\d-]+(, which keeps what the person told, not in their words)?(?=;|$)/g, (_, before, isTold) => (isTold ? `${before}told by the person` : ""))
    .replace(/^; /, "");

// The entries as files. None takes the place of one the memory has. A link names a note, which is no entry, so its brackets go.
function filesOf(entries, taken) {
  const names = new Set(taken);
  const bare = (text) => text.replace(/\[\[([^\]\n]+)\]\]/g, "$1");
  // One look is not enough to say that a fact is not the person's: the regular check looks at the note again.
  return entries.map((entry) => {
    let subject = entry.subject;
    for (let n = 2; names.has(subject); n++) subject = `${entry.subject}-${n}`;
    names.add(subject);
    return { subject, text: textOf({ fact: bare(entry.fact), basis: bare(basisOf(entry)), detail: bare(entry.detail), isPerson: entry.isPerson || undefined, files: entry.files, commands: entry.commands }, new Date(`${entry.of.date}T12:00`)) };
  });
}

const DAY_MS = 24 * 3600_000;
// Longer than one unit takes: a run that got on writes the marker with each, so an older one ended with its session.
const RUN_MS = 20 * 60_000;
const RUNS = 5;
// Beside the entries: the notes `taken`, when a run last `tried` or got on, and how many `tries` ended with notes left.
const markerOf = ({ folder }) => under(folder, ".import.json");
const readMarker = async (place, io) => json(await io.read(markerOf(place))) ?? {};
const takenIn = ({ taken }) => new Set(Array.isArray(taken) ? taken : []);

// Undefined where nothing waits to be taken over. Writing `started` to `marker` claims the run.
export async function dueImport(place, source, io, now = new Date()) {
  const last = await readMarker(place, io);
  const at = now.getTime();
  const tries = last.tries ?? 0;
  const held = tries ? Math.min(2 ** (tries - 1), 7) * DAY_MS : RUN_MS;
  if (tries >= RUNS || (last.tried <= at && at - last.tried < held)) return undefined;
  const taken = takenIn(last);
  const notes = (await notesOf(source, io)).filter(({ name }) => !taken.has(name));
  return notes.length ? { notes, marker: markerOf(place), started: JSON.stringify({ ...last, tried: at }) } : undefined;
}

const IMPORTED = /Claude Code's memory `/;
// What the memory held before, or was told since. What other notes gave comes from the same time as these.
export async function knownIn(place, io) {
  return (await factsIn(place, io)).filter(({ fact, basis }) => fact && !IMPORTED.test(basis));
}

// A run that ended before it entered its notes as taken left facts of them, which come again now. Resolves those that were changed since, which stay.
// The person's facts are left alone: a note of the same name in another project can have given one.
async function clearHalf(dates, place, io) {
  const changed = new Set();
  const files = [...(await projectEntries(place, io))].flatMap(([subject, some]) => some.map((file) => ({ ...file, subject })));
  await each(files, async (file) => {
    const { basis, confirmed } = parts(file.text);
    const [note, ...more] = notesIn(basis);
    if (more.length || !dates.has(note)) return;
    if (confirmed === dates.get(note)) await drop(file, io);
    else changed.add(`${note}\n${file.subject}`);
  });
  return changed;
}

// Saves what a unit gave and enters its notes as taken, all under the memory's lock. Resolves how many entries it made.
export async function keepUnit({ entries, broken }, unit, place, io, now = new Date()) {
  // A file the note names can be gone by now. What one held when the note was written nobody knows, so the entry gets no print of it.
  const tied = async (paths) => (await Promise.all(paths.map((path) => fileNamed(path, { roots: [], ...place })).map(async (path) => ((await isThere(path, place, io)) ? [path] : [])))).flat();
  const good = await Promise.all(entries.filter(({ of }) => !broken.has(of.name)).map(async (entry) => ({ ...entry, files: await tied(entry.files) })));
  const last = await readMarker(place, io);
  const changed = await clearHalf(new Map(unit.flat().filter(({ name }) => !broken.has(name) && !takenIn(last).has(name)).map(({ name, date }) => [name, date])), place, io);
  const files = filesOf(good.filter(({ subject, of }) => !changed.has(`${of.name}\n${subject}`)), (await entriesOf(place, io)).keys());
  await each(files, ({ subject, text }) => io.replace(under(place.folder, `${subject}.md`), text));
  const names = unit.flat().map(({ name }) => name).filter((name) => !broken.has(name));
  await io.replace(markerOf(place), JSON.stringify({ taken: [...new Set([...takenIn(last), ...names])], tried: now.getTime(), ...(last.tries && { tries: last.tries }) }));
  return files.length;
}
// Ends a run. One with notes left holds the next one off, for a day at first and then for longer, and the fifth is the last.
export async function endRun(place, source, io) {
  const last = await readMarker(place, io);
  const taken = takenIn(last);
  const left = (await notesOf(source, io)).filter(({ name }) => !taken.has(name)).length;
  await io.replace(markerOf(place), JSON.stringify({ ...last, tries: left ? (last.tries ?? 0) + 1 : 0 }));
  return left;
}

// For a session that has neither these notes as entries nor Claude Code's own list of them.
export async function waitingNote(place, source, io) {
  const taken = takenIn(await readMarker(place, io));
  const files = (await io.exists(source)) ? (await io.list(source)).map(({ name }) => name).filter((name) => name.endsWith(".md") && name !== INDEX) : [];
  const lines = ((await io.read(under(source, INDEX))) ?? "").split(/\r?\n/).filter((line) => line.trim() && !/^\s*#/.test(line));
  const shown = lines.filter((line) => !taken.has(nameOf(files.includes(fileIn(line)) ? fileIn(line) : INDEX)));
  const unlisted = files.filter((name) => !taken.has(nameOf(name)) && !shown.some((line) => fileIn(line) === name)).map((name) => `- ${name}`);
  if (!shown.length && !unlisted.length) return "";
  return ` Notes of Claude Code's memory that empstack has yet to take over are in \`${source}\`. Read one there when its line touches what you do:\n${[...shown, ...unlisted].join("\n")}`;
}

export const toldStart = (count, language) =>
  language === "Korean" ? `empstack이 Claude Code 메모리의 노트 ${count}개를 자기 메모리로 옮기는 중. 작업은 그대로 하면 됨.` : `empstack is taking over the ${count} note${count > 1 ? "s" : ""} of Claude Code's memory. Go on with your work.`;
export function toldEnd({ made, left, isOn }, { folder }, language) {
  if (language === "Korean")
    return `empstack이 Claude Code 메모리를 사실 ${made}개로 옮김: ${folder}. 원래 노트는 그대로 있음.${left ? ` 옮기지 못한 노트 ${left}개는 다음에 다시 함.` : ""}${isOn && !left ? " 이제 settings.json에 autoMemoryEnabled: false를 넣으면 세션마다 두 번 읽지 않음." : ""}`;
  return `empstack took over Claude Code's memory as ${made} fact${made === 1 ? "" : "s"}: ${folder}. The notes stay where they are.${left ? ` ${left} could not be taken over yet and will be tried again.` : ""}${isOn && !left ? " With autoMemoryEnabled: false in settings.json, sessions no longer read both." : ""}`;
}
export const newsOf = (made, { folder }) => `[empstack] The memory in \`${folder}\` now also holds ${made} fact${made === 1 ? "" : "s"} taken over from Claude Code's memory. They come to you as they are needed; to look one up, search the folder.`;
