// empstack's memory: one fact per file under <claude config>/empstack/memory/<project>/, or person/ for what holds in every project, changed only through the `memory` tool, which checks form.
// Whether a fact is true, no check here can say. Each fact is filed under a topic and says what brings it to a session: every start (`always`), a file, a command, or a request it fits.
import { writtenBy } from "./call-files.mjs";
import { checkout } from "./entry.mjs";
import { resolvePath, sha1 } from "./identity.mjs";
import { json } from "./lines.mjs";
import { folded, inside, isAbsolute, parent, under, within } from "./paths.mjs";
import { PLAIN, readGit } from "./repository.mjs";
import { EDIT_TOOLS } from "./same-file.mjs";
import { wholeOf } from "./secret-masking.mjs";
import { SHELLS, isReadOnly } from "./serial-reads.mjs";
import { KNOWN_KEY } from "./te/redact.mjs";

export const MEMORY_TOOL = "mcp__empstack__memory";
export const SUBJECT = 60;
const FOLDER = 40;
export const FACT = 150;
export const DETAIL = 1500;
// What the rules told whole at every start may take together, well under the 25 KB at which Claude Code cuts its own list.
export const RULES = 10_000;

export const MEMORY_TOOL_DESCRIPTION =
  "Saves, replaces or deletes one fact in empstack's memory. What the person asks you to remember you save in the same turn, a rule for every session too, and what they ask you to forget you delete. Unasked, save as soon as you learn something that would change how work is done and nothing else records: who the person is, how they want you to work and answer, what they decided and why, what you measured, where something outside the repository is. Leave out what the code, git, the changelog, CLAUDE.md or the docs say, how the code works now, passing state (versions, what is pushed or running) and secrets. Write a fact as it holds now, never what it was before or that it changed: old values are kept elsewhere. Replace an entry when its fact changes or was wrong, delete it when nobody needs it. Nobody reads the whole memory: a fact comes by what it is tied to with `always`, `files` or `commands`, and one tied to nothing with a request it fits.";

export const MEMORY_INPUT = {
  type: "object",
  properties: {
    subject: { type: "string", description: "What the fact is about, such as `release-day`. It names the file, so a new value of the same fact keeps the subject" },
    topic: { type: "string", description: "What it is filed under with other facts, such as `release`: one of the topics the memory has, a new one only where none fits" },
    fact: { type: "string", description: `The value itself in one line of up to ${FACT} characters. By this line alone a session finds it: what it does not show, such as a second decision, needs an entry of its own` },
    basis: { type: "string", description: "Where the value comes from: the person's own words in quotes with the date, or what was measured, how and on which version. For a delete, why" },
    detail: { type: "string", description: `What belongs to that line and a session would miss, such as its reasons and exceptions, up to ${DETAIL} characters. [[subject]] links another entry` },
    always: { type: "boolean", description: "true for a rule that any work here must follow from its start, such as how to answer. Every session reads it whole, so keep these few and short" },
    files: { type: "array", items: { type: "string" }, description: "The files or folders it is about, such as `src/db/*.sql`. A session gets the fact when it first opens or changes one" },
    commands: { type: "array", items: { type: "string" }, description: "The commands it is about, by their first words, such as `git push`. A session gets the fact before it first runs one" },
    everywhere: { type: "boolean", description: "true for what holds in every project of this person, such as their language or their computer" },
    replaces: { type: "array", items: { type: "string" }, description: "The subjects of the entries this one takes the place of, its own old value included. What they are tied to stays unless you send it anew" },
    delete: { type: "boolean", description: "true deletes the subject" },
    resend: { type: "string", description: "The subject of a refused call that the tool holds: sends it again with only the fields given here changed. Any other call needs `subject` and `basis`" },
  },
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
  const { kept, movedFrom } = await keptAs(name, { path, dir, isWindows }, under(base, "memory"), io);
  // No project's folder can have this name, since each ends in its hash.
  return { folder: under(base, "memory", kept), person: under(base, "memory", PERSON), replaced: under(base, "memory-replaced", kept), roots: [...new Set([dir, main])], isWindows, path, ...(movedFrom && { movedFrom }) };
}
const PERSON = "person";

// Beside the entries: the project's `path`, and the first `commit` of its repository, by which it is known again after it was moved or renamed.
const recordOf = (folder) => under(folder, ".project.json");
const readRecord = async (folder, io) => json(await io.read(recordOf(folder))) ?? {};
const firstCommit = async (dir, io, ms) => (await io.git?.(["-C", dir, "rev-list", "--max-parents=0", "HEAD"], ms))?.stdout?.trim().split("\n").at(-1) || undefined;
const MOUNT = /^(?:[A-Za-z]:|\/(?:Volumes|mnt)\/[^/]+|\/media\/[^/]+\/[^/]+)(?=\/)/;
// Not one whose drive is only unplugged.
async function isPathGone(path, io) {
  const [mount] = MOUNT.exec(path) ?? [];
  return !(await io.exists(path)) && (!mount || io.exists(`${mount}/`));
}
// The name of the folder that holds this project's memory, which is that of an earlier path where the project was moved.
async function keptAs(name, { path, dir, isWindows }, base, io) {
  const isMine = (one) => typeof one === "string" && (isWindows ? folded(one) === folded(path) : one === path);
  const own = await readRecord(under(base, name), io);
  // Another project was here before, whether it still is where it went or not.
  const isOthers = own.path !== undefined && !isMine(own.path);
  if (!isOthers && (own.path !== undefined || (await io.exists(under(base, name))))) return { kept: name };
  const names = (await io.exists(base)) ? (await io.list(base)).map((one) => one.name).filter((one) => one !== PERSON && !one.startsWith(".")) : [];
  const records = await Promise.all(names.map(async (one) => ({ name: one, ...(await readRecord(under(base, one), io)) })));
  // The first one to be here, back again.
  if (own.commit && !(await io.exists(own.path)) && (await firstCommit(dir, io, 5000)) === own.commit) return { kept: name, movedFrom: own.path };
  const known = records.find((one) => isMine(one.path));
  if (known) return { kept: known.name };
  const gone = (await Promise.all(records.map(async (one) => (one.commit && (await isPathGone(one.path, io)) ? [one] : [])))).flat();
  const commit = gone.length ? await firstCommit(dir, io, 5000) : undefined;
  const moved = gone.filter((one) => commit && one.commit === commit);
  if (moved.length === 1) return { kept: moved[0].name, movedFrom: moved[0].path };
  if (!isOthers) return { kept: name };
  let at = 2;
  while (records.some((one) => one.name === `${name}-${at}` && one.path !== undefined)) at++;
  return { kept: `${name}-${at}` };
}
/** Notes where the project of a memory is, so that it is found again from another place. */
export async function noteProject({ folder, path, roots }, io) {
  if (!path || !(await io.exists(folder))) return;
  const last = await readRecord(folder, io);
  if (last.path === path && last.commit) return;
  const commit = await firstCommit(roots[0], io, 20_000);
  if (last.path !== path || commit) await io.replace(recordOf(folder), JSON.stringify({ path, ...(commit && { commit }) }));
}

// Each entry by its subject. A person names a file their own way, so two files (`db_port.md`, `db-port.md`) can spell one subject and are then one entry.
// Without `person` it is the project's alone.
export async function entriesOf({ folder, person }, io) {
  const entries = new Map();
  const read = async (dir) => {
    if (!dir || !(await io.exists(dir))) return [];
    const files = (await io.list(dir)).filter(({ name }) => name.endsWith(".md")).sort((a, b) => (a.name < b.name ? -1 : 1));
    return Promise.all(files.map(async (file) => ({ name: file.name.slice(0, -3), path: under(dir, file.name), text: await (io.readListed ?? io.read)(under(dir, file.name), file) })));
  };
  for (const file of (await Promise.all([folder, person].map(read))).flat()) {
    const subject = slug(file.name) || file.name;
    entries.set(subject, [...(entries.get(subject) ?? []), file]);
  }
  return entries;
}
// The regular check compares them with the repository, which says nothing about the person's own.
export const projectEntries = (place, io) => entriesOf({ ...place, person: undefined }, io);
export const said = (files) => files?.map(({ text = "" }) => text.trim()).join("\n\n");

const slashed = (path) => path.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
const unquoted = (text) => (/^'(?:[^']|'')*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : text);
export const unlinked = (text) => text.replace(/\[\[[^\]\n]*\]\]/g, "");
const YES = /^(?:true|yes|on)(?:\s+#.*)?$/i;
const NO = /^(?:false|no|off)(?:\s+#.*)?$/i;
// A person may write one by hand, so a value needs no quotes.
export function parts(text = "") {
  const [head, fields = ""] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text) ?? [""];
  const value = (name) => {
    const raw = new RegExp(`^${name}:[ \\t]*(.*?)\\r?$`, "m").exec(fields)?.[1] ?? "";
    try {
      const read = JSON.parse(raw);
      if (typeof read === "string") return read.replace(/\s*[\r\n]\s*/g, " ");
    } catch {}
    return unquoted(raw);
  };
  // As this module writes it, or as a person may: with commas, in brackets or not, or a line each.
  const list = (name) => {
    // With the lines after it, up to the next field.
    const raw = new RegExp(`^${name}:(.*(?:\\r?\\n(?![\\w-]+:).*)*)`, "m").exec(fields)?.[1] ?? "";
    const read = json(raw);
    const bare = (typeof read === "string" ? read : raw).replace(/(^|\s)#.*$/gm, "").trim();
    const some = /^-\s/.test(bare) ? bare.split(/^\s*-\s+/m) : (/^\[([^]*)\]$/.exec(bare)?.[1] ?? bare).split(/[,\n]/);
    return (Array.isArray(read) ? read.filter((one) => typeof one === "string") : some.map((one) => unquoted(one.trim().replace(/^"(.*)"$/, "$1")))).map((one) => one.trim()).filter(Boolean);
  };
  return {
    head,
    topic: slug(value("topic")),
    fact: value("fact"),
    basis: value("basis"),
    isAlways: YES.test(value("always")),
    isPerson: YES.test(value("person")) || (NO.test(value("person")) ? false : undefined),
    files: list("files").map(slashed),
    commands: list("commands"),
    prints: json(value("prints")) ?? {},
    confirmed: value("confirmed"),
    detail: text.slice(head.length).trim(),
  };
}
// One that cannot be read may be a rule, so it is told as one.
const UNREAD = { fact: "(its file cannot be read)", isAlways: true, isUnread: true };
// A person may write a file without a fact line. Its first line then stands for one, since a fact is picked by its line.
const firstLine = (detail) => (detail.split(/\r?\n/).find((line) => /[\p{L}\p{N}]/u.test(line)) ?? "").replace(/^\s*(?:#+|[-*+>])\s+/, "").trim().slice(0, FACT);
function factOf(subject, { name, path, text }) {
  const read = parts(text);
  return { subject, name, path, ...read, fact: read.fact || firstLine(read.detail), ...(text === undefined && UNREAD) };
}
export const factsOf = (entries) => [...entries].flatMap(([subject, files]) => files.map((file) => factOf(subject, file)));
export const isOnPerson = ({ path }, { person }) => within(person, path);
export const factsIn = async (place, io) => factsOf(await entriesOf(place, io));

// Claude Code gives its own memory to every subagent but Explore and Plan. A fork has the whole conversation, and the check gets the entries with its task.
export const isToldNothing = (type) => /^(?:Explore|Plan|fork|.*:memory-check)$/.test(type);

// "user" says who, not what they said, and nobody can check it later. "the user's 78 sessions", "the user manual" and a file's name are no such claim.
export const NAMES_PERSON = new RegExp(
  [
    /(?<!\bwithout\s)(?:^|\b(?:the|by|from|with|per|asked|told)\s+)(?:user|person)/.source +
      `(?:${[
        /\s*(?:$|[,:;()–—]|\.(?!\w)|\d{4})/.source,
        /[\s-]+(?:said|says|told|asked|asks|wants?|wanted|decided|decides|confirmed|confirms|approved|prefers|preferred|chose|chooses|requested|requests|stated|agreed|rejected)\b/.source,
        /['’]s\s+(?:\w+\s+)?(?:decision|request|words?|preference|choice|wish|instruction|answer|approval|confirmation)\b/.source,
      ].join("|")})`,
    /(?:사용자|유저)님?(?:\s*(?:$|[,.:;()–—-]|\d{4})|(?:가|는|께서|에게|한테|와|랑)(?=\s|$)|의?\s*(?:결정|요청|지시|확인|확정|승인|선호|말|발언|답변|의견|합의|동의)(?!(?:이|도|은)?\s*없))/.source,
  ].join("|"),
  "i",
);
// An apostrophe is no quote: a single one opens after a space, a colon or nothing.
export const QUOTES = /["“”„«»「」『』‘]|(?:^|[\s:(])'[^'\n]+'/;
// The notes of Claude Code's memory that a basis names.
const NOTE = /Claude Code's memory ((?:`[^`]*`(?:, saved [\d-]+)?(?:, )?)+)/g;
export const notesIn = (basis) => [...basis.matchAll(NOTE)].flatMap(([, names]) => [...names.matchAll(/`([^`]*)`/g)].map(([, name]) => name));
// What a person said is theirs to change. It can stand in a basis in many ways, and one kept too many costs less than a decision lost: so a basis also has to name something looked at.
const PEOPLE = /\b(?:user|person|they|he|she|I|we|my|our|owner|maintainer|team|said|told|wants?|prefers?|approved|deci(?:ded|sion)|agreed|asked|request(?:ed)?|cho(?:se|ice))\b|사용자|유저|본인|결정|요청|합의|지시|승인|선호/i;
const LOOKED_AT = /\d\.\d|\b[0-9a-f]{7,40}\b|\w\/\w|\w\.[a-z]{1,5}\b|\b(?:measure|test|check|read|review|probe|run|ran|transcript|bench|trial|code|doc|binar|version|log|commit)|측정|실측|시험|확인|실행|코드|문서|버전|커밋/i;
export function saysPerson(basis) {
  const own = basis.replace(NOTE, "");
  return QUOTES.test(own) || PEOPLE.test(own);
}
// The import could leave out that a note says it was the person's. So a fact from a note counts as theirs until `person` in its file says what the note does.
const isPersons = ({ basis, isPerson }) => saysPerson(basis) || (isPerson ?? notesIn(basis).length > 0);
// "Claude Code" is no code that was looked at.
export const isTheirs = (one) => isPersons(one) || (one.isPerson === undefined && !LOOKED_AT.test(one.basis.replaceAll("Claude Code", "")));

// A key by the shape its service gives it, or a password in an address. A name such as `sk-learn-contrib` has no digit, and `user:password@` or `app:$DB_PASS@` stands for one.
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}/;
const LOGIN = /:\/\/[^\s/:@]*:([^\s/@]+)@/g;
const STANDS_FOR_ONE = /^(?:pass(?:word|wd)?|pwd?|secret|token|x+|\*+|\.+|…|[$%<{[].*)$/i;
export const holdsSecret = (text) => PRIVATE_KEY.test(text) || [...text.matchAll(KNOWN_KEY)].some(([key]) => /\d/.test(key)) || [...text.matchAll(LOGIN)].some(([, word]) => !STANDS_FOR_ONE.test(word));

const ADDRESS = /\bhttps?:\/\/\S+/g;
const isOnPage = (basis) => basis.search(ADDRESS) >= 0;
const WHO = /\b(?:user|person)\b|사용자|유저/i;
const MEASURED = /\b(?:measured|timed|tested|tried|bench\w*|failed|seen|\d+ (?:runs?|times))\b|측정|실측|시험|재\s?봄/i;
// A rule stands in every session, so what a page or a file says is not enough for one. A page's own words in quotes are no person's.
const isRuleGrounded = (basis) => {
  const own = basis.replace(ADDRESS, "");
  return MEASURED.test(own) || (QUOTES.test(own) && (!isOnPage(basis) || WHO.test(own)));
};
/** Whether a fact rests on a page alone, which may tell its reader to do things. */
export const isFromPage = (basis) => isOnPage(basis) && !isRuleGrounded(basis);

const LINK = /\[\[([\p{L}\p{M}\p{N}._-]+)\]\]/gu;
export const linksIn = (text) => [...(text ?? "").matchAll(LINK)].map(([, name]) => slug(name));
export const linkedFrom = (subject, entries) => [...entries].filter(([name, files]) => name !== subject && linksIn(said(files)).includes(subject)).map(([name]) => name);

// A path that leads nowhere is one whose first folder is there and the rest is not. A route, a command and most branches have no such folder.
const isWholePath = (path) => isAbsolute(path) || /^~[\\/]/.test(path);
// The place in the file, the test or the commit that a path may end with.
const POINTER = /(?:#.*|::.*|:\d[\d:,-]*|@[\w./-]+)$/;
// Whether another worktree has it, or a branch does: a file of work that is not merged yet. The newest commit on it, of all branches, says whether it was taken away.
async function isElsewhere(path, { roots: [dir], isWindows }, io) {
  if (!dir || !io.git) return false;
  const spelt = path.replace(/^\.\//, "").replace(/\/+$/, "");
  const git = async (...args) => (await readGit(dir, args, io, GIT_MS))?.stdout ?? "";
  const [trees, last] = await Promise.all([git("worktree", "list", "--porcelain"), git("log", ...PLAIN, "--branches", "--remotes", "-1", "--no-renames", "--name-status", "--format=", "--", `:(top,literal)${spelt}`)]);
  if (/^[^D\s]/m.test(last)) return true;
  const others = [...trees.matchAll(/^worktree (.+?)\r?$/gm)].map(([, tree]) => wholeOf(spelt, { root: tree, isWindows }));
  return (await Promise.all(others.map((one) => io.exists(one)))).some(Boolean);
}
const GIT_MS = 5000;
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
  if (!(await Promise.all(looks.map(({ first }) => io.exists(first)))).some(Boolean)) return false;
  const inside = fileNamed(spelt.at(-1), place);
  return isWholePath(inside) || !(await isElsewhere(inside, place, io));
}
export async function deadPaths(text, place, io) {
  const named = [...text.matchAll(/`([^`\n]+)`/g)].map(([, path]) => path).filter((path) => /[\\/]/.test(path) && (isWholePath(path) || !/\s/.test(path)) && !/[*?<>{}|$]|:\/\/|^[\\/]{2}/.test(path));
  const dead = await Promise.all([...new Set(named)].map(async (path) => ((await isDead(path, place, io)) ? path : undefined)));
  return dead.filter((path) => path !== undefined);
}

// A file as an entry names it: from the project's folder where it lies in there.
export function fileNamed(raw, { roots, ...where }) {
  const path = slashed(raw.trim());
  if (!isWholePath(path)) return path;
  const [whole] = roots.map((root) => ({ root, path: wholeOf(path, { ...where, root }) })).filter((one) => within(one.root, one.path));
  return whole ? whole.path.slice(folded(whole.root).length + 1) + (path.endsWith("/") ? "/" : "") : path;
}
// The folder a pattern looks in, before its first wildcard.
const fixedPart = (path) => (/[*?]/.test(path) ? path.slice(0, path.slice(0, path.search(/[*?]/)).lastIndexOf("/") + 1) : path);
const isInRoots = async (path, { roots = [], ...where }, io) => !path || (await Promise.all(roots.map((root) => io.exists(wholeOf(path, { ...where, root }))))).some(Boolean);
// Whether a file, a folder or the folder of a pattern is in the project.
export const isThere = (path, place, io) => isInRoots(fixedPart(path), place, io);
// What a file holds, in short, to tell later whether it changed. Undefined for a folder, a pattern and a file that is not there.
export async function printOf(path, { roots, ...where }, io) {
  if (/[*?]|\/$/.test(path)) return undefined;
  for (const root of roots) {
    const text = await io.read(wholeOf(path, { ...where, root }));
    if (text !== undefined) return (await sha1(text.replace(/\r\n/g, "\n"))).slice(0, 10);
  }
  return undefined;
}
// Those of a fact's files that hold something else than when it was confirmed, or are gone.
export async function hasChanged({ prints }, place, io) {
  const changed = await Promise.all(Object.entries(prints).map(async ([path, print]) => ((await printOf(path, place, io)) === print ? [] : [path])));
  return changed.flat();
}
// An entry's text with a new print of each of its files that was `read`. The others keep theirs.
export async function withPrints(text, place, io, read) {
  const { head, files, prints: were } = parts(text);
  if (!files.length) return text;
  const now = await printsOf(files.filter((path) => read.has(path)), place, io);
  const prints = { ...Object.fromEntries(files.filter((path) => !read.has(path) && were[path]).map((path) => [path, were[path]])), ...now };
  const bare = head.replace(/^prints:.*\r?\n/m, "");
  const line = Object.keys(prints).length ? `prints: ${JSON.stringify(prints)}${text.includes("\r\n") ? "\r\n" : "\n"}` : "";
  return bare.replace(/^files:/m, (tied) => line + tied) + text.slice(head.length);
}
export async function printsOf(files, place, io) {
  const prints = await Promise.all(files.map(async (path) => [path, await printOf(path, place, io)]));
  return Object.fromEntries(prints.filter(([, print]) => print));
}

const two = (n) => String(n).padStart(2, "0");
export const dayOf = (at) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const written = (value) => (typeof value === "string" ? value.trim() : "");
const code = (names) => names.map((name) => `\`${name}\``).join(", ");

const lineOf = ({ name, fact }) => `${name}: ${fact || "(no fact line)"}`;
export const sizeOf = (facts) => facts.reduce((sum, { fact, detail, basis }) => sum + fact.length + detail.length + basis.length, 0);
// What the facts cost where they are told whole, each with its name and date. Opus 5.6 counted about 0.38 tokens for a character of such English and 1.4 for one of Hangul.
const AROUND = "- :     (; confirmed 2026-01-01)".length;
export const tokensOf = (facts) =>
  facts.reduce((sum, { name, fact, detail, basis }) => {
    const text = name + fact + detail + basis;
    const wide = text.match(/[^\x00-\x7f]/g)?.length ?? 0;
    return sum + 0.38 * (text.length - wide + AROUND) + 1.4 * wide;
  }, 0);
// A memory this small is told whole at every start, which misses nothing and takes no picking.
export const fitsStart = (facts) => sizeOf(facts) <= RULES;

// What is wrong with the call, all at once, so that one more call can mend it.
async function wrongWith({ subject, topic, fact, basis, detail, isAlways, isNewRule, isEverywhere, files, commands, names, isDelete }, entries, place, io) {
  const wrong = [];
  if (!subject) wrong.push("`subject` is missing: name what the fact is about in letters, digits and hyphens.");
  if (subject.length > SUBJECT) wrong.push(`\`subject\` has ${subject.length} characters, ${SUBJECT} at most.`);
  if (!basis) wrong.push(`\`basis\` is missing: ${isDelete ? "say why the entry goes" : "say where the fact comes from"}.`);
  else if (!isDelete && NAMES_PERSON.test(basis) && !QUOTES.test(basis)) wrong.push("`basis` names the person and not what they said: quote their words. If they said nothing of the kind, name what the fact does rest on.");
  if (!isDelete && basis.length > DETAIL) wrong.push(`\`basis\` has ${basis.length} characters, ${DETAIL} at most: say what it rests on, and leave out how it was found.`);
  if (isDelete) {
    if (subject && !entries.has(subject)) wrong.push(`There is no entry \`${subject}\`.`);
    const from = linkedFrom(subject, entries);
    if (from.length) wrong.push(`${code(from)} link${from.length > 1 ? "" : "s"} to \`${subject}\`: replace ${from.length > 1 ? "them" : "it"} without the link first.`);
    return wrong;
  }
  if (!topic) {
    const topics = topicsOf(entries);
    wrong.push(`\`topic\` is missing: name what the fact is filed under with others.${topics.length ? ` The memory has ${code(topics)}.` : ""}`);
  } else if (topic.length > SUBJECT) wrong.push(`\`topic\` has ${topic.length} characters, ${SUBJECT} at most.`);
  if (!fact) wrong.push("`fact` is missing: give the value itself in one line.");
  if (/[\r\n]/.test(fact)) wrong.push("`fact` is one line; the rest goes in `detail`.");
  if (fact.length > FACT) wrong.push(`\`fact\` has ${fact.length} characters, ${FACT} at most: give the value, and the rest in \`detail\`.`);
  if (detail.length > DETAIL) wrong.push(`\`detail\` has ${detail.length} characters, ${DETAIL} at most: cut it, or split it if it holds more than one fact.`);
  const secret = Object.entries({ fact, detail, basis, files: files.join("\n"), commands: commands.join("\n") }).filter(([, text]) => holdsSecret(text)).map(([field]) => field);
  if (secret.length) wrong.push(`${code(secret)} ${secret.length > 1 ? "hold" : "holds"} a key or a password: leave the value out and say where it is kept.`);
  if (isNewRule && basis && !isRuleGrounded(basis)) wrong.push("`always` makes this a rule of every session, so `basis` has to quote the person or say what was measured. Where it rests on neither, save it without `always`.");
  const unknown = names.filter((name) => !entries.has(name));
  if (unknown.length) wrong.push(`\`replaces\` names ${code(unknown)}, and there is no such entry. If another session deleted it, save the fact only if it still holds, without \`replaces\`.`);
  const links = [...new Set(linksIn(`${fact}\n${detail}`))].filter((name) => name !== subject && (!entries.has(name) || names.includes(name)));
  if (links.length) wrong.push(`${links.map((name) => `[[${name}]]`).join(", ")} lead${links.length > 1 ? "" : "s"} to no entry.`);
  const dead = await deadPaths([fact, detail, basis].join("\n"), place, io);
  if (dead.length) wrong.push(`${code(dead)}: nothing is there. Correct the path, or write it without backticks if it is a branch, is on another machine, is gone or is still to come.`);
  const empty = isEverywhere ? [] : (await Promise.all(files.map(async (path) => ((await isThere(path, place, io)) || (!isWholePath(path) && (await isElsewhere(fixedPart(path), place, io))) ? [] : [path])))).flat();
  if (empty.length) wrong.push(`\`files\` names ${code(empty)}, and nothing is there: correct it, or leave it out.`);
  if (isAlways) {
    const others = sizeOf(factsOf(entries).filter((one) => one.isAlways && one.subject !== subject && !names.includes(one.subject)));
    const before = sizeOf(factsOf(entries).filter((one) => one.isAlways && (one.subject === subject || names.includes(one.subject))));
    const mine = sizeOf([{ fact, detail, basis }]);
    if (others + mine > RULES && mine > before) wrong.push(`With it, the rules that every session reads whole (\`always\`) would take ${others + mine} characters, ${RULES} at most. Tie it to \`files\` or \`commands\` or to nothing, shorten it, or merge it with one of them.`);
  }
  return wrong;
}

const topicsOf = (entries) => [...new Set(factsOf(entries).map(({ topic }) => topic))].filter(Boolean).sort();
// One home for what belongs together: the others of the topic that the session has not seen as they are now come with the answer, and a topic is new only after a look at those there are.
// `seen` remembers both, so each comes once.
function besides({ subject, topic, names }, entries, seen) {
  const others = factsOf(entries).filter((one) => one.topic === topic && one.subject !== subject && !names.includes(one.subject) && seen.get(`line ${one.name}`) !== one.fact);
  if (!others.length) return "";
  for (const one of others) seen.set(`line ${one.name}`, one.fact);
  return `\nTopic \`${topic}\` also holds these. Where one is about the same thing as yours, make them one now: send yours again, whole and as it holds, with \`"replaces":["${subject}","<its name>"]\`.\n${others.map((one) => `- ${lineOf(one)}`).join("\n")}`;
}
function newTopic({ topic }, entries, seen) {
  const topics = topicsOf(entries);
  if (!topics.length || topics.includes(topic) || seen.has(`topic ${topic}`)) return undefined;
  seen.set(`topic ${topic}`, "");
  return `No entry has the topic \`${topic}\` yet. The memory has ${code(topics)}: file it under one of these. If none fits, send it again as it is.`;
}

// Shown the old value, a model writes it into the new entry ("before: Tuesday") unless told not to.
const AS_IT_HOLDS = "Yours must then say the whole fact as it holds now, with what is still true of the old text. Leave out what it was before and that it changed: the old text is kept elsewhere.";

// Told that, small models still write it, so the sentences that do are named. English and Korean only, and a sentence can be right after all, so the same text sent again passes.
const TELLS_PAST = new RegExp(
  [
    /^(?:this )?(?:entry )?replaces\b|\b(?:(?:earlier|previous|prior|former|old) (?:entry|decision|value|rule|plan|fact|choice|policy|note)s?|previously|formerly|supersed(?:es|ed)|used to be|reversed (?:that|this|it)|(?:was|were|been) (?:reversed|overturned|replaced))\b/.source,
    /(?:이전|기존|예전|종전)의?\s*(?:값|결정|항목|기록|규칙|방침|계획)|(?:이전|예전|그\s*전)(?:에는|엔|에\s*있던)|종전|뒤집(?:힘|음|혔|었|은)|(?:에서|으로|로)\s*(?:바뀜|바뀌었|변경됨|변경되었)/.source,
  ].join("|"),
  "i",
);
export const pastIn = (text) => text.split(/(?<=[.!?。])\s+|\n+/).filter((sentence) => TELLS_PAST.test(sentence));

export function textOf({ topic, fact, basis, isPerson, isAlways, files = [], commands = [], prints = {}, detail }, now) {
  const fields = {
    ...(topic && { topic }),
    fact: JSON.stringify(fact),
    basis: JSON.stringify(basis),
    ...(isPerson !== undefined && { person: isPerson }),
    ...(isAlways && { always: true }),
    ...(files.length && { files: JSON.stringify(files) }),
    ...(commands.length && { commands: JSON.stringify(commands) }),
    ...(Object.keys(prints).length && { prints: JSON.stringify(prints) }),
    confirmed: dayOf(now),
  };
  return `---\n${Object.entries(fields).map(([name, value]) => `${name}: ${value}\n`).join("")}---\n${detail && `\n${detail}\n`}`;
}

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
// `confirmed` is the day the fact is good for, where that is not today.
export async function change(input, place, seen, io, now = new Date(), confirmed = now) {
  const isDelete = input.delete === true;
  const subject = slug(input.subject);
  const names = [...new Set([input.replaces ?? []].flat().map(slug).filter(Boolean))];
  const entries = await entriesOf(place, io);
  // What the entries it takes the place of were tied to stays, unless the call says otherwise: a rule must not stop being one because a call left that out.
  const before = [...new Set([subject, ...names])].flatMap((name) => factsOf([[name, entries.get(name) ?? []]]));
  const listed = (sent, was) => [...new Set(sent === undefined ? before.flatMap(was) : [sent].flat().filter((one) => typeof one === "string" && one.trim()))];
  const asked = {
    subject,
    topic: slug(input.topic) || before.map(({ topic }) => topic).find(Boolean),
    fact: written(input.fact),
    basis: written(input.basis),
    detail: written(input.detail),
    // What was the person's stays theirs, also where the new basis does not say so.
    isPerson: before.some(isPersons) || undefined,
    isAlways: input.always ?? before.some((one) => one.isAlways),
    isNewRule: input.always === true && !before.some((one) => one.isAlways),
    isEverywhere: input.everywhere ?? before.some((one) => isOnPerson(one, place)),
    files: listed(input.files, (one) => one.files).map((path) => fileNamed(path, place)),
    commands: listed(input.commands, (one) => one.commands).map((command) => command.trim().replace(/\s+/g, " ")),
    names,
    isDelete,
  };
  const wrong = await wrongWith(asked, entries, place, io);
  const unfiled = !isDelete && asked.topic && newTopic(asked, entries, seen);
  if (unfiled) wrong.push(unfiled);
  const isTaken = !isDelete && entries.has(subject) && !names.includes(subject);
  const gone = [...new Set([...(isDelete ? [] : names), subject])].filter((name) => entries.has(name));
  const unread = gone.flatMap((name) => entries.get(name)).filter(({ text }) => text === undefined);
  if (unread.length) throw new Error(`${unread.map(({ path }) => path).join(", ")} cannot be read`);
  const unseen = gone.filter((name) => seen.get(name) !== said(entries.get(name)) || (isTaken && name === subject));
  if (isTaken) wrong.push(`\`${subject}\` is there already. To put yours in its place, add \`"replaces":${JSON.stringify([...names, subject])}\`. ${AS_IT_HOLDS} If it is another fact, give it another subject.`);
  else if (unseen.length) wrong.push(`This takes away ${code(unseen)}: below is what ${unseen.length > 1 ? "they say" : "it says"} now. ${isDelete ? "Send it again if it should still go." : AS_IT_HOLDS}`);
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
  const folder = asked.isEverywhere ? place.person : place.folder;
  const target = isDelete ? undefined : (entries.get(subject)?.find(({ path }) => within(folder, path)) ?? { path: under(folder, `${subject}.md`), name: subject });
  if (target) {
    const text = textOf({ ...asked, prints: asked.isEverywhere ? {} : await printsOf(asked.files, place, io) }, confirmed);
    await io.put(target.path, target.text, text);
    seen.set(subject, said([{ text }]));
    seen.set(`line ${target.name}`, asked.fact);
  }
  const removed = isDelete ? [subject] : gone.filter((name) => name !== subject);
  for (const { path, text } of [...entries].flatMap(([name, files]) => (gone.includes(name) ? [] : files))) {
    if (linksIn(text).some((link) => removed.includes(link))) await io.put(path, text, text.replace(LINK, (link, to) => (removed.includes(slug(to)) ? `[[${subject}]]` : link)));
  }
  for (const file of gone.flatMap((name) => entries.get(name))) if (file.path !== target?.path) await drop(file, io);
  const where = kept.length ? ` The old ${kept.length > 1 ? "values are" : "value is"} kept at ${kept.join(", ")}.` : "";
  return { result: `${isDelete ? "Deleted" : "Saved"} \`${subject}\`.${where}${isDelete ? "" : besides(asked, entries, seen)}`, subject };
}

// `change` for the `memory` tool: a refused call is held in `seen`, so that a model writes only what changes, not the whole fact again. Each check runs anew on what it becomes.
const HELD = "held ";
export async function save({ resend, ...sent }, place, seen, io, now) {
  const from = slug(resend);
  const held = seen.get(HELD + from);
  if (from && held === undefined) {
    const names = [...seen.keys()].filter((key) => key.startsWith(HELD)).map((key) => key.slice(HELD.length));
    return { deny: `[empstack] The memory was not changed. No call is held as \`${from}\`${names.length ? `, only as ${code(names)}` : ""}. Send the whole call, without \`resend\`.` };
  }
  const input = from ? { ...JSON.parse(held), ...sent } : sent;
  const out = await change(input, place, seen, io, now);
  const subject = slug(input.subject);
  for (const name of [from, subject]) seen.delete(HELD + name);
  if (out.deny === undefined || !subject) return out;
  seen.set(HELD + subject, JSON.stringify(input));
  const [first, ...rest] = out.deny.split("\n");
  return { deny: [`${first} This call is held: to send it again, send ${JSON.stringify({ resend: subject })} and only the fields that change.`, ...rest].join("\n") };
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const spelt = (path) => path.split(/[\\/]+/).map(literal).join("[\\\\/]+");
// The input of a call that names the memory's folder, with a folder of the project in its place. Claude Code knows what a command does and allows one that only reads the project,
// so its answer to that call says whether this one may read the memory without a yes. Undefined for a call that names no memory or could leave it by `..`.
export function asInProject(tool, input, { folder, person, home, isWindows }, cwd) {
  if (!isReadOnly(tool, input) || within(parent(folder), inside(cwd, "x"))) return undefined;
  const names = [folder, person].filter(Boolean).flatMap((dir) => {
    const drive = isWindows && /^([a-z]):/i.exec(dir);
    return [spelt(dir), drive && `/${drive[1]}${spelt(dir.slice(2))}`, home && within(home, dir) && `~${spelt(dir.slice(home.length))}`].filter(Boolean);
  });
  const named = new RegExp(`(?<![\\w.:/\\\\-])(?:${names.join("|")})(?![\\w.-])`, isWindows ? "gi" : "g");
  const swapped = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === "string" ? value.replace(named, () => inside(cwd, "empstack-memory")) : value]));
  const isNamed = Object.keys(input).some((key) => swapped[key] !== input[key]);
  return isNamed && !Object.values(input).some((value) => /(?:^|[\s"'\\/])\.\.(?:$|[\s"'\\/;|&)])/.test(value)) ? swapped : undefined;
}

// Whether a call by its own words changes the entries in `root` past the tool. What a script does shows only afterwards (`changedPast`).
export function writesPast({ tool_name, tool_input: i = {}, cwd }, root, where) {
  if (EDIT_TOOLS.has(tool_name)) {
    const path = i.file_path ?? i.notebook_path;
    return typeof path === "string" && within(root, wholeOf(path, { ...where, root: cwd }));
  }
  const isIn = (path) => within(root, path) || folded(path) === folded(root);
  return [...writtenBy({ tool: tool_name, command: i.command }, where, cwd)].some((paths) => paths.some(isIn));
}
// Whether a shell call that is no plain read could change them unseen: it names their folder or runs in it.
export function mayReach({ tool_name, tool_input: i = {}, cwd }, root) {
  if (!SHELLS.has(tool_name) || isReadOnly(tool_name, { command: i.command })) return false;
  const tail = literal(folded(root).split("/").slice(-3).join("/"));
  const names = new RegExp(`${tail}(?![\\w.-])`).test(folded(i.command).replace(/\/{2,}/g, "/"));
  return names || (within(root, inside(cwd, "x")) && !/^\s*cd\s/.test(i.command));
}

// The tool's own upkeep rewrites these beside a change: a link whose entry went or has another name, a tie to a renamed file, whose fact it is.
const UPKEPT = /^(?:files|prints|person):.*\r?\n/gm;
const PRINTS = /^prints:.*\r?\n/m;
function isUpkeep(was, is) {
  const [before, now] = [was, is].map((text) => text.replace(parts(text).head, (head) => head.replace(UPKEPT, "")));
  // Each link as it was, with another name in it, or its name alone.
  const same = before.split(/(\[\[[^\]\n]*\]\])/).map((part, i) => (i % 2 ? `(?:\\[\\[[^\\]\\n]*\\]\\]|${literal(part.slice(2, -2))})` : literal(part)));
  return new RegExp(`^${same.join("")}$`).test(now);
}
// Linux stamps a file with the time of the last clock tick, up to 10 ms ago, so one written just after `since` can look older. Twice that, for the rounding.
const TICK = 20;
/** What a call changed in the entries past the tool, with the old text of each kept beside the memory. `before` is from before it ran, at `since`. */
export async function changedPast(before, place, io, since, now = new Date()) {
  // Whoever removes the whole folder ends the memory.
  const there = new Set((await Promise.all([place.folder, place.person].map(async (dir) => (dir && (await io.exists(dir)) ? [dir] : [])))).flat());
  const after = new Map([...(await entriesOf(place, io)).values()].flat().map((file) => [file.path, file]));
  const was = new Map([...before.values()].flat().map((file) => [file.path, file]));
  // What the tool replaced meanwhile, here or in another session, it has kept.
  const kept = (await io.exists(place.replaced)) ? await io.list(place.replaced) : [];
  const isByTool = (subject) => kept.some(({ name, mtime }) => mtime >= since - TICK && name.startsWith(`${subject}.`));
  const changed = [];
  for (const [path, { name, text }] of was) {
    const is = after.get(path);
    if (is?.text === text || text === undefined || !there.has(parent(path)) || isByTool(slug(name))) continue;
    if (is?.text !== undefined && isUpkeep(text, is.text)) {
      // Whose fact it is and what it is tied to a command can have changed too: not worth a word, but the old text is kept.
      if (parts(text).head.replace(PRINTS, "") !== parts(is.text).head.replace(PRINTS, "")) await keep(slug(name) || name, text, "changed past the tool", place, io, now);
      continue;
    }
    changed.push({ name, isGone: !is, kept: await keep(slug(name) || name, text, "changed past the tool", place, io, now) });
  }
  for (const [path, { name, text }] of after) if (!was.has(path) && (!parts(text).fact || !parts(text).basis)) changed.push({ name, isNew: true });
  return changed;
}
export const pastNote = (changed) =>
  changed.length
    ? `[empstack] While this command ran, files of the memory changed past \`${MEMORY_TOOL}\`, which alone changes them. Unless the person asked for that, put them right with the tool:\n${changed
        .map(({ name, isGone, isNew, kept }) => `- \`${name}\`: ${isNew ? "new, without a `fact` or a `basis`" : `${isGone ? "gone" : "changed"}; it held what is in ${kept}`}`)
        .join("\n")}`
    : "";
