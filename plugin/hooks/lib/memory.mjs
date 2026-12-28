// empstack's memory: one fact per file under <claude config>/empstack/memory/<project>/, changed only through the `memory` tool, which checks form.
// Whether a fact is true, no check here can say.
import { checkout } from "./entry.mjs";
import { resolvePath, sha1 } from "./identity.mjs";
import { folded, inside, isAbsolute, parent, under, within } from "./paths.mjs";
import { EDIT_TOOLS } from "./same-file.mjs";
import { wholeOf } from "./secret-masking.mjs";
import { SHELLS, isReadOnly } from "./serial-reads.mjs";

export const MEMORY_TOOL = "mcp__empstack__memory";
export const SUBJECT = 60;
const FOLDER = 40;
export const FACT = 150;
export const DETAIL = 1500;

export const MEMORY_TOOL_DESCRIPTION =
  "Saves, replaces or deletes one fact in empstack's memory of this project. What the person asks you to remember you save in the same turn, a rule for every session too, and what they ask you to forget you delete. Unasked, save as soon as you learn something a later session needs and nothing else records: who the person is, how they want you to work and answer, what they decided and why, what you measured, where something outside the repository is. Leave out what the code, git, the changelog, CLAUDE.md or the docs say, how the code works now, passing state (versions, what is pushed or running) and secrets. Write a fact as it holds now, never what it was before or that it changed: old values are kept elsewhere. Replace an entry when its fact changes or was wrong, delete it when nobody needs it.";

export const MEMORY_INPUT = {
  type: "object",
  properties: {
    subject: { type: "string", description: "What the fact is about, such as `release-day`. It names the file, so a new value of the same fact keeps the subject" },
    fact: { type: "string", description: `The value itself in one line of up to ${FACT} characters. Every session reads this line` },
    basis: { type: "string", description: "Where the value comes from: the person's own words in quotes with the date, or what was measured, how and on which version. For a delete, why" },
    detail: { type: "string", description: `Only what the line leaves out and a session would miss, up to ${DETAIL} characters. [[subject]] links another entry` },
    replaces: { type: "array", items: { type: "string" }, description: "The subjects of the entries this one takes the place of, its own old value included" },
    delete: { type: "boolean", description: "true deletes the subject" },
  },
  required: ["subject", "basis"],
};

// One spelling per subject. What is left has no separator, so it names no other folder.
export const slug = (raw) =>
  typeof raw === "string" ? raw.normalize("NFC").toLowerCase().replace(/\.md$/, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") : "";

// Where the memory of the project at `cwd` is: that of its main checkout, or of the bare repository its worktrees share (`app.git`, or the folder around `.bare`).
// The name's hash tells apart what its letters do not: folders of one name.
export async function projectMemory(cwd, io) {
  const config = (await io.claudeDir())?.replace(/(?<=[^\\/:])[\\/]+$/, "");
  if (!config) return undefined;
  const isWindows = await io.isWindows();
  const { dir = cwd, shared } = (await checkout(cwd, io)) ?? {};
  const main = !shared ? dir : /[\\/]\.[^\\/]+$/.test(shared) ? parent(shared) : shared;
  const path = main.replace(/\\/g, "/").replace(/\/+$/, "");
  const called = [...slug(path.slice(path.lastIndexOf("/") + 1))].slice(0, FOLDER).join("");
  const name = [called, (await sha1(isWindows ? folded(path) : path)).slice(0, 10)].filter(Boolean).join("-");
  const base = under(config, "empstack");
  return { folder: under(base, "memory", name), replaced: under(base, "memory-replaced", name), roots: [...new Set([dir, main])], isWindows };
}

// Each entry by its subject. A person names a file their own way, so two files (`db_port.md`, `db-port.md`) can spell one subject and are then one entry.
export async function entriesOf({ folder }, io) {
  const entries = new Map();
  if (!(await io.exists(folder))) return entries;
  const names = (await io.list(folder)).map(({ name }) => name).filter((name) => name.endsWith(".md")).sort();
  const files = await Promise.all(names.map(async (name) => ({ name: name.slice(0, -3), path: under(folder, name), text: await io.read(under(folder, name)) })));
  for (const file of files) {
    const subject = slug(file.name) || file.name;
    entries.set(subject, [...(entries.get(subject) ?? []), file]);
  }
  return entries;
}
export const said = (files) => files?.map(({ text = "" }) => text.trim()).join("\n\n");

// A person may write one by hand, so a value needs no quotes.
export function parts(text = "") {
  const [head, fields = ""] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text) ?? [""];
  const value = (name) => {
    const raw = new RegExp(`^${name}:[ \\t]*(.*?)\\r?$`, "m").exec(fields)?.[1] ?? "";
    try {
      const read = JSON.parse(raw);
      if (typeof read === "string") return read.replace(/\s*[\r\n]\s*/g, " ");
    } catch {}
    return raw;
  };
  return { head, fact: value("fact"), basis: value("basis"), detail: text.slice(head.length).trim() };
}

const listed = (entries) =>
  `Its facts follow. A line gives only the main point: \`<subject>.md\` there says what it rests on and when it was confirmed, and one marked [more] holds further rules, decisions and numbers. Before you propose, change or answer something, read the entries it touches and search the folder for it.\n${[...entries.values()]
    .flat()
    .map(({ name, text }) => {
      const { fact, detail } = parts(text);
      return `- ${name}: ${fact || "(no fact line; read the file)"}${fact && detail ? " [more]" : ""}`;
    })
    .join("\n")}`;
export async function indexNote(place, io) {
  const entries = await entriesOf(place, io);
  return ` empstack keeps this project's memory in \`${place.folder}\`. Only the tool \`${MEMORY_TOOL}\` changes it: when the person says how you should work or answer from now on, or asks you to remember something, call it in that same turn, before you answer. It takes the place of Claude Code's auto memory: save nothing there. ${entries.size ? listed(entries) : "It is empty so far."}`;
}

// Claude Code gives its own memory to every subagent but Explore and Plan. A fork has the whole conversation, and the check gets the entries with its task.
const TOLD_NOTHING = /^(?:Explore|Plan|fork|.*:memory-check)$/;
export async function agentNote(type, place, io) {
  if (TOLD_NOTHING.test(type)) return undefined;
  const entries = await entriesOf(place, io);
  return entries.size ? `What the memory of this project holds, kept in \`${place.folder}\`. You cannot change it: if you learn something that belongs there, or that one of these is wrong, say so in your report. ${listed(entries)}` : undefined;
}

// "user" says who, not what they said, and nobody can check it later. "the user's 78 sessions", "the user manual" and a file's name are no such claim.
export const NAMES_PERSON = new RegExp(
  [
    /(?:^|\b(?:the|by|from|with|per|asked|told)\s+)(?:user|person)/.source +
      `(?:${[
        /\s*(?:$|[,:;()–—]|\.(?!\w)|\d{4})/.source,
        /[\s-]+(?:said|says|told|asked|asks|wants?|wanted|decided|decides|confirmed|confirms|approved|prefers|preferred|chose|chooses|requested|requests|stated|agreed|rejected)\b/.source,
        /['’]s\s+(?:\w+\s+)?(?:decision|request|words?|preference|choice|wish|instruction|answer|approval|confirmation)\b/.source,
      ].join("|")})`,
    /(?:사용자|유저)님?(?:\s*(?:$|[,.:;()–—-]|\d{4})|(?:가|는|께서|에게|한테|와|랑)(?=\s|$)|의?\s*(?:결정|요청|지시|확인|확정|승인|선호|말|발언|답변|의견|합의|동의))/.source,
  ].join("|"),
  "i",
);
// An apostrophe is no quote: a single one opens after a space, a colon or nothing.
export const QUOTES = /["“”„«»「」『』‘]|(?:^|[\s:(])'[^'\n]+'/;

const LINK = /\[\[([\p{L}\p{M}\p{N}._-]+)\]\]/gu;
export const linksIn = (text) => [...(text ?? "").matchAll(LINK)].map(([, name]) => slug(name));
export const linkedFrom = (subject, entries) => [...entries].filter(([name, files]) => name !== subject && linksIn(said(files)).includes(subject)).map(([name]) => name);

// A path that leads nowhere is one whose first folder is there and the rest is not. A route, a command and most branches have no such folder.
const isWholePath = (path) => isAbsolute(path) || /^~[\\/]/.test(path);
// The place in the file, the test or the commit that a path may end with.
const POINTER = /(?:#.*|::.*|:\d[\d:,-]*|@[\w./-]+)$/;
async function isDead(path, place, io) {
  const isWhole = isWholePath(path);
  const spelt = [...new Set([path, path.replace(POINTER, "")])];
  const looks = (isWhole ? place.roots.slice(0, 1) : place.roots).flatMap((root) => spelt.map((one) => ({ root, one }))).map(({ root, one }) => {
    const whole = wholeOf(one, { ...place, root });
    const first = isWhole ? /^(?:[A-Za-z]:)?\/[^/]*/.exec(whole)[0] : resolvePath(root, path.split(/[\\/]+/).find((part) => part !== "."));
    return { whole, first };
  });
  // A whole path may hold spaces, or be a program with its arguments behind it.
  const read = looks.flatMap(({ whole }) => (isWhole ? whole.split(" ").map((_, i, words) => words.slice(0, i + 1).join(" ")) : [whole]));
  if ((await Promise.all(read.map((one) => io.exists(one)))).some(Boolean)) return false;
  return (await Promise.all(looks.map(({ first }) => io.exists(first)))).some(Boolean);
}
export async function deadPaths(text, place, io) {
  const named = [...text.matchAll(/`([^`\n]+)`/g)].map(([, path]) => path).filter((path) => /[\\/]/.test(path) && (isWholePath(path) || !/\s/.test(path)) && !/[*?<>{}|$]|:\/\/|^[\\/]{2}/.test(path));
  const dead = await Promise.all([...new Set(named)].map(async (path) => ((await isDead(path, place, io)) ? path : undefined)));
  return dead.filter((path) => path !== undefined);
}

const two = (n) => String(n).padStart(2, "0");
export const dayOf = (at) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const written = (value) => (typeof value === "string" ? value.trim() : "");
const code = (names) => names.map((name) => `\`${name}\``).join(", ");

// What is wrong with the call, all at once, so that one more call can mend it.
async function wrongWith({ subject, fact, basis, detail, names, isDelete }, entries, place, io) {
  const wrong = [];
  if (!subject) wrong.push("`subject` is missing: name what the fact is about in letters, digits and hyphens.");
  if (subject.length > SUBJECT) wrong.push(`\`subject\` has ${subject.length} characters, ${SUBJECT} at most.`);
  if (!basis) wrong.push(`\`basis\` is missing: ${isDelete ? "say why the entry goes" : "say where the fact comes from"}.`);
  else if (!isDelete && NAMES_PERSON.test(basis) && !QUOTES.test(basis)) wrong.push("`basis` names the person and not what they said: quote their words. If they said nothing of the kind, name what the fact does rest on.");
  if (isDelete) {
    if (subject && !entries.has(subject)) wrong.push(`There is no entry \`${subject}\`.`);
    const from = linkedFrom(subject, entries);
    if (from.length) wrong.push(`${code(from)} link${from.length > 1 ? "" : "s"} to \`${subject}\`: replace ${from.length > 1 ? "them" : "it"} without the link first.`);
    return wrong;
  }
  if (!fact) wrong.push("`fact` is missing: give the value itself in one line.");
  if (/[\r\n]/.test(fact)) wrong.push("`fact` is one line; the rest goes in `detail`.");
  if (fact.length > FACT) wrong.push(`\`fact\` has ${fact.length} characters, ${FACT} at most: give the value, and the rest in \`detail\`.`);
  if (detail.length > DETAIL) wrong.push(`\`detail\` has ${detail.length} characters, ${DETAIL} at most: cut it, or split it if it holds more than one fact.`);
  const unknown = names.filter((name) => !entries.has(name));
  if (unknown.length) wrong.push(`\`replaces\` names ${code(unknown)}, and there is no such entry. If another session deleted it, save the fact only if it still holds, without \`replaces\`.`);
  const links = [...new Set(linksIn(`${fact}\n${detail}`))].filter((name) => name !== subject && (!entries.has(name) || names.includes(name)));
  if (links.length) wrong.push(`${links.map((name) => `[[${name}]]`).join(", ")} lead${links.length > 1 ? "" : "s"} to no entry.`);
  const dead = await deadPaths([fact, detail, basis].join("\n"), place, io);
  if (dead.length) wrong.push(`${code(dead)}: nothing is there. Correct the path, or write it without backticks if it is a branch, is on another machine, is gone or is still to come.`);
  return wrong;
}

// Shown the old value, a model writes it into the new entry ("before: Tuesday") unless told not to.
const AS_IT_HOLDS = "To put yours in its place, name it in `replaces` and send the whole fact as it holds now, with what is still true of the old text. Leave out what it was before and that it changed: the old text is kept elsewhere.";

// Told that, small models still write it, so the sentences that do are named. English and Korean only, and a sentence can be right after all, so the same text sent again passes.
const TELLS_PAST = new RegExp(
  [
    /^(?:this )?(?:entry )?replaces\b|\b(?:(?:earlier|previous|prior|former|old) (?:entry|decision|value|rule|plan|fact|choice|policy|note)s?|previously|formerly|supersed(?:es|ed)|used to be|reversed (?:that|this|it)|(?:was|were|been) (?:reversed|overturned|replaced))\b/.source,
    /(?:이전|기존|예전|종전)의?\s*(?:값|결정|항목|기록|규칙|방침|계획)|(?:이전|예전|그\s*전)(?:에는|엔|에\s*있던)|종전|뒤집(?:힘|음|혔|었|은)|(?:에서|으로|로)\s*(?:바뀜|바뀌었|변경됨|변경되었)/.source,
  ].join("|"),
  "i",
);
export const pastIn = (text) => text.split(/(?<=[.!?。])\s+|\n+/).filter((sentence) => TELLS_PAST.test(sentence));

export const textOf = ({ fact, basis, detail }, now) => `---\nfact: ${JSON.stringify(fact)}\nbasis: ${JSON.stringify(basis)}\nconfirmed: ${dayOf(now)}\n---\n${detail && `\n${detail}\n`}`;

// Resolves the path an old value is kept at.
export async function keep(name, text, why, place, io, now) {
  const stamp = `${dayOf(now)}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}-${String(now.getMilliseconds()).padStart(3, "0")}`;
  const path = under(place.replaced, `${name}.${stamp}.md`);
  await io.replace(path, `<!-- ${why.replaceAll("--", "- -")} -->\n${text}\n`);
  return path;
}
export async function drop({ path, text }, io) {
  if ((await io.read(path)) !== text) throw new Error(`${path} changed meanwhile`);
  await io.remove(path);
  if (await io.exists(path)) throw new Error(`${path} could not be removed`);
}

// `seen` holds each entry as this tool last showed it: a value goes only with its text and AS_IT_HOLDS right before the one who takes it away. A Read shows no such advice, so it does not count.
export async function change(input, place, seen, io, now = new Date()) {
  const isDelete = input.delete === true;
  const subject = slug(input.subject);
  const names = [...new Set([input.replaces ?? []].flat().map(slug).filter(Boolean))];
  const asked = { subject, fact: written(input.fact), basis: written(input.basis), detail: written(input.detail), names, isDelete };
  const entries = await entriesOf(place, io);
  const wrong = await wrongWith(asked, entries, place, io);
  const isTaken = !isDelete && entries.has(subject) && !names.includes(subject);
  const gone = [...new Set([...(isDelete ? [] : names), subject])].filter((name) => entries.has(name));
  const unread = gone.flatMap((name) => entries.get(name)).filter(({ text }) => text === undefined);
  if (unread.length) throw new Error(`${unread.map(({ path }) => path).join(", ")} cannot be read`);
  const unseen = gone.filter((name) => seen.get(name) !== said(entries.get(name)) || (isTaken && name === subject));
  if (isTaken) wrong.push(`\`${subject}\` is there already. ${AS_IT_HOLDS} If it is another fact, give it another subject.`);
  else if (unseen.length) wrong.push(`This takes away ${code(unseen)}: below is what ${unseen.length > 1 ? "they say" : "it says"} now. ${isDelete ? "Send the call again if it should still go." : AS_IT_HOLDS}`);
  const value = `${asked.fact}\n${asked.detail}`;
  const past = !isDelete && gone.length && seen.get(`past ${subject}`) !== value ? pastIn(value) : [];
  if (past.length) {
    seen.set(`past ${subject}`, value);
    wrong.push(`This tells what was before, not what holds now: ${past.map((sentence) => `"${sentence}"`).join(", ")}. Leave it out; if it does hold now, send the same text again.`);
  }
  if (wrong.length) {
    for (const name of unseen) seen.set(name, said(entries.get(name)));
    return { deny: [`[empstack] The memory was not changed.`, ...wrong.map((line) => `- ${line}`), ...unseen.map((name) => `\n\`${name}\` now:\n${said(entries.get(name))}`)].join("\n") };
  }

  // The old values are safe before the first of them goes.
  const why = isDelete ? `deleted ${dayOf(now)}: ${asked.basis}` : `replaced ${dayOf(now)} by ${subject}`;
  const kept = await Promise.all(gone.map((name) => keep(name, said(entries.get(name)), why, place, io, now)));
  // A file keeps the name the person gave it: on a disk that ignores case, a second spelling would be the same file.
  const target = isDelete ? undefined : (entries.get(subject)?.[0] ?? { path: under(place.folder, `${subject}.md`) });
  if (target) {
    const text = textOf(asked, now);
    await io.put(target.path, target.text, text);
    seen.set(subject, said([{ text }]));
  }
  const removed = isDelete ? [subject] : gone.filter((name) => name !== subject);
  for (const { path, text } of [...entries].flatMap(([name, files]) => (gone.includes(name) ? [] : files))) {
    if (linksIn(text).some((link) => removed.includes(link))) await io.put(path, text, text.replace(LINK, (link, to) => (removed.includes(slug(to)) ? `[[${subject}]]` : link)));
  }
  for (const file of gone.flatMap((name) => entries.get(name))) if (file.path !== target?.path) await drop(file, io);
  const where = kept.length ? ` The old ${kept.length > 1 ? "values are" : "value is"} kept at ${kept.join(", ")}.` : "";
  return { result: `${isDelete ? "Deleted" : "Saved"} \`${subject}\`.${where}` };
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const spelt = (path) => path.split(/[\\/]+/).map(literal).join("[\\\\/]+");
// The input of a call that names the memory's folder, with a folder of the project in its place. Claude Code knows what a command does and allows one that only reads the project,
// so its answer to that call says whether this one may read the memory without a yes. Undefined for a call that names no memory or could leave it by `..`.
export function asInProject(tool, input, { folder, home, isWindows }, cwd) {
  if (!isReadOnly(tool, input) || within(parent(folder), inside(cwd, "x"))) return undefined;
  const drive = isWindows && /^([a-z]):/i.exec(folder);
  const names = [spelt(folder), drive && `/${drive[1]}${spelt(folder.slice(2))}`, home && within(home, folder) && `~${spelt(folder.slice(home.length))}`].filter(Boolean);
  const named = new RegExp(`(?<![\\w.:/\\\\-])(?:${names.join("|")})(?![\\w.-])`, isWindows ? "gi" : "g");
  const swapped = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === "string" ? value.replace(named, () => inside(cwd, "empstack-memory")) : value]));
  const isNamed = Object.keys(input).some((key) => swapped[key] !== input[key]);
  return isNamed && !Object.values(input).some((value) => /(?:^|[\s"'\\/])\.\.(?:$|[\s"'\\/;|&)])/.test(value)) ? swapped : undefined;
}

// Whether a call changes the entries in `root` past the tool. It stops an agent that takes the short way, not a program set on getting round it.
export function writesPast({ tool_name, tool_input: i = {}, cwd }, root, where) {
  if (EDIT_TOOLS.has(tool_name)) {
    const path = i.file_path ?? i.notebook_path;
    return typeof path === "string" && within(root, wholeOf(path, { ...where, root: cwd }));
  }
  if (!SHELLS.has(tool_name) || isReadOnly(tool_name, { command: i.command })) return false;
  const tail = literal(folded(root).split("/").slice(-3).join("/"));
  const names = new RegExp(`${tail}(?![\\w.-])`).test(folded(i.command).replace(/\/{2,}/g, "/"));
  return names || (within(root, inside(cwd, "x")) && !/^\s*cd\s/.test(i.command));
}
