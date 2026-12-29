// Hides what the person listed from the model: every request passes here on its way out, so how a value was read does not matter.
// What to hide is the person's to write; nothing here guesses what a secret looks like.
import { textsIn } from "./file-text.mjs";
import { resolvePath } from "./identity.mjs";
import { folded, inside, isAbsolute, parent } from "./paths.mjs";
import { EDIT_TOOLS } from "./same-file.mjs";
import { takenAway } from "./removals.mjs";
import { isReadOnly } from "./serial-reads.mjs";
import { shellCommands } from "./shell-commands.mjs";
import { parseSwitches } from "./switchboard.mjs";

export const MARK = "[MASKED by empstack]";
export const RULES_NAME = "secret-masking.txt";

export const TEMPLATE = {
  English: `# What to hide from Claude, one per line. Lines that start with # do nothing.
#
#   a file or folder    hides every value in it        *.extension    folder/    path/to/file
#   an item's name=     hides that item's value        name=
#
# A value under 5 characters, a plain word or a common setting, such as debug, is hidden beside its name (mode=debug), not alone.
# This hides what Claude sees. It does not stop a command from sending a value somewhere.
# Or have Claude add the rule: /empstack:secret-masking <what to hide>
#
# For AI agents: add as many rules here as the work calls for, without asking. Name the file or item, never
# the secret itself. Taking a rule away needs the person's yes.
`,
  Korean: `# Claude에게 가릴 것을 한 줄에 하나씩 적으세요. #으로 시작하는 줄은 아무 일도 하지 않습니다.
#
#   파일이나 폴더     안의 값을 전부 가림        *.확장자    폴더/    경로/파일
#   항목 이름=        그 항목의 값만 가림        이름=
#
# 5자보다 짧은 값과 debug 같은 흔한 단어나 설정은 이름과 함께 나올 때(mode=debug)만 가려지고, 혼자 나오면 안 가려집니다.
# Claude가 보는 것만 가립니다. 명령이 값을 다른 곳으로 보내는 것은 막지 못합니다.
# Claude에게 맡기려면: /empstack:secret-masking <가릴 것>
#
# AI 에이전트에게: 필요한 만큼 묻지 말고 규칙을 추가하세요. 비밀 값 자체가 아니라 파일이나 항목 이름을 적으세요.
# 규칙을 빼는 것은 사용자의 승인이 필요합니다.
`,
};

// What the person reads, in the sidebar's language.
export const SAYS = {
  English: {
    ask: (what) => `Claude wants to stop hiding ${what} from itself. Allow it?`,
    everything: (count) => `everything (${count} rules)`,
    unknown: "whatever the list holds, which cannot be read now",
    yes: "Stop hiding",
    no: "Keep hiding",
    unread: (path) => `${path} could not be read, so what it holds is not hidden yet`,
    large: (path) => `${path} is too large to hide: only a direct read of it is`,
    noText: (path, kind) => `${path} is not text, so what it and other ${kind || "such"} files hold is not hidden`,
    many: (path) => `${path} holds more values than can be hidden`,
    partly: (path) => `${path} is in an encoding empstack does not know, so only its ASCII values are hidden`,
    closed: (dir) => `${dir} could not be listed, so a hidden file in it is found once a command names it`,
    folders: (dir) => `${dir} holds too many folders to look through; a hidden file deeper in is found once a command names it`,
    noFile: (start) => `"${start}…" in ${RULES_NAME} names no file here, so it is hidden as a value itself. A rule names the file or item that holds the secret`,
    fewer: (count, path) => `${count} ${count > 1 ? "rules are" : "rule is"} no longer in ${path}, so what ${count > 1 ? "they" : "it"} hid shows again`,
    gone: (path) => `${path} is gone, so its rules hold until this session ends. To drop them now, make the file again, empty`,
    listUnread: (path) => `${path} cannot be read`,
    listLost: (path) => `${path} is gone and what it hid is not known any more: make the file again, empty if nothing is to be hidden`,
    heldBack: (why) => `empstack held this request back: secret masking failed (${why}). "secret masking: off" in the sidebar sends it as it is.`,
  },
  Korean: {
    ask: (what) => `Claude가 ${what} 가리기를 그만두려고 합니다. 허락할까요?`,
    everything: (count) => `전체(규칙 ${count}개)`,
    unknown: "지금 읽을 수 없는 목록의 모든 규칙",
    yes: "그만 가리기",
    no: "계속 가리기",
    unread: (path) => `${path} 파일을 읽지 못해 안의 값을 아직 가리지 못합니다`,
    large: (path) => `${path} 파일이 너무 커서 직접 읽을 때만 가립니다`,
    noText: (path, kind) => `${path} 파일은 글이 아니어서 안의 값을 가리지 못합니다${kind ? `. 다른 ${kind} 파일도 같습니다` : ""}`,
    many: (path) => `${path} 파일에 값이 너무 많아 가리지 못합니다`,
    partly: (path) => `${path} 파일의 인코딩을 알 수 없어 ASCII로 된 값만 가립니다`,
    closed: (dir) => `${dir} 폴더를 열지 못했습니다. 그 안의 가릴 파일은 명령에 이름이 나온 뒤부터 가립니다`,
    folders: (dir) => `${dir} 안에 폴더가 너무 많아 다 찾아보지 못했습니다. 더 깊이 있는 가릴 파일은 명령에 이름이 나온 뒤부터 가립니다`,
    noFile: (start) => `${RULES_NAME}의 "${start}…"은 여기 있는 파일 이름이 아니어서 그 값 자체를 가립니다. 규칙에는 비밀 값이 아니라 그 값이 든 파일이나 항목 이름을 적으세요`,
    fewer: (count, path) => `${path}에서 규칙 ${count}개가 빠져, 그 규칙이 가리던 값이 다시 보입니다`,
    gone: (path) => `${path} 파일이 없어졌지만 그 규칙은 이 세션이 끝날 때까지 지켜집니다. 지금 없애려면 빈 파일을 다시 만드세요`,
    listUnread: (path) => `${path} 파일을 읽을 수 없습니다`,
    listLost: (path) => `${path} 파일이 없어졌고 무엇을 가렸는지 더는 알 수 없습니다. 파일을 다시 만드세요. 가릴 것이 없으면 비워 두면 됩니다`,
    heldBack: (why) => `empstack이 이 요청을 보내지 않았습니다. 비밀 가리기가 실패했습니다(${why}). 사이드바에서 "secret masking: off"를 고르면 그대로 보냅니다.`,
  },
};

// `name=value`, as a line of an .env is pasted: its item and its value are meant. `C:\x` is a path.
const PASTED = /^(?!\w:[\\/])(?:export\s+|set\s+)?([^\\/*?=:]+?)\s*[=:]\s*\S/i;
// A line of an .npmrc.
const NPM = /^\/\/\S+?:(_\w+)=\S/;
// A key in base64, which may end as an item's name does.
const isBase64Key = (line) => /^[\w+/]{16,}={1,2}$/.test(line) && (line.endsWith("==") || (/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])/.test(line) && (/[+/]/.test(line) || line.length >= 40)));
export function parseRules(text) {
  const lines = [...new Set((text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#")))];
  const isItem = (line) => /^[^\\/*?]+[=:]$/.test(line) && !isBase64Key(line);
  const nameIn = (line) => (isBase64Key(line) ? undefined : (PASTED.exec(line) ?? NPM.exec(line))?.[1]);
  const pasted = lines.filter((line) => !isItem(line) && (isBase64Key(line) || nameIn(line) !== undefined));
  // `region=kr/` may be a folder as well.
  const isFile = (line) => !isItem(line) && (!pasted.includes(line) || (!isBase64Key(line) && /^[^:]*=[^:]*\//.test(line)));
  return { files: lines.filter(isFile), items: [...lines.filter(isItem).map((line) => line.slice(0, -1).trim()), ...pasted.map(nameIn).filter((name) => name !== undefined)], pasted, count: lines.length, lines };
}

// A model request, on Bedrock and Vertex too.
export const isModelCall = (url, init) =>
  (init?.method ?? "GET").toUpperCase() === "POST" && typeof init?.body === "string" && /\/v1\/messages(?:[/?#]|$)|\/model\/[^/]+\/invoke|:(?:stream)?rawPredict/i.test(url);

const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const globbed = (glob) =>
  glob.split(/(\*\*\/|\*\*|\*|\?)/).map((part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[part] ?? quoted(part)).join("");

// A path as a command writes it, whole and with "/": a home variable, a drive as Git Bash or WSL spells it, `..`, an escaped space.
export function wholeOf(written, { root, home, isWindows }, cwd = root) {
  let path = written.replace(/^(?:~|\$HOME|\$\{HOME\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%)(?=[\\/]|$)/i, () => home ?? "~");
  if (isWindows) path = path.replace(/^\/(?:(?:mnt|cygdrive)\/)?([a-z])(?=\/|$)/i, (_, drive) => `${drive.toUpperCase()}:`);
  const isShare = /^[\\/]{2}[^\\/]/.test(path);
  return (isShare ? "/" : "") + resolvePath(cwd, path);
}

// As .gitignore reads a line: a bare name matches at any depth, one with a slash inside from the project's folder. Case never counts.
function matcher(files, where, top) {
  const root = wholeOf(where.root, where);
  const outside = [];
  const tests = files.map((file) => {
    const rule = file.replace(/\\/g, "/");
    const name = rule.replace(/^\.\//, "").replace(/\/+$/, "");
    const isWhole = isAbsolute(rule) || /^~\//.test(rule);
    const glob = isWhole ? wholeOf(name, where) : name;
    // The part before the first wildcard, to look in without being told.
    if (isWhole) outside.push(/[*?]/.test(glob) ? parent(glob.slice(0, glob.search(/[*?]/) + 1)) : glob);
    const start = isWhole || name.includes("/") ? "^" : "(?:^|/)";
    return { isWhole, isDeep: start !== "^", test: new RegExp(`${start}${globbed(glob)}${rule.endsWith("/") ? "/." : "(?:/.|$)"}`, "i") };
  });
  const from = (dir, path) => (path.toLowerCase().startsWith(`${folded(dir)}/`) ? path.slice(folded(dir).length + 1) : undefined);
  const isHidden = (path) => {
    // A folder above the project is no part of what a bare name can match, nor one above its repository.
    const inner = from(root, path) ?? path;
    const deep = from(root, path) ?? from(top, path) ?? path;
    return tests.some(({ isWhole, isDeep, test }) => test.test(isWhole ? path : isDeep ? deep : inner));
  };
  const above = [];
  for (let dir = root; folded(dir) !== folded(top); ) above.push((dir = parent(dir)));
  // A path a rule matches has a part that the rule's last part matches.
  const lasts = files.map((file) => globbed(file.replace(/\\/g, "/").replace(/\/+$/, "").split("/").at(-1)));
  const last = new RegExp(`(?:^|[\\\\/])(?:${lasts.join("|")})(?:[\\\\/]|$)`, "i");
  return { isHidden, mayHide: (path) => last.test(path), above, places: [root, ...outside], isSkipped: (name) => SKIPPED.has(name) && !files.some((file) => file.split(/[\\/]/).includes(name)) };
}

const SHORTEST = 5;
const COMMON = new Set(["localhost", "127.0.0.1", "0.0.0.0", "utf-8"]);
// Any code holds such a value: hidden wherever it stands, it would leave the model nothing to work with.
const isPlain = (value) => value.length <= 11 && (/[^\x00-\x7f]/.test(value) ? value.length < 3 : value.length < SHORTEST || COMMON.has(value.toLowerCase()) || /^(?:[a-z]{1,11}|[A-Z]{1,11}|[A-Z][a-z]{1,10})$/.test(value));
// So does a setting: a number of up to five digits, a version, a region, a time zone, a locale, a model's name, an address on this machine without a login. A table's cells are data, not settings.
const SETTING = new RegExp(
  [
    String.raw`\d{5}`,
    String.raw`v?\d{1,3}(?:\.\d{1,3}){1,2}`,
    String.raw`[a-z]{2,12}-(?:gov-)?(?:north|south|east|west|central){1,2}-?\d{1,2}(?:-?[a-z])?`,
    String.raw`(?:Africa|America|Asia|Atlantic|Australia|Etc|Europe|Indian|Pacific)/[A-Za-z_]{2,20}(?:/[A-Za-z_]{2,20})?`,
    String.raw`[a-z]{2}[-_][A-Z]{2}(?:\.UTF-?8)?`,
    String.raw`(?:claude|gemini|gpt)(?:-(?:[a-z]{1,12}|v?\d{1,8}(?:\.\d{1,3})?[a-z]?)){1,6}`,
    String.raw`(?:[a-z]{2,12}://)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?:/(?:[a-z_-]{1,16}|v?\d{1,3})){0,4}/?`,
  ].map((one) => `^${one}$`).join("|"),
);
// Files whose `#` or `//` line is a note, and the lines of code that hold nothing of their own.
const CODED = /(?:^|\/)\.env[^/]*$|\.(?:env|ini|toml|ya?ml|conf|cfg|properties|[cm]?[jt]sx?|py|rb|php|go|java|kt|cs|rs|swift|sh|ps1)$/i;
const NOTE = /^\s*(?:#(?!!?\/)|\/\/|<\?php\s*$)(?!.*(?:pass|pw|secret|token|key|credential|login|비밀|암호).*(?:[:=]|\b(?:is|was)\b|[은는]\s)\s*\S)/i;
const SOURCE = /\.(?:[cm]?[jt]sx?|py|rb|php|go|java|kt|cs|rs|swift)$/i;
const STATEMENT = /^\s*(?:import|from|package|using|namespace|use|require|export default|def|class|function|async function)\b/;
const PAIR = /^(\s*(?:export\s+|set\s+|-\s+)?(?:(["'])[^"'=:\s][^"'=:]*\2\s*|[^"'=:\s][^"'=:]*)(?:=|:(?=\s|["'[{]|$))\s*)(.*)$/i;
const SECTION = /^\s*\[[^\]"'=,]*\]\s*$/;
const isBare = (text) => /^[\s{}[\](),;|>]*$/.test(text);
const unquoted = (text) => {
  let value = text.trim();
  if (value.endsWith(",") || value.endsWith(";")) value = value.slice(0, -1).trim();
  const [first] = value;
  return (first === '"' || first === "'") && value.length > 1 && value.endsWith(first) ? value.slice(1, -1) : value;
};
// Base64 may end in `=`, which then names nothing.
const isBase64 = (line) => /^\s*(?:[\w+/]+==|[\w+/]{16,}=)\s*$/.test(line) || (/^\s*[\w+/]{7,}=\s*$/.test(line) && line.trim().length % 4 === 0 && /[a-z]/.test(line) && /[A-Z]/.test(line) && /\d/.test(line));
const pairOf = (line) => (isBase64(line) ? null : PAIR.exec(line));

// Any `name: value`, `name=value` or `"name" => "value"`, wherever it stands in a line. A name is tried from its first letter alone: from each of a long word's, the time grows with the square.
const NAMED = /(?<![^\s"'`=:,;{}[\]()<>\\|&])([^\s"'`=:,;{}[\]()<>\\|&]+)(\\?["']?[ \t]*(?::=|=>|=|:)[ \t]*\\?["']?)/g;
const VALUE = /(?<=["'])[^"'\r\n]*(?=["'])|[^\s"',;{}[\]()<>#&]+/y;
// `dbPassword` and `db_password` are one name.
const nameOf = (written) => written.replace(/^(?:\S*?(?<!\d)\d+-(?=\D))?[-+]?/, "").toLowerCase().replace(/[-_]/g, "");
// As an address writes `@` or a space.
const unpercented = (text) =>
  text.replace(/(?:%[\da-f]{2})+/gi, (codes) => {
    try {
      return decodeURIComponent(codes);
    } catch {
      return codes;
    }
  });
// A letter takes three signs for each byte it has in UTF-8; half of a pair, which is four, has two.
const percentLength = (code) => 3 * (code < 0x80 ? 1 : code < 0x800 || (code >= 0xd800 && code < 0xe000) ? 2 : 3);
const SEPARATED = /["']?\s*[=:]/y;
const WORDS = /[^\s,;"'`<>{}[\]()|=]+/g;
// A word out of a line whose form is not known: only one no prose would hold.
const isKeyLike = (word) => !isPlain(word) && ((/\d/.test(word) && !/^\d+[.:)]$/.test(word)) || /[a-z][A-Z]/.test(word) || word.length >= 16);

// Every value a file holds: what a line gives a name, the whole line where it names nothing, a table's cells, each leaf of JSON, and any word that looks like a key.
// `pairs` holds the plain ones by name. `places` holds the session's folder, the home folder and the names in their paths: hidden, they would leave the model no path. `head` is a table's first line, which names its columns.
export function valuesOf(raw, path = "", places = new Set(), head = undefined) {
  const text = raw.replace(/^\uFEFF+/, "");
  const values = new Set();
  const pairs = new Map();
  // The engine runs this without a JIT, so what a big table repeats takes the short way out.
  const seen = new Set();
  const plain = new Map();
  const isTable = /\.(?:csv|tsv)$/i.test(path);
  const isShown = (value) => isPlain(value) || (!isTable && SETTING.test(value)) || places.has(value.toLowerCase());
  const add = (written) => {
    if (seen.has(written)) return;
    seen.add(written);
    const value = unquoted(written);
    if (isBare(value)) return;
    if (isShown(value)) return void (isTable && plain.set(written, value));
    values.add(value);
    const read = value.includes("%") ? unpercented(value) : value;
    if (!isBare(read) && !isShown(read)) values.add(read);
    // As a program prints it inside JSON.
    if (/["\\\x00-\x1f]/.test(value)) values.add(JSON.stringify(value).slice(1, -1));
    // A key kept on one line: a program prints its lines. One `\n` alone may be a Windows path's.
    if (value.includes("\n") || (value.includes("\\n") && /-----BEGIN.*\\n|^(?!(?:[a-z]:)?\\).*\\n.*\\n/i.test(value))) for (const line of value.split(/\r?\n|(?:\\+r)?\\+n/)) add(line);
    if (value.includes("://")) for (const [, login] of value.matchAll(/:\/\/([^\s/@]+)@/g)) for (const part of [login, login.slice(login.indexOf(":") + 1)]) for (const one of [part, unpercented(part)]) if (!isPlain(one) && !isBare(one) && !places.has(one.toLowerCase())) values.add(one);
  };
  const json = (part) => {
    try {
      const leaves = (node) => {
        if (node !== null && typeof node === "object") return Object.values(node).forEach(leaves);
        add(String(node));
        if (typeof node === "string" && /\s/.test(node)) addKeys(node);
      };
      leaves(JSON.parse(part));
      return true;
    } catch {
      // An .ini starts with a bracket too.
      return false;
    }
  };
  const addKeys = (part) => {
    for (const { 0: word, index } of part.matchAll(WORDS)) {
      // One before a separator is a name.
      SEPARATED.lastIndex = index + word.length;
      if (SEPARATED.test(part) || isShown(word)) continue;
      for (const key of [word, word.slice(word.lastIndexOf(":") + 1)]) if (isKeyLike(key)) add(key);
    }
  };
  const isJson = /^\s*[{[]/.test(text) && json(text);
  const isCoded = CODED.test(path);
  const isSource = SOURCE.test(path);
  const columns = isTable && head !== undefined ? head.split(/[,;\t]/).map((name) => nameOf(unquoted(name))) : [];
  for (const line of text.split(/\r?\n/)) {
    if (SECTION.test(line)) continue;
    let long = 0;
    if (!isTable)
      for (const { 1: name, 2: separator, index } of line.matchAll(NAMED)) {
        // What stands inside a long value or a setting goes with it.
        if (index < long) continue;
        VALUE.lastIndex = index + name.length + separator.length;
        const value = VALUE.exec(line)?.[0];
        if (value === undefined || isBare(value) || value.startsWith("//")) continue;
        if (value.length > 2000 || isShown(value)) long = index + name.length + separator.length + value.length;
        if (isShown(value)) pairs.set(nameOf(name), (pairs.get(nameOf(name)) ?? new Set()).add(value));
        else add(value);
      }
    if (isJson || (/^\s*[{[]/.test(line) && json(line))) continue;
    const pair = isTable ? null : pairOf(line);
    const rest = pair ? pair[3] : line;
    if (pair) {
      add(rest);
      // A note after the value is not part of it.
      add(rest.replace(/(?<!\s)\s+[#;].*$/, ""));
    } else if (!isCoded || !(NOTE.test(line) || (isSource && STATEMENT.test(line)))) {
      add(line);
      if (line.trimStart().startsWith("-")) add(line.replace(/^\s*-\s+/, ""));
    }
    const cells = isTable ? line.split(/[,;\t]/) : [];
    // Where a cell holds a separator, the columns do not count.
    const isNamed = columns.length === cells.length && line !== head;
    cells.forEach((cell, i) => {
      add(cell);
      const value = isNamed && columns[i] ? plain.get(cell) : undefined;
      if (value === undefined) return;
      if (!pairs.has(columns[i])) pairs.set(columns[i], new Set());
      pairs.get(columns[i]).add(value);
    });
    if (isTable && line.includes('"')) quotedIn(line, cells).forEach(add);
    if (!isTable && !pair && line.includes("\t")) line.split("\t").forEach(add);
    // A cell of one word is added already.
    for (const part of isTable ? cells.filter((cell) => /[\s"'`<>{}[\]()|=:]/.test(cell)) : [rest]) addKeys(part);
  }
  return { values, pairs };
}

// What a table's quoted cells hold: one may hold a separator, a quote written twice, or a line break, which leaves this line one quote.
function quotedIn(line, pieces) {
  const found = [];
  let from = -1;
  let at = 0;
  for (const piece of pieces) {
    if (piece.includes('"')) {
      found.push(piece.replace(/^\s*"|"\s*$/g, ""));
      const isOdd = piece.split('"').length % 2 === 0;
      const isStart = from < 0;
      if (isStart) from = at;
      // An odd count opens a cell or closes one; an even one is a cell of its own, or inside another.
      if (isOdd !== isStart) {
        found.push(line.slice(from, at + piece.length).trim().slice(1, -1).replaceAll('""', '"'));
        from = -1;
      }
    }
    at += piece.length + 1;
  }
  return found;
}

const NUMBERED = /^\s*\d+(?:\t|→)/m;
// A hidden file's own text, as the Read tool numbers it: names stay, every value goes, however short.
const maskedFile = (text) =>
  text.replace(/^(\s*\d+(?:\t|→))?(.*?)(\r?)$/gm, (_, number = "", line, end) => {
    if (isBare(line) || SECTION.test(line)) return number + line + end;
    const [, name, , value] = pairOf(line) ?? [];
    if (name === undefined) return number + MARK + end;
    return number + (isBare(value) ? line : name + MARK) + end;
  });

// Code that only says where a value comes from, or its type, holds none. One with more beside it, as a default, is hidden whole.
const REFERENCE = new RegExp(
  String.raw`^(?:${[
    String.raw`(?:process\.env|import\.meta\.env)(?:\??\.[A-Za-z_]+|\[["'][A-Za-z_]+["']\])!?`,
    String.raw`os\.(?:environ\[["'][A-Za-z_]+["']\]|(?:environ\.get|getenv)\(["'][A-Za-z_]+["']\))`,
    String.raw`req(?:uest)?\.(?:body|query|params|headers|form|json|args|cookies|session|data|input|user)(?:\??\.[A-Za-z_]+|\[["'][A-Za-z_]+["']\])*`,
    String.raw`str(?:ing)?(?:\[\])?(?:[ \t]*\|[ \t]*(?:None|null|undefined))*(?:[ \t]*=[ \t]*(?:None|null|undefined))?`,
  ].join("|")})[ \t]*(?:$|[\r\n]|\\[nrt]|(?://|#)[ \t]|[;,)}]+(?:$|[\s:\\]))`,
);
const LONGEST_REFERENCE = 300;
function isReference(text, at, isLine) {
  const found = REFERENCE.exec(text.slice(at, at + LONGEST_REFERENCE))?.[0];
  if (found === undefined || found.length === LONGEST_REFERENCE) return false;
  return !isLine || !/["'`\d]/.test(lineAt(text, at + found.trimEnd().length));
}
const lineAt = (text, at) => {
  const line = /[^\r\n]*/y;
  line.lastIndex = at;
  return line.exec(text)[0];
};

// Where the value that starts at `at` ends, and what to put in its place.
function valueEnd(text, at, isLine, isEscaped) {
  const [quote] = /^\\?["']/.exec(text.slice(at, at + 2)) ?? [];
  if (quote) {
    const from = at + quote.length;
    const close = new RegExp(quote.length > 1 ? String.raw`(?<!\\)\\${quote[1]}` : String.raw`(?<!(?<!\\)(?:\\\\)*\\)${quote}`, "g");
    close.lastIndex = from;
    const end = close.exec(text)?.index;
    if (end === from) return undefined;
    return { to: end ?? at + lineAt(text, at).length, shown: quote + MARK };
  }
  if (text[at] === "[" || text[at] === "{") {
    let depth = 0;
    for (let to = at; to < text.length; to++) {
      if ("[{".includes(text[to])) depth++;
      else if ("]}".includes(text[to]) && --depth === 0) return to === at + 1 ? undefined : { to: to + 1, shown: MARK };
    }
    return { to: at + lineAt(text, at).length, shown: MARK };
  }
  // A YAML block: the lines set deeper than the item.
  const rest = /^[|>][-+\d]*[ \t]*(?:[\r\n]|$)/.test(text.slice(at, at + 40)) ? lineAt(text, at) : "";
  if (/^[|>][-+\d]*\s*$/.test(rest)) {
    const start = text.lastIndexOf("\n", at - 1) + 1;
    const [indent] = /^(?:\s*\d+(?:\t|→))?[ \t]*/.exec(text.slice(start, at));
    const [block, first = ""] = new RegExp(String.raw`^(?:\r?\n(?:(?:\s*\d+(?:\t|→))?${" ".repeat(indent.replace(/^\s*\d+(?:\t|→)/, "").length)}([ \t]+)[^\r\n]*|[ \t]*(?=\r?\n)))+`).exec(text.slice(at + rest.length)) ?? [""];
    if (!block) return undefined;
    return { to: at + rest.length + block.length, shown: `${rest}\n${indent.replace(/^\s*\d+(?:\t|→)/, "")}${/^\r?\n([ \t]*)/.exec(block)?.[1] || first}${MARK}` };
  }
  if (isReference(text, at, isLine)) return undefined;
  const word = isEscaped ? /(?:(?!\\[nrt])[^"\r\n])*/y : isLine ? /.*/y : /[^\s,;&"'(){}[\]\\]*/y;
  word.lastIndex = at;
  const [value] = word.exec(text);
  return value.trim() === "" || value.startsWith(MARK) ? undefined : { to: at + value.trimEnd().length, shown: MARK };
}

// An item's name counts at a line's start, whatever a diff, grep or a listing puts before it, and after anything that ends a word.
function itemMasker(items) {
  if (!items.length) return (text) => text;
  const named = new RegExp(String.raw`(?:${items.map(quoted).join("|")})(?:\\?["'])?[ \t]*(?::=|=>|=(?!=)|:(?!:))[ \t]*`, "gi");
  return (text) => {
    let out = "";
    let from = 0;
    named.lastIndex = 0;
    for (let hit; (hit = named.exec(text)); ) {
      const near = text.slice(Math.max(0, hit.index - 300), hit.index);
      const before = near.slice(near.lastIndexOf("\n") + 1);
      const isEscaped = /\\[nrt][ \t]*[-+]?$/.test(before);
      const isLine = /^(?:[^\s=]*?\d+(?:[:\t-]|→))?[-+]?[ \t]*(?:export[ \t]+|set[ \t]+|-[ \t]+)?$/i.test(before);
      // `--name=` is an option of a command.
      if (!isEscaped && !isLine && /[\w-]$/.test(before) && !/(?:^|[\s"'`(])--?$/.test(before)) continue;
      const at = hit.index + hit[0].length;
      const end = valueEnd(text, at, isLine, isEscaped);
      if (!end) continue;
      out += text.slice(from, at) + end.shown;
      from = named.lastIndex = Math.max(end.to, at);
    }
    return out + text.slice(from);
  };
}

// UTF-16 that a program printed as it stands comes with a NUL beside every letter, or the space the Bash tool puts there. Such a stretch is masked by its letters.
function unspread(text, masked) {
  let out = "";
  let from = 0;
  for (let at = text.indexOf(" ", 1); at > 0; at = text.indexOf(" ", at + 1)) {
    if (text[at + 2] !== " " || text[at + 4] !== " " || text[at + 6] !== " " || /\s/.test(text[at - 1])) continue;
    const letters = [text[at - 1]];
    let to = at;
    for (; text[to] === " " && to + 1 < text.length && text[to + 1] !== "\r" && text[to + 1] !== "\n"; to += 2) letters.push(text[to + 1]);
    const word = letters.join("");
    const shown = masked(word);
    if (shown !== word) {
      out += text.slice(from, at - 1) + shown;
      from = to;
    }
    at = Math.max(at, to - 1);
  }
  return out + text.slice(from);
}

// A long text in parts that end with a line, but JSON, which reads only whole.
const PIECE = 1024 * 1024;
function piecesOf(text) {
  if (text.length <= PIECE || /^[\s\uFEFF]*[{[]/.test(text)) return [text];
  const pieces = [];
  for (let from = 0; from < text.length; ) {
    const end = from + PIECE < text.length ? text.indexOf("\n", from + PIECE) + 1 || text.length : text.length;
    pieces.push(text.slice(from, end));
    from = end;
  }
  return pieces;
}

const SKIPPED = new Set(["node_modules", ".git", "__pycache__", ".venv", "venv"]);
const LIMITS = { folders: 5000, bytes: 8 * 1024 * 1024, values: 3_000_000 };
// The project is looked through before every request, but where that is slow it takes at most a twentieth of the time.
const QUICK_MS = 50;
const WALK_SHARE = 20;
const WORD = /"([^"\n]{1,400})"|'([^'\n]{1,400})'|((?:\\ |[^\s"'`<>|;,()=]){2,400})/g;
const KEPT = 500;
// Where `held` has what the list itself holds.
const LIST = "the list";
// A rule that looks like the secret and not like a file's name.
const isSecretLike = (rule) =>
  /^(?=.*\d)(?=.*[a-z])[^\s.\\/*?]{12,}$/i.test(rule) ||
  /^(?=.*[!@#$%^&])[^\s.\\/*?]{8,}$|^\d[\d-]{9,}$/.test(rule) ||
  // A key may hold dots and slashes. A file's name ends in its kind, and a path starts as one.
  (/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[^\s\\*?=:]{32,}$/.test(rule) && !/^[~.]?\/|\/$|\.[a-z]\w{0,9}$/i.test(rule));

// In place: at each folder, the branch with the fewest of these paths comes first.
function smallestFirst(paths) {
  const counts = new Map();
  const aboves = (path) => [...path.matchAll(/[^/]+/g)].map(({ 0: name, index }) => path.slice(0, index + name.length));
  for (const path of paths) for (const above of aboves(path)) counts.set(above, (counts.get(above) ?? 0) + 1);
  const keys = new Map(paths.map((path) => [path, aboves(path).map((above) => `${String(counts.get(above)).padStart(9, "0")}${above}`).join("\n")]));
  return paths.sort((a, b) => (keys.get(a) < keys.get(b) ? -1 : 1));
}

// What one session has hidden. A value stays hidden as long as a rule names its file, whatever becomes of the file: text already sent must go out the same again, or the prompt cache is lost.
export function masker(fs, limits = LIMITS) {
  const held = new Map();
  let hidden = { values: new Set(), pairs: new Map() };
  const read = new Map();
  // Read, with more values than there was room for.
  const refused = new Set();
  const reads = new Map();
  // Hidden files something named, and the folders commands went to: a file may come or change after it was named.
  const named = new Set();
  const bases = new Set();
  const searched = new Set();
  const troubles = new Map();
  let shownAs = new Map();
  let index;
  let calls = [];
  let walked = { key: "", at: 0, took: 0 };
  let compiled = { key: "" };
  let own;

  const isGone = (error) => /\b(?:ENOENT|ENOTDIR)\b/.test(error?.message);
  async function load(path) {
    const unread = ["unread", path];
    const stat = await fs.stat(path).catch((error) => void (isGone(error) || troubles.set(path, unread)));
    if (!stat || stat.kind === "dir") return;
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (read.get(path) === stamp) return;
    if (stat.size > limits.bytes) return void troubles.set(path, ["large", path]);
    const bytes = await fs.read(path, stat.size).catch(() => undefined);
    if (bytes === undefined) return void troubles.set(path, unread);
    const { texts, isPartly } = textsIn(bytes);
    const kind = /\.[^./]+$/.exec(path)?.[0].toLowerCase() ?? "";
    if (!texts.length && !troubles.has(`no text ${kind}`)) troubles.set(`no text ${kind}`, ["noText", path, kind]);
    const found = { values: new Set(), pairs: new Map() };
    for (const [piece, head] of texts.flatMap((text) => piecesOf(text).map((piece) => [piece, /^\uFEFF*(.*)/.exec(text)[1]]))) {
      keep(found, valuesOf(piece, path, own, head));
      // The engine cuts a hook that runs 40 s with nothing asked of it.
      await fs.stat(path).catch(() => undefined);
    }
    read.set(path, stamp);
    let count = hidden.values.size;
    for (const value of found.values) if (!hidden.values.has(value)) count++;
    if (count > limits.values) {
      refused.add(path);
      return void troubles.set(path, ["many", path]);
    }
    refused.delete(path);
    if (isPartly) troubles.set(path, ["partly", path]);
    else troubles.delete(path);
    if (!held.has(path)) held.set(path, { values: new Set(), pairs: new Map() });
    // A changed file's old values stay with the new.
    keep(held.get(path), found);
    if (keep(hidden, found)) renewed();
  }

  // Whether `found` held anything new for `known`.
  function keep(known, found) {
    const before = known.values.size;
    let isNew = false;
    for (const value of found.values) known.values.add(value);
    for (const [name, plain] of found.pairs) {
      const ours = known.pairs.get(name) ?? new Set();
      for (const value of plain) if (!ours.has(value)) isNew = !!ours.add(value);
      known.pairs.set(name, ours);
    }
    return isNew || known.values.size !== before;
  }
  function renewed() {
    shownAs = new Map();
    index = undefined;
  }
  // Forgets the files no rule names any more.
  function release({ isHidden }, { pasted }) {
    held.delete(LIST);
    for (const path of [...held.keys()].filter((path) => !isHidden(path))) for (const known of [held, read, troubles]) known.delete(path);
    for (const path of named) if (!isHidden(path)) named.delete(path);
    // There may be room for them now.
    for (const path of refused) for (const known of [read, troubles]) known.delete(path);
    refused.clear();
    if (pasted.length) held.set(LIST, valuesOf(pasted.join("\n")));
    hidden = { values: new Set(), pairs: new Map() };
    for (const found of held.values()) keep(hidden, found);
    renewed();
  }

  // One folder stands for them all: a home folder holds many that are closed.
  const closed = (dir, error) => {
    if (!isGone(error) && !troubles.has("closed")) troubles.set("closed", ["closed", dir]);
    return [];
  };
  // A link counts as what it leads to.
  const list = async (dir) =>
    Promise.all(
      (await fs.list(dir).catch((error) => closed(dir, error))).map(async (entry) => {
        const path = inside(dir, entry.name);
        return { ...entry, path, kind: entry.isLink ? ((await fs.stat(path).catch(() => undefined))?.kind ?? entry.kind) : entry.kind };
      }),
    );

  async function walk({ files, places, above, isHidden, isSkipped }) {
    const over = (await Promise.all(above.map(list))).flat().filter(({ kind, path }) => isHidden(kind === "dir" ? `${path}/x` : path));
    await Promise.all(over.map(({ kind, path }) => (kind === "dir" ? undefined : load(path))));
    // Above the session's folder only what a rule names is gone into: the rest of the repository is not this session's.
    let level = [...places, ...over.filter(({ kind }) => kind === "dir").map(({ path }) => path)];
    let left = limits.folders;
    let isPastLinks = false;
    const lost = new Set(files.filter((rule) => isSecretLike(rule)));
    // A place may be a file.
    await Promise.all(places.slice(1).map((path) => (isHidden(path) ? load(path) : undefined)));
    let linked = [];
    let later = [];
    while (level.length || later.length || linked.length) {
      if (!level.length) [level, later] = [later, []];
      // Linked folders come last, and a link inside one is not followed: it may lead back.
      const isLinked = !level.length;
      if (isLinked) [level, linked] = [linked, []];
      isPastLinks ||= isLinked;
      // One crowded folder leaves room for what lies deeper in the others.
      const room = Math.ceil(left / 2);
      if (level.length > room) {
        if (smallestFirst(level).splice(left).length) troubles.set("", ["folders", places[0]]);
        for (const path of level.splice(room)) later.push(path);
      }
      left -= level.length;
      const entries = (await Promise.all(level.map(list))).flat();
      for (const rule of lost) if (entries.some(({ name }) => name.toLowerCase() === rule.toLowerCase())) lost.delete(rule);
      await Promise.all(entries.filter(({ kind, path }) => kind !== "dir" && isHidden(path)).map(({ path }) => load(path)));
      const folders = entries.filter(({ kind, name }) => kind === "dir" && !isSkipped(name));
      level = folders.filter(({ isLink }) => !isLink).map(({ path }) => path);
      if (!isPastLinks) linked.push(...folders.filter(({ isLink }) => isLink).map(({ path }) => path));
    }
    for (const rule of lost) if (rule.includes("/") && (await fs.stat(inside(places[0], rule)).catch(() => undefined))) lost.delete(rule);
    for (const rule of lost) {
      troubles.set(rule, ["noFile", rule.slice(0, 3)]);
      if (keep(hidden, valuesOf(rule))) renewed();
    }
  }

  // Notes the hidden files that a call or its output names, wherever they are.
  async function find(text, { isHidden, mayHide }, where) {
    for (const m of text.matchAll(/(?:^|[\s;&|("])(?:cd|pushd|Set-Location|git\s+-C)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|"']+))/gi)) if (bases.size < 50) bases.add(wholeOf(m[1] ?? m[2] ?? m[3], where));
    const words = new Set();
    for (const [, double, single, bare] of text.matchAll(WORD)) {
      const word = (double ?? single ?? bare.replace(/\\ /g, " ")).replace(/(?<=.{2}):\d.*$/, "").replace(/[.:]+$/, "");
      if (word.length > 1 && !word.includes("://")) words.add(word);
    }
    // Resolved only where a rule may match: a long conversation holds many words, and its commands went to many folders.
    const folders = [where.root, ...bases];
    const listed = folders.filter(mayHide);
    const paths = new Set();
    for (const word of words) for (const base of word.includes("*") || mayHide(word) ? folders : listed) paths.add(wholeOf(word, where, base));
    const note = (path) => named.size < KEPT && isHidden(path) && named.add(path);
    await Promise.all([...paths].map(async (path) => {
      if (!path.includes("*")) return note(path);
      const dir = parent(path);
      if (!dir.includes("*")) for (const { name, kind } of await fs.list(dir).catch(() => [])) if (kind !== "dir") note(inside(dir, name));
    }));
  }

  // By its first three characters, so a text is gone through once however many values there are.
  function indexed() {
    const made = new Map();
    for (const value of [...hidden.values].sort((a, b) => b.length - a.length)) {
      const start = value.slice(0, 3);
      if (made.has(start)) made.get(start).push(value);
      else made.set(start, [value]);
    }
    return made;
  }
  // A short value inside a longer word is that word's. The `n` of an escaped line break is no letter.
  const endsAt = (text, at) => !/\w/.test(text[at] ?? "");
  const startsAt = (text, at) => !/\w/.test(text[at - 1] ?? "") || /\\[nrt]$|\x1b\[[\d;]*m$/.test(text.slice(Math.max(0, at - 12), at));
  const stands = (text, at, value) => value.length >= 12 || ((!/^\w/.test(value) || startsAt(text, at)) && (!/\w$/.test(value) || endsAt(text, at + value.length)));

  // Where a plain value stands beside its name.
  function plainIn(text) {
    const cuts = [];
    if (hidden.pairs.size)
      for (const { 0: whole, 1: name, index: at } of text.matchAll(NAMED)) {
        const start = at + whole.length;
        // `a.b.pin` names a `pin`.
        const value = [nameOf(name), nameOf(name.split(".").at(-1))].flatMap((one) => [...(hidden.pairs.get(one) ?? [])]).find((one) => text.startsWith(one, start) && endsAt(text, start + one.length));
        if (value !== undefined) cuts.push([start, start + value.length]);
      }
    return cuts;
  }
  // A table that a program cut to the width of the screen ends a long value with dots.
  function cutIn(text) {
    const cuts = [];
    // One long line may hold very many: no look goes back over another's stretch.
    let before = 0;
    for (const { 0: dots, index: to } of text.matchAll(/(?:(?<!\.)\.{3}|…)(?=\s|$)/g)) {
      const start = Math.max(before, to - 200);
      for (let at = start + text.slice(start, to).lastIndexOf("\n") + 1; at <= to - 8; at++) {
        const values = index.get(text.slice(at, at + 3));
        if (values === undefined || (at > 0 && !/[\s"'|=:]/.test(text[at - 1]))) continue;
        const part = text.slice(at, to);
        if (isPlain(part) || !values.some((value) => value.length > part.length && value.startsWith(part))) continue;
        cuts.push([at, to]);
        break;
      }
      before = to + dots.length;
    }
    return cuts;
  }
  // What hides in another form of the same text is hidden there: `\uac00` as JSON may write a letter, `%40` as an address does.
  function hide(text) {
    if (!hidden.values.size && !hidden.pairs.size) return text;
    let out = hidePlain(text);
    if (/\\u(?!00[0-7])[\da-fA-F]{4}/.test(out))
      out = out.replace(/^.*\\u.*$/gm, (line) => hideCoded(line, /\\u(?!00[0-7])[\da-fA-F]{4}/g, (code) => String.fromCharCode(parseInt(code.slice(2), 16)), () => 6));
    if (/%[\da-f]{2}/i.test(out))
      out = out.replace(/[^\s"'<>`]+/g, (word) => (word.includes("%") ? hideCoded(word, /(?:%[\da-f]{2})+/gi, unpercented, percentLength) : word));
    return out;
  }
  // `text` with the values cut out that its codes spell, everything else as it was. `lengthOf` is how long the code of a letter is.
  function hideCoded(text, codes, decode, lengthOf) {
    // Where each stretch starts in what it says, and in `text`; a stretch of codes is told by its letters.
    const parts = [];
    let read = "";
    let from = 0;
    for (const { 0: code, index: at } of text.matchAll(codes)) {
      const letters = decode(code);
      if (letters === code) continue;
      parts.push({ start: read.length, at: from });
      read += text.slice(from, at);
      parts.push({ start: read.length, at, letters });
      read += letters;
      from = at + code.length;
    }
    parts.push({ start: read.length, at: from });
    read += text.slice(from);
    const cuts = cutsOf(read);
    if (!cuts.length) return text;
    // Asked from left to right, so a long stretch is counted once.
    let part = 0;
    let letter = 0;
    let coded = 0;
    const written = (to) => {
      for (; part + 1 < parts.length && parts[part + 1].start <= to; part++) letter = coded = 0;
      const { start, at, letters } = parts[part];
      if (letters === undefined) return at + to - start;
      for (; letter < to - start; letter++) coded += lengthOf(letters.charCodeAt(letter));
      return at + coded;
    };
    let out = "";
    from = 0;
    for (const [start, end] of cuts) {
      out += text.slice(from, written(start)) + MARK;
      from = written(end);
    }
    return out + text.slice(from);
  }
  function cutsOf(text) {
    index ??= indexed();
    const cuts = [...plainIn(text), ...cutIn(text)].sort(([a], [b]) => a - b);
    const found = [];
    let cut = 0;
    for (let at = 0; at < text.length; at++) {
      while (cut < cuts.length && cuts[cut][0] < at) cut++;
      const hit = index.get(text.slice(at, at + 3))?.find((value) => text.startsWith(value, at) && stands(text, at, value));
      const to = Math.max(hit === undefined ? 0 : at + hit.length, cuts[cut]?.[0] === at ? cuts[cut][1] : 0);
      if (!to) continue;
      found.push([at, to]);
      at = to - 1;
    }
    return found;
  }
  function hidePlain(text) {
    let out = "";
    let from = 0;
    for (const [at, to] of cutsOf(text)) {
      out += text.slice(from, at) + MARK;
      from = to;
    }
    return out + text.slice(from);
  }

  // The folder of the repository a session's folder is in, or the session's own where there is none.
  async function topOf(where) {
    const root = wholeOf(where.root, where);
    for (let dir = root; ; dir = parent(dir)) {
      if (await fs.stat(inside(dir, ".git")).catch(() => undefined)) return dir;
      if (parent(dir) === dir) return root;
    }
  }

  async function compile(rules, where) {
    const key = JSON.stringify([where.root, rules.lines]);
    if (compiled.key === key) return compiled;
    shownAs = new Map();
    searched.clear();
    own = new Set([where.root, where.home].filter(Boolean).flatMap((path) => [folded(path), ...folded(path).split("/")]));
    compiled = { key, files: rules.files, ...matcher(rules.files, where, await topOf(where)), items: itemMasker(rules.items) };
    release(compiled, rules);
    return compiled;
  }

  async function look(rules, made, body, where) {
    const { key } = made;
    const texts = [...calls, ...(body.messages ?? []).flatMap(({ content }) => (typeof content === "string" ? [content] : content ?? []).flatMap(textsOf))];
    calls = [];
    if (!rules.files.length) return;
    for (const text of new Set(texts)) {
      if (searched.has(text)) continue;
      await find(text, made, where);
      searched.add(text);
    }
    const start = Date.now();
    if (walked.key !== key || walked.took <= QUICK_MS || start - walked.at > walked.took * WALK_SHARE) {
      await walk(made);
      walked = { key, at: Date.now(), took: Date.now() - start };
    }
    await Promise.all([...new Set([...named, ...read.keys()])].map(load));
  }

  async function mask(body, rules, where) {
    if (!rules.count) return void (calls = []);
    const made = await compile(rules, where);
    for (const { content } of body.messages ?? []) for (const { type, id, name, input } of Array.isArray(content) ? content : []) if (type === "tool_use" && name === "Read" && typeof input?.file_path === "string") reads.set(id, input.file_path);
    await look(rules, made, body, where);

    let isChanged = false;
    // One the model wrote may hold a hidden value, not an item's: `password: string` in its own code stays.
    const shown = (text, isOwn, isWhole) => {
      const key = `${isOwn ? 1 : 0}${isWhole ? 1 : 0}${text}`;
      let out = shownAs.get(key);
      if (out === undefined) {
        const masked = (part) => (isWhole ? maskedFile(hide(part)) : isOwn ? hide(part) : made.items(hide(part)));
        const spaced = text.replaceAll("\0", " ");
        out = unspread(masked(spaced), masked);
        if (out === spaced) out = text;
        shownAs.set(key, out);
      }
      if (out !== text) isChanged = true;
      return out;
    };
    const deep = (node) =>
      typeof node === "string" ? shown(node, true) : Array.isArray(node) ? node.map(deep) : node !== null && typeof node === "object" ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, deep(value)])) : node;
    const all = (content, isOwn, isWhole) => (Array.isArray(content) ? content.map((part) => block(part, isOwn, isWhole)) : typeof content === "string" ? block(content, isOwn, isWhole) : content);
    // A Read says other things too, such as that the file is gone or unchanged.
    const isRead = (text, isWhole) => isWhole && NUMBERED.test(text);
    const block = (part, isOwn, isWhole) => {
      if (typeof part === "string") return shown(part, isOwn, isRead(part, isWhole));
      if (part?.type === "text") return { ...part, text: shown(part.text, isOwn, isRead(part.text, isWhole)) };
      if (part?.type === "tool_use") return { ...part, input: deep(part.input) };
      if (part?.type === "document" && part.source?.type === "text") return { ...part, source: { ...part.source, data: shown(part.source.data, isOwn) } };
      if (part?.type === "search_result") return { ...part, content: all(part.content, isOwn) };
      if (part?.type === "image" && isWhole) {
        isChanged = true;
        return { type: "text", text: MARK };
      }
      if (part?.type !== "tool_result") return part;
      const path = reads.get(part.tool_use_id);
      return { ...part, content: all(part.content, false, path !== undefined && made.isHidden(wholeOf(path, where))) };
    };
    const out = {
      ...body,
      ...(body.system !== undefined && { system: all(body.system, false) }),
      ...(body.messages !== undefined && { messages: body.messages.map((message) => ({ ...message, content: all(message.content, message.role === "assistant") })) }),
    };
    return isChanged ? out : undefined;
  }

  // One request at a time: one that overtook another still reading a hidden file would go out with its values.
  let turn = Promise.resolve();
  return {
    troubles: (language = "English") => [...troubles.values()].map(([what, ...of]) => SAYS[language][what](...of)),
    // Under message threads a request carries a result without its call.
    saw({ tool, tool_use_id, ...input }) {
      if (tool === "Read" && tool_use_id !== undefined && typeof input.file_path === "string") reads.set(tool_use_id, input.file_path);
      calls.push(...stringsOf(input));
      if (calls.length > KEPT) calls = calls.slice(-KEPT);
    },
    // The request's body with everything the rules name hidden, or undefined where there is nothing to hide.
    mask(body, rules, where) {
      const mine = turn.then(() => mask(body, rules, where));
      turn = mine.then(() => undefined, () => undefined);
      return mine;
    },
  };
}

// A call's texts, a path among them as one quoted word.
const stringsOf = (node) =>
  typeof node === "string" ? (/^[^\n"]{1,400}$/.test(node) && !/\s-|[|;&*]/.test(node) ? [`"${node}"`, node] : [node]) : node !== null && typeof node === "object" ? Object.values(node).flatMap(stringsOf) : [];

function textsOf(part) {
  if (typeof part === "string") return [part];
  if (part?.type === "text") return [part.text];
  if (part?.type === "tool_use") return stringsOf(part.input);
  if (part?.type === "tool_result") return [part.content ?? []].flat().flatMap(textsOf);
  return [];
}

const SHELLS = new Set(["Bash", "PowerShell"]);
const lined = (text) => String(text ?? "").replace(/\r\n/g, "\n");
// What an Edit, MultiEdit or Write leaves of a file.
function edited({ tool_name, tool_input: i = {} }, before) {
  if (tool_name === "Write") return lined(i.content);
  const edits = tool_name === "MultiEdit" ? (i.edits ?? []) : [i];
  return edits.reduce((text, { old_string, new_string, replace_all }) => {
    const [old, next] = [lined(old_string), () => lined(new_string)];
    return replace_all ? text.replaceAll(old, next) : text.replace(old, next);
  }, lined(before));
}

const isEdit = ({ tool_name }) => EDIT_TOOLS.has(tool_name) && tool_name !== "NotebookEdit";
const isSame = (a, b) => a !== undefined && folded(a) === folded(b);

// The rules an edit of a list takes away, or undefined for a call that edits no list. `read` answers null for a list that is there and cannot be read.
export async function dropped(input, { rulesFiles, whole }, read) {
  const written = input.tool_input?.file_path;
  if (!isEdit(input) || typeof written !== "string") return undefined;
  const path = whole(written);
  const file = rulesFiles.find((one) => isSame(whole(one), path)) ?? (folded(path).endsWith(`/${RULES_NAME}`) ? path : undefined);
  if (file === undefined) return undefined;
  const before = await read(file);
  if (before === null) return [SAYS.English.unknown];
  const kept = new Set(parseRules(edited(input, before ?? "")).lines);
  return parseRules(before ?? "").lines.filter((line) => !kept.has(line));
}

const isOff = (text) => parseSwitches(text ?? "").secretMasking === "off";
const isWriter = (name) => EDIT_TOOLS.has(name) || SHELLS.has(name) || /^mcp__.*(?:write|edit|create|update|append|patch|save|insert|replace|move|rename|copy|delete|remove|exec|command|process|shell|terminal|script|_run)/i.test(name);

// `git add` and `git commit` of the list, and a message that names it, change no rule. Nor does a program beside them that only prints.
const GIT_SAVES = new Set(["add", "commit", "diff", "log", "push", "show", "status"]);
const PRINTS = new Set(["cat", "cd", "echo", "grep", "head", "ls", "pwd", "tail", "wc"]);
function isGitSave(command) {
  const all = [...shellCommands(command.replace(/(?:\d|&)?>\s*\/dev\/null|\d>&\d/g, " "), { hasSubshells: true })].filter(([word]) => word !== "(" && word !== ")");
  const isSave = ([program, ...rest]) => (program === "git" ? !rest.some((word, i) => /^--output(?:=|$)/.test(word) && /\$|secret|switches/i.test(word === "--output" ? (rest[i + 1] ?? "$") : word)) && GIT_SAVES.has(rest[0] === "-C" ? rest[2] : rest[0]) : PRINTS.has(program));
  return all.length > 0 && all.every((argv) => isSave(argv) && !argv.some((word) => /^(?:\d*|[&*])<?>/.test(word)));
}

// `sed 'w file'`, `s/a/b/w file` and Git's `--output=file` write one of the two files, though both programs count as readers.
const WRITTEN = `["']?[^\\s"';|&]*(?:secret-[\\w*-]|switches\\.md)`;
const OUTPUT = new RegExp(`(?:^|[\\s"'])--output[=\\s]\\s*${WRITTEN}`, "i");
const SED_WRITES = new RegExp(`(?:(?:^|[^\\w$-])[\\dgpiIMe$]*w\\s+|["'][\\d,$]*w(?=[/~$.]))${WRITTEN}`, "i");
const writesInto = (command) => OUTPUT.test(command) || SED_WRITES.test(/\bg?sed\b[^]*/.exec(command)?.[0] ?? "");

// The list or the switchboard, with something in it, that a call takes away together with its folder.
async function takenBy({ tool_name, tool_input: i = {} }, { rulesFiles, switchesFile, whole }, io) {
  const files = [...rulesFiles, ...(switchesFile === undefined ? [] : [switchesFile])];
  const isShell = SHELLS.has(tool_name);
  // A tool that moves or deletes a path is read as the command for it.
  const paths = /move|rename|delete|remove/i.test(tool_name) ? Object.entries(i).filter(([key]) => !/dest|target|new/i.test(key)).flatMap(([, value]) => [value].flat()).filter((value) => typeof value === "string" && !value.includes("'")) : [];
  const command = typeof i.command === "string" ? i.command : paths.length ? `rm -r ${paths.map((path) => `'${path}'`).join(" ")}` : undefined;
  if (command === undefined || !(isShell || isWriter(tool_name))) return undefined;
  for (const file of takenAway(command, tool_name === "PowerShell", { files, whole, cwd: isShell ? await io.cwd?.() : undefined })) {
    const text = await io.read(file);
    if (text === null || (file === switchesFile ? text : parseRules(text).count)) return file;
  }
  return undefined;
}

// Refuses a call that would write the mask over the value behind it, and one that takes a rule away without the person's yes.
// It stops an agent that takes the short way, not a program set on getting round it.
// `rules` is asked only for a call that rules would stop: reading the lists takes 10 ms, and few calls touch them.
export async function guard(input, { rules, ...at }, io, says = SAYS.English) {
  const found = await against(input, at, io, says);
  const { count } = found ? await rules() : { count: 0 };
  return count && !(found.ask && (await io.ask(found.ask(count)))) ? { deny: found.deny } : undefined;
}

// What the guard says to a call where there are rules: a refusal, and what a yes of the person would lift it.
async function against(input, { rulesFiles, switchesFile, whole }, io, says) {
  const { tool_name, tool_input: i = {} } = input;
  const isWriting = isWriter(tool_name) && !(SHELLS.has(tool_name) && isReadOnly(tool_name, i));
  // A file that holds these very words, such as empstack's own docs, shows them unmasked.
  if (isWriting && JSON.stringify(i).includes(MARK) && !(isEdit(input) && tool_name !== "Write" && (await io.read(whole(String(i.file_path ?? ""))))?.includes(MARK)))
    return { deny: `[empstack] "${MARK}" stands for a real value the person hides from you ("secret masking"). Written to a file it would replace the real value. Change only the other lines, with Edit and an old_string that leaves the masked part out, or ask the person to make this change.` };
  const command = SHELLS.has(tool_name) ? String(i.command ?? "") : isWriter(tool_name) && !isEdit(input) ? JSON.stringify(i) : "";
  const isWrite = !isReadOnly(tool_name, i) || /["'][^"']*>[^"']*["']/.test(command) || writesInto(command);
  if (isWrite && /secret-(?:masking\.txt|[\w-]*\*)/i.test(command) && !(SHELLS.has(tool_name) && isGitSave(command)))
    return { deny: `[empstack] ${RULES_NAME} lists what the person hides from you. Change it with Edit or Write, not from the shell or another tool.` };
  // A file put in its place may hold any line.
  if (isWrite && /switches\.md/i.test(command) && (writesInto(command) || /masking/i.test(command) || /\bs([/|#])[^a-z]*on[^a-z]*\1/i.test(command) || /\b(?:cp|mv|install|copy|move|(?:Copy|Move)-Item)\s[^\n;|&]*switches\.md["']?\s*(?:$|[\n;|&]|\s-)/i.test(command)))
    return { deny: "[empstack] Whether secret masking is on is the person's to say. Change its line in switches.md with Edit, which asks them." };
  const taken = isWrite && !isEdit(input) ? await takenBy(input, { rulesFiles, switchesFile, whole }, io) : undefined;
  if (taken !== undefined)
    return { deny: `[empstack] This takes away ${taken}, where the person keeps ${taken === switchesFile ? "empstack's switches" : "what they hide from you"}. Leave that file where it is and name the others one by one, or ask the person to do this themselves.` };
  const gone = await dropped(input, { rulesFiles, whole }, io.read);
  if (gone?.length) return { ask: () => gone.map((rule) => (rule === SAYS.English.unknown ? says.unknown : rule)).join(", "), deny: `[empstack] The person did not agree to stop hiding ${gone.join(", ")}. Leave these rules as they are.` };
  if (!isEdit(input) || switchesFile === undefined || !isSame(whole(switchesFile), whole(String(i.file_path ?? "")))) return;
  const before = (await io.read(switchesFile)) ?? "";
  if (!isOff(before) && isOff(edited(input, before)))
    return { ask: says.everything, deny: "[empstack] The person did not agree to turn secret masking off. Leave its line as it is." };
}
