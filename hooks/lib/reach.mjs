// Files that use a name this cycle's edits redefined, and that the cycle never
// opened: the callers a plain grep finds in files of the same language.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join } from "node:path";
import { textOf, toolUses } from "./transcript.mjs";

// The hook itself runs under a 5 s timeout, so all git calls share this budget.
const GIT_MS = 3000;
const MIN_NAME = 3;
const MAX_NAMES = 10;
// A name used by more unseen files than this is reported as a count.
const WIDE = 15;

const PUB = String.raw`(?:pub(?:\([^)]*\))?\s+)?`;

// One entry per language, whose files are the only ones searched for its names.
// Group 1 of each definition form is the name. A `module` form defines a
// JavaScript name no other file can use unless the file exports it.
const LANGUAGES = [
  {
    exts: [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"],
    defs: [
      { module: true, re: /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/ },
      { module: true, re: /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/ },
      { module: true, re: /^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/ },
      { module: true, re: /^(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/ },
      { module: true, re: /^(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/ },
      { module: true, re: /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/ },
      // A class method: indented, a name, a parameter list without nested parentheses, then `{`.
      {
        re: /^\s+(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^()]*\)\s*(?::[^={}]*)?\{\s*$/,
      },
    ],
  },
  {
    exts: [".py", ".pyi"],
    defs: [{ re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/ }, { re: /^\s*class\s+([A-Za-z_]\w*)/ }],
  },
  {
    exts: [".go"],
    defs: [{ re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/ }, { re: /^type\s+([A-Za-z_]\w*)\s/ }],
  },
  {
    exts: [".rs"],
    defs: [
      { re: new RegExp(String.raw`^\s*${PUB}(?:(?:async|const|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+([A-Za-z_]\w*)`) },
      { re: new RegExp(String.raw`^\s*${PUB}(?:unsafe\s+)?(?:struct|enum|trait|type)\s+([A-Za-z_]\w*)`) },
      { re: new RegExp(String.raw`^\s*${PUB}(?:const|static)\s+(?:mut\s+)?([A-Za-z_]\w*)\s*:`) },
    ],
  },
];

// Words the method form would read as a name. Shorter ones fall below MIN_NAME.
const KEYWORDS = new Set([
  "for", "while", "switch", "catch", "return", "function", "constructor", "else", "try",
  "with", "typeof", "await", "yield", "new", "delete", "super", "this", "throw", "case", "void",
]);

const languageOf = (file) => LANGUAGES.find((l) => l.exts.includes(extname(file).toLowerCase()));

// Names whose definition line in `before` is gone from `after`. `exported(name)`
// says whether the file exports a name its definition line does not.
function changedNames(defs, before, after, exported) {
  const kept = new Set(after.split(/\r?\n/).map((l) => l.trim()));
  const names = [];
  for (const line of before.split(/\r?\n/)) {
    if (kept.has(line.trim())) continue;
    for (const { re, module } of defs) {
      const name = re.exec(line)?.[1];
      if (!name || name.length < MIN_NAME || KEYWORDS.has(name)) continue;
      if (module && !/^export\b/.test(line) && !exported(name)) continue;
      names.push(name);
    }
  }
  return names;
}

function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

// `export { a, name }`, `module.exports = { name }`, `exports.name = ...`.
function exportsName(text, name) {
  const n = name.replaceAll("$", "\\$");
  return new RegExp(String.raw`\bexport\s*\{[^}]*\b${n}\b|\bexports\b[^\n]*\b${n}\b`).test(text);
}

function strings(value, out) {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
}

// tool_use id -> { failed, original }, `original` being the text a Write
// replaced, which Claude Code records on the result line. Also every tool input
// and result text of the lines.
function scan(lines) {
  const results = new Map();
  const texts = [];
  for (const line of lines) {
    const content = line?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type === "tool_use") strings(b.input, texts);
      else if (b?.type === "tool_result") {
        results.set(b.tool_use_id, { failed: b.is_error === true, original: line.toolUseResult?.originalFile });
        texts.push(textOf(b.content));
      }
    }
  }
  return { results, texts };
}

// Each successful edit as { file, pairs: [{ before, after }] }. A Write that
// created its file changed no definition another file could use yet.
function* edits(lines, results) {
  for (const { id, name, input } of toolUses(lines)) {
    const file = input?.file_path;
    const result = results.get(id);
    if (typeof file !== "string" || !result || result.failed) continue;
    if (name === "Edit") yield { file, pairs: [{ before: input.old_string, after: input.new_string }] };
    else if (name === "MultiEdit" && Array.isArray(input.edits))
      yield { file, pairs: input.edits.map((e) => ({ before: e?.old_string, after: e?.new_string })) };
    else if (name === "Write" && typeof result.original === "string") yield { file, pairs: [{ before: result.original, after: input.content }] };
  }
}

// The nearest folder at or above `dir` that holds `.git`, a folder, or a file in
// a worktree or submodule.
function repoRoot(dir, cache) {
  if (!cache.has(dir)) {
    const parent = dirname(dir);
    cache.set(dir, existsSync(join(dir, ".git")) ? dir : parent === dir ? null : repoRoot(parent, cache));
  }
  return cache.get(dir);
}

// Whether `text` holds `path` whole, after a character no path holds or `./`:
// `src/a.mjs` is not named inside `other/src/a.mjs` or `src/a.mjs.bak`.
export function holdsPath(text, path) {
  if (!text.includes(path)) return false;
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(String.raw`(?:^|[^\w.~/-])(?:\./)?${escaped}(?![\w.-])`, "m").test(text);
}

// holdsPath's two character classes: the one before a path, and the one after it.
const PATH_CHAR = /[\w.~/-]/;
const NAME_CHAR = /[\w.-]/;
const ANCHOR = 3;

// The `paths` that `text` holds whole, as holdsPath decides it for each path.
// The text is scanned once for each distinct last three characters of a path,
// not once per path, which takes seconds on a long transcript. Each place those
// characters end is looked up by the last segment of the paths ending in them.
export function heldPaths(text, paths) {
  const held = new Set();
  const opens = (at) => at === 0 || !PATH_CHAR.test(text[at - 1]);
  const whole = (path, end) => {
    const at = end - path.length;
    return at >= 0 && text.startsWith(path, at) && (opens(at) || (at >= 2 && text.startsWith("./", at - 2) && opens(at - 2)));
  };
  const groups = new Map(); // last characters -> { lengths, byTail: last segment -> paths }
  for (const path of new Set(paths)) {
    if (path.length < ANCHOR) {
      if (holdsPath(text, path)) held.add(path);
      continue;
    }
    const anchor = path.slice(-ANCHOR);
    const tail = path.slice(path.lastIndexOf("/") + 1);
    if (!groups.has(anchor)) groups.set(anchor, { lengths: new Set(), byTail: new Map() });
    const { lengths, byTail } = groups.get(anchor);
    lengths.add(tail.length);
    if (!byTail.has(tail)) byTail.set(tail, []);
    byTail.get(tail).push(path);
  }
  for (const [anchor, { lengths, byTail }] of groups)
    for (let at = text.indexOf(anchor); at >= 0; at = text.indexOf(anchor, at + 1)) {
      const end = at + ANCHOR;
      if (end < text.length && NAME_CHAR.test(text[end])) continue;
      for (const n of lengths) {
        if (n > end) continue;
        for (const path of byTail.get(text.slice(end - n, end)) ?? []) if (!held.has(path) && whole(path, end)) held.add(path);
      }
    }
  return held;
}

function gitRunner() {
  const deadline = Date.now() + GIT_MS;
  return (args) => {
    const timeout = deadline - Date.now();
    if (timeout <= 0) return { ok: false };
    const r = spawnSync("git", args, { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return { ok: !r.error && r.status === 0, status: r.status, error: r.error, out: r.stdout ?? "" };
  };
}

// `lines` are the transcript lines of one cycle. Returns { files: [{ file, names }],
// wide: [{ name, count }] }, file paths relative to their repo, or undefined
// when git fails.
export function unvisitedUses(lines) {
  const { results, texts } = scan(lines);
  const roots = new Map(); // directory -> repo root, or null
  const sources = new Map(); // edited file -> its text
  const repos = new Map(); // repo root -> Map of language -> Set of names
  const all = new Set();

  for (const edit of edits(lines, results)) {
    if (all.size >= MAX_NAMES) break;
    const language = languageOf(edit.file);
    if (!language || !isAbsolute(edit.file)) continue;
    const exported = (name) => {
      if (!sources.has(edit.file)) sources.set(edit.file, readText(edit.file));
      return exportsName(sources.get(edit.file), name);
    };
    const names = edit.pairs.flatMap(({ before, after }) =>
      typeof before === "string" && typeof after === "string" ? changedNames(language.defs, before, after, exported) : [],
    );
    if (!names.length) continue;
    const root = repoRoot(dirname(edit.file), roots);
    if (!root) continue;
    if (!repos.has(root)) repos.set(root, new Map());
    const families = repos.get(root);
    if (!families.has(language)) families.set(language, new Set());
    for (const n of names) {
      if (all.size >= MAX_NAMES) break;
      all.add(n);
      families.get(language).add(n);
    }
  }
  if (!repos.size) return { files: [], wide: [] };

  const git = gitRunner();
  const uses = []; // [root, file, name]
  for (const [root, families] of repos)
    for (const [{ exts }, names] of families) {
      // The --no- flags undo grep.lineNumber, grep.column and color.grep, which would break the rows.
      const r = git(["-C", root, "grep", "--no-line-number", "--no-column", "--no-color", "-I", "-o", "-w", "-F", "-z", ...[...names].flatMap((n) => ["-e", n]), "--", ...exts.map((e) => `*${e}`)]);
      // Exit status 1 is "no match".
      if (r.error || (r.status !== 0 && r.status !== 1)) return undefined;
      for (const row of r.out.split("\n")) {
        const cut = row.indexOf("\0");
        const name = row.slice(cut + 1);
        if (cut >= 0 && names.has(name)) uses.push([root, row.slice(0, cut), name]);
      }
    }

  // An edited file counts as seen too: its path is in the edit's input. Windows
  // paths ignore letter case. A file is named by its path relative to its repo,
  // its absolute path, or the absolute path as Git Bash writes C:/x, /c/x.
  const fold = process.platform === "win32" ? (s) => s.toLowerCase() : (s) => s;
  const slashed = (s) => fold(s.replace(/\\/g, "/"));
  const seenText = slashed(texts.join("\n"));
  const forms = new Map(); // root and file -> [relative, absolute, Git Bash]
  for (const [root, file] of uses) {
    const key = `${root}\0${file}`;
    if (forms.has(key)) continue;
    const absolute = slashed(join(root, file));
    forms.set(key, [fold(file), absolute, absolute.replace(/^([a-z]):\//, "/$1/")]);
  }
  const held = heldPaths(seenText, [...forms.values()].flat());
  // Seen when the text holds one of the paths whole and the relative one at
  // all. An absolute path holds the relative one, unless the file name has a
  // backslash, which slashed() turned into a slash.
  const seen = ([relative, ...absolutes]) =>
    held.has(relative) || absolutes.some((p) => held.has(p) && (p.endsWith(relative) || seenText.includes(relative)));
  const users = new Map(); // name -> Set of files
  for (const [root, file, name] of uses) {
    if (seen(forms.get(`${root}\0${file}`))) continue;
    if (!users.has(name)) users.set(name, new Set());
    users.get(name).add(file);
  }

  const wide = [];
  const byFile = new Map();
  for (const name of all) {
    const where = users.get(name);
    if (!where) continue;
    if (where.size > WIDE) {
      wide.push({ name, count: where.size });
      continue;
    }
    for (const file of where) {
      if (!byFile.has(file)) byFile.set(file, []);
      byFile.get(file).push(name);
    }
  }
  const files = [...byFile]
    .map(([file, names]) => ({ file, names }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { files, wide };
}
