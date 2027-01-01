// empstack's memory: a file for each topic under <claude config>/empstack/memory/<project>/, or person/ for what holds in every project.
// A session reads the topics' `when:` lines at its start, opens the files its work touches, and keeps them itself with Edit and Write. No other model takes part.
import { filesOf, writtenBy } from "./call-files.mjs";
import { checkout } from "./entry.mjs";
import { sha1 } from "./identity.mjs";
import { json } from "./lines.mjs";
import { folded, inside, parent, under, within } from "./paths.mjs";
import { EDIT_TOOLS } from "./same-file.mjs";
import { quoted, wholeOf } from "./secret-masking.mjs";
import { isReadOnly } from "./serial-reads.mjs";
import { KNOWN_KEY } from "./te/redact.mjs";

const FOLDER = 40;
// What every session reads whole. The other files are read when their `when:` line fits.
const RULES = "rules";
// In characters. In the trial of 2027-01-02 a topic held 1,100 on average and the longest 5,000; one file of 16,000 read at the start was overlooked.
export const TOPIC_MOST = 6000;
const WHEN_MOST = 200;

// One spelling per name. What is left has no separator, so it names no other folder.
const slug = (raw) =>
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
  return { folder: under(base, "memory", kept), person: under(base, "memory", PERSON), replaced: under(base, "memory-replaced", kept), dir, isWindows, path, ...(movedFrom && { movedFrom }) };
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
export async function noteProject({ folder, path, dir }, io) {
  if (!(await io.exists(folder))) return;
  const last = await readRecord(folder, io);
  if (last.path === path && last.commit) return;
  const commit = await firstCommit(dir, io, 20_000);
  if (last.path !== path || commit) await io.replace(recordOf(folder), JSON.stringify({ path, ...(commit && { commit }) }));
}

/** The files of the memory, the project's first. Rejects when one that is there cannot be read: taken for none, it would be written anew. */
export async function docsIn({ folder, person }, io) {
  const read = async (dir, isPerson) => {
    if (!dir || !(await io.exists(dir))) return [];
    const files = (await io.list(dir)).filter(({ name }) => name.endsWith(".md")).sort((a, b) => (a.name < b.name ? -1 : 1));
    const docs = await Promise.all(
      files.map(async ({ name }) => {
        const path = under(dir, name);
        const text = await io.read(path);
        // Another session may have taken it away since the listing.
        if (text === undefined && (await io.exists(path))) throw new Error(`${path} cannot be read`);
        return text === undefined ? [] : [docOf(path, text, isPerson)];
      }),
    );
    return docs.flat();
  };
  return (await Promise.all([read(folder, false), read(person, true)])).flat();
}
// The first line alone: further down it is a line like any other.
const WHEN = /^\uFEFF?\s*when:[ \t]*(.*?)[ \t]*(?:\r?\n|$)/i;
function docOf(path, text, isPerson = false) {
  const name = /[^\\/]*$/.exec(path)[0].replace(/\.md$/, "");
  return { name, path, text, isPerson, isRules: name === RULES, when: (name !== RULES && WHEN.exec(text)?.[1]) || "" };
}
export const bodyOf = ({ text, isRules }) => (isRules ? text : text.replace(WHEN, "")).trim();
// Opus 5.6 counted about 0.38 tokens for a character of such English and 1.4 for one of Hangul.
export const tokensOf = (text) => {
  const wide = text.match(/[^\x00-\x7f]/g)?.length ?? 0;
  return 0.38 * (text.length - wide) + 1.4 * wide;
};

const line = ({ name, when, text }) => `- ${name}: ${(when || head(text, "when") || (isOldFact(text) ? factOf(text) : bodyOf({ text }).split("\n")[0])).slice(0, WHEN_MOST)}`;
function told(docs, { folder, person }) {
  const topics = (isPerson) => docs.filter((doc) => doc.isPerson === isPerson && !doc.isRules).map(line);
  const [own, shared] = [topics(false), topics(true)];
  const rules = docs.filter(({ isRules }) => isRules).map(bodyOf).filter(Boolean);
  return [
    (own.length > 0 || shared.length > 0) && "Before you propose, change or answer something that a topic below touches, read its file. Where the person had decided against what is asked now, tell them so with the reason and let them decide before you do it.",
    own.length && `Files in \`${folder}\`, each named <topic>.md:\n${own.join("\n")}`,
    shared.length && `Files in \`${person}\`:\n${shared.join("\n")}`,
    rules.length && `These rules of it hold in all work:\n${rules.join("\n")}`,
  ].filter(Boolean).join("\n");
}
const HOLDS = "what the person decided, what was tried and turned down, traps and outside facts that the repository does not show";

/** For the main conversation, which alone changes it. */
export function indexNote(docs, place) {
  const { folder, person } = place;
  return ` empstack keeps this project's memory in \`${folder}\`, and what holds in all of this person's projects in \`${person}\`: ${HOLDS}. You keep it, with Edit and Write. Save in the same turn what the person asks you to remember or how they say to work. Unasked, save only what a later session has to do differently, never what you merely found out, what the repository says or what is finished. One conclusion a line with its reason, merged into the topic it belongs to. Correct or delete a line as soon as it no longer holds. A new file begins with \`when: <the work it is for>\`; \`${RULES}.md\` is for the few rules that hold in all work. Save nothing in Claude Code's auto memory.\n${told(docs, place) || "It is empty so far."}`;
}
export const agentNote = (docs, place) => {
  const text = told(docs, place);
  return text ? `The memory of this project holds ${HOLDS}. You cannot change it: say in your report what belongs there and which of its lines is wrong.\n${text}` : undefined;
};
// Explore and Plan get no memory from Claude Code either, and a fork has its parent's.
export const isToldNothing = (type) => /^(?:Explore|Plan|fork)$/.test(type);

// A key by the shape its service gives it, or a password in an address. A name such as `sk-learn-contrib` has no digit, and `user:password@` or `app:$DB_PASS@` stands for one.
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}/;
const LOGIN = /:\/\/[^\s/:@]*:([^\s/@]+)@/g;
const STANDS_FOR_ONE = /^(?:pass(?:word|wd)?|pwd?|secret|token|x+|\*+|\.+|…|[$%<{[].*)$/i;
const holdsSecret = (text) => PRIVATE_KEY.test(text) || [...text.matchAll(KNOWN_KEY)].some(([key]) => /\d/.test(key)) || [...text.matchAll(LOGIN)].some(([, word]) => !STANDS_FOR_ONE.test(word));

/** The memory's files that a call changes by its own words. */
export function changedBy({ tool_name, tool_input: i = {}, cwd }, root, where) {
  const isIn = (path) => within(root, path) || folded(path) === folded(root);
  if (EDIT_TOOLS.has(tool_name)) {
    const path = i.file_path ?? i.notebook_path;
    const whole = typeof path === "string" ? wholeOf(path, { ...where, root: cwd }) : undefined;
    return whole !== undefined && isIn(whole) ? [whole] : [];
  }
  return [...writtenBy({ tool: tool_name, command: i.command }, where, cwd)].flat().filter(isIn);
}
/** The memory's files that a call names, to read or to change. */
export const namedBy = ({ tool_name, tool_input, cwd }, root, where) => [...filesOf({ tool: tool_name, ...tool_input }, where, cwd)].filter((path) => within(root, path));
/** Why a change may not be made. */
export function refusal({ content, new_string, command, edits }) {
  const text = [content, new_string, command, ...(Array.isArray(edits) ? edits.map((one) => one?.new_string) : [])].filter((one) => typeof one === "string").join("\n");
  return holdsSecret(text) ? "[empstack] This holds a key or a password. Say where it is kept instead." : undefined;
}
/** What is wrong with a file as it stands after a change. */
export function faultsOf(path, text) {
  const doc = docOf(path, text);
  const size = text.length;
  const faults = [
    size > TOPIC_MOST && `it has ${size} characters, ${TOPIC_MOST} at most: merge lines that come to the same conclusion, and delete what no later session would do differently for`,
    !doc.isRules && !doc.when && "its first line has to be `when: <the work it is for>`, by which a session knows to open it",
    holdsSecret(text) && "it holds a key or a password: take it out and say where it is kept instead",
    doc.when.length > WHEN_MOST && `its \`when:\` line is cut after ${WHEN_MOST} characters`,
  ].filter(Boolean);
  return faults.length ? `[empstack] \`${doc.name}.md\` of the memory: ${faults.join("; ")}. Mend it now.` : "";
}

// Until 2027-01 a fact had a file of its own, with `fact:`, `topic:` and `always:` at its head.
const head = (text, key) => {
  const raw = new RegExp(`^${key}:[ \\t]*(.*?)[ \\t]*\\r?$`, "m").exec(/^\uFEFF?---\r?\n([^]*?)\r?\n---/.exec(text)?.[1] ?? "")?.[1] ?? "";
  return raw.startsWith('"') ? (json(raw) ?? raw) : /^'.*'$/.test(raw) ? raw.slice(1, -1).replaceAll("''", "'") : raw;
};
const HEAD = /^\uFEFF?---\r?\n[^]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const YES = /^(?:true|yes|on)(?:\s+#.*)?$/i;
/** Whether a file is such a fact. A person who wrote one by hand could leave any of its lines out; one with `when:` is a topic. */
export const isOldFact = (text) => HEAD.test(text) && !head(text, "when") && ["fact", "topic", "basis", "always"].some((key) => head(text, key) !== "");
const detailOf = (text) => text.replace(HEAD, "").trim();
const factOf = (text) => head(text, "fact") || detailOf(text).split(/\r?\n/)[0].replace(/^(?:#+|[-*+>])\s+/, "");
// The files and commands a fact was tied to, as they stood in its head: `["a", "b"]`.
const tiesOf = (text) => ["files", "commands"].flatMap((key) => json(head(text, key)) ?? []);
/** The topic files that old facts come to, by name. Nothing is left out but where a fact came from. `taken`: names that no topic but the rules may have, since an old fact's file has them. */
export function topicsFrom(facts, taken = []) {
  const held = new Set(taken.map((name) => name.toLowerCase()));
  const topics = new Map();
  for (const { name: subject, text } of facts) {
    const isRule = YES.test(head(text, "always"));
    const topic = slug(head(text, "topic"));
    const wanted = isRule ? RULES : !topic || topic === RULES ? "notes" : topic;
    let name = wanted;
    while (!isRule && held.has(name)) name += "-notes";
    const [fact, detail] = [factOf(text), detailOf(text)];
    const rest = head(text, "fact") ? detail : detail.split(/\r?\n/).slice(1).join("\n").trim();
    const ties = tiesOf(text);
    const more = [ties.length > 0 && `For: ${ties.join(", ")}`, rest !== fact && rest].filter(Boolean).join("\n");
    const block = [`- ${subject ? `${subject}: ` : ""}${fact}`, ...(more ? more.split(/\r?\n/).map((one) => one && `  ${one}`) : [])].join("\n");
    topics.set(name, [...(topics.get(name) ?? []), block]);
  }
  return topics;
}
const blocksIn = (text) => new Set(text.replaceAll("\r\n", "\n").split(/\n(?=- )/).map((block) => block.trim()));
/** A topic file with these lines added to what it held, each once. */
export function withBlocks(name, before, blocks) {
  const there = blocksIn(before ?? "");
  const added = [...new Set(blocks)].filter((block) => !there.has(block.trim()));
  const start = before?.trimEnd() ?? (name === RULES ? "" : `when: work on ${name.replace(/(?<=.)(?:-notes)+$/, "").replaceAll("-", " ")}\n`);
  return added.length ? `${[start, ...added].filter(Boolean).join("\n")}\n` : (before ?? `${start}\n`);
}

const spelt = (path) => path.split(/[\\/]+/).map(quoted).join("[\\\\/]+");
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
