#!/usr/bin/env node
// callers.mjs <name>...   every use of a function, class or method in this repository, with the function each use sits in.
// Uses are tied to a definition through the file's imports, so other things with the same name are listed apart.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";

const LINKED = 80; // uses printed per definition
const LOOSE = 15; // and those no import explains, when others are tied
const WIDTH = 110;

const JS = ["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts"];
const ID = String.raw`([A-Za-z_$#][\w$]*)`;
const MODS = String.raw`(?:(?:public|private|protected|internal|static|async|override|virtual|abstract|sealed|partial|readonly|extern|unsafe|new)\s+)*`;
// Group 1 of each form is the name it defines. `open` forms may have their parameters on the next lines.
const LANGUAGES = [
  {
    exts: JS,
    link: "js",
    comment: /^\s*(?:\/\/|\/?\*)/,
    defs: [
      { re: new RegExp(String.raw`^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*${ID}`) },
      { re: new RegExp(String.raw`^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+${ID}`), type: true },
      { re: new RegExp(String.raw`^\s*(?:export\s+)?(?:const|let|var)\s+${ID}\s*(?::.*)?=\s*(?:async\s*)?(?:\(|function\b|class\b|[A-Za-z_$][\w$]*\s*=>|<)`) },
      { re: new RegExp(String.raw`^(?:export\s+)?(?:declare\s+)?(?:const|let|var|interface|type|enum)\s+${ID}`), value: true },
      { re: new RegExp(String.raw`^\s*(?:module\.)?exports\.${ID}\s*=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)`) },
      { re: new RegExp(String.raw`^\s+(?:static\s+|readonly\s+|private\s+|public\s+|protected\s+)*${ID}\s*(?::[^=]*)?=\s*(?:async\s*)?(?:\([^;]*=>|function\b|[A-Za-z_$][\w$]*\s*=>)`) },
      { re: new RegExp(String.raw`^\s+(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?\s*${ID}\s*(?:<[^>]*>)?\((?!.*\bfunction\b).*\)\s*(?::[^;]*)?\{\s*$`) },
      { re: new RegExp(String.raw`^\s+(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?\s*${ID}\s*(?:<[^>]*>)?\([^;)]*$`), open: true },
    ],
  },
  {
    exts: ["py", "pyi"],
    link: "py",
    comment: /^\s*#/,
    defs: [{ re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/ }, { re: /^\s*class\s+([A-Za-z_]\w*)/, type: true }, { re: /^([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/, value: true }],
  },
  {
    exts: ["cs"],
    comment: /^\s*(?:\/\/|\/?\*)/,
    defs: [
      { re: new RegExp(String.raw`^\s*${MODS}(?:class|struct|interface|enum|record)\s+([A-Za-z_]\w*)`), type: true },
      { re: new RegExp(String.raw`^\s*${MODS}(?!(?:return|await|throw|else|yield|new|var|case|goto|in|is|as)\b)[A-Za-z_][\w<>\[\],.? ]*?\s+([A-Za-z_]\w*)\s*(?:<[^>()]*>)?\((?!.*;\s*$.*=)`) },
      { re: new RegExp(String.raw`^\s+(?:(?:public|private|protected|internal|static|override|virtual|abstract)\s+)+[\w<>\[\],.?]+\s+([A-Za-z_]\w*)\s*(?:\{|=>|=|;|$)`), value: true },
    ],
  },
  {
    exts: ["go"],
    comment: /^\s*\/\//,
    defs: [{ re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/ }, { re: /^type\s+([A-Za-z_]\w*)\s/, type: true }],
  },
  {
    exts: ["rs"],
    comment: /^\s*\/\//,
    defs: [
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|const|unsafe)\s+)*fn\s+([A-Za-z_]\w*)/ },
      { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type)\s+([A-Za-z_]\w*)/, type: true },
    ],
  },
];
const KEYWORDS = new Set("if for while switch catch return function else try with typeof await yield new delete super throw case do foreach using lock".split(" "));
const TEST = /(^|\/)(tests?|__tests__|testing|spec|fixtures?)\/|\.(test|spec|unittest|e2e)\.\w+$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$|Tests?\.cs$/i;
const SKIP = ["node_modules", "dist", "build", "coverage", "vendor", "bin", "obj", "Library", "Temp", ".venv", "venv", "__pycache__"];

const languageOf = (file) => LANGUAGES.find((l) => l.exts.includes(file.slice(file.lastIndexOf(".") + 1).toLowerCase()));
const indent = (line) => line.length - line.trimStart().length;
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (name) => new RegExp(String.raw`(?<![\w$#])${literal(name)}(?![\w$])`);
const stem = (file) => file.replace(/(\.d)?\.\w+$/, "");

const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });

const top = git(["rev-parse", "--show-toplevel"], process.cwd());
if (top.error) fail("git is not on PATH");
const repo = top.status === 0;
const root = repo ? top.stdout.trim() : process.cwd();

function fail(message) {
  console.error(`callers: ${message}`);
  process.exit(2);
}

// Files that hold the name as a whole word. Outside a repository git searches the folder itself.
function mentioning(name) {
  const scope = repo ? ["--untracked"] : ["--no-index", "--exclude-standard"];
  const r = git(["-c", "core.quotepath=off", "grep", "--no-color", "--no-line-number", "--no-column", "-I", "-l", "-z", "-w", "-F", ...scope, "-e", name, "--", ".", ...SKIP.map((d) => `:(exclude,glob)**/${d}/**`)], root);
  // Exit status 1 is "no match".
  if (r.status !== 0 && r.status !== 1) fail(`git grep failed: ${r.stderr.trim()}`);
  return r.stdout.split("\0").filter(Boolean);
}

const texts = new Map();
function linesOf(file) {
  if (!texts.has(file)) {
    let text = "";
    try {
      text = readFileSync(`${root}/${file}`, "utf8");
    } catch {} // deleted since the search, or not a file
    texts.set(file, text.split(/\r?\n/));
  }
  return texts.get(file);
}

// What line `i` defines: { name, type, value }, or undefined.
function definition(lines, i, language) {
  const line = lines[i];
  if (line.length > 400 || language.comment.test(line)) return undefined;
  for (const { re, type, value, open } of language.defs) {
    const name = re.exec(line)?.[1];
    if (!name || KEYWORDS.has(name)) continue;
    if (open) {
      // A call split over lines looks the same until its closing line, which opens no body.
      let end = i + 1;
      while (end < lines.length && (!lines[end].trim() || indent(lines[end]) > indent(line))) end++;
      if (!/^\s*\).*\{\s*$/.test(lines[end] ?? "")) continue;
    }
    return { name, type, value };
  }
  return undefined;
}

// The function line `i` is in, as `Class.method` where there is a class.
function enclosing(lines, i, language) {
  const names = [];
  let depth = Infinity;
  for (let at = i; at >= 0 && depth > 0 && names.length < 2; at--) {
    const line = lines[at];
    // A closing line, or a brace on its own line, belongs to the statement above it.
    if (!line.trim() || indent(line) >= depth || (at !== i && /^\s*(?:[)\]}]|\{\s*$)/.test(line))) continue;
    depth = indent(line);
    const found = definition(lines, at, language);
    if (!found || found.value || (names.length && !found.type)) continue;
    names.unshift(found.name);
    if (found.type) break;
  }
  return names.join(".");
}

const importCache = new Map();
// Local name -> { from, name }: the module it comes from and its name there ("*" for the whole module).
function imports(file) {
  if (importCache.has(file)) return importCache.get(file);
  const found = new Map();
  const text = linesOf(file).join("\n");
  const list = (names, from, as) => {
    for (const part of names.split(",")) {
      const [name, local = name] = part.trim().replace(/^type\s+/, "").split(as).map((s) => s.trim());
      if (/^[\w$]+$/.test(name) && /^[\w$]+$/.test(local)) found.set(local, { from, name });
    }
  };
  const language = languageOf(file)?.link;
  if (language === "js") {
    for (const [, clause, from] of text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?([\w$*\s{},]+?)\s+from\s*["']([^"'\n]+)["']/g)) {
      const braces = /\{([^}]*)\}/.exec(clause);
      if (braces) list(braces[1], from, /\s+as\s+/);
      const rest = clause.replace(/\{[^}]*\}/, "");
      const whole = /\*\s+as\s+([\w$]+)/.exec(rest)?.[1];
      if (whole) found.set(whole, { from, name: "*" });
      const main = /^\s*([\w$]+)/.exec(rest)?.[1];
      if (main) found.set(main, { from, name: "default" });
    }
    for (const [, left, from, member] of text.matchAll(/(?:const|let|var)\s+(\{[^{}=]*\}|[\w$]+)\s*=\s*require\(\s*["']([^"'\n]+)["']\s*\)(?:\.([\w$]+))?/g)) {
      if (left[0] === "{") list(left.slice(1, -1), from, /\s*:\s*/);
      else found.set(left, { from, name: member ?? "*" });
    }
  } else if (language === "py") {
    for (const [, from, names] of text.matchAll(/^[ \t]*from\s+([\w.]+)\s+import\s+(\([^)]*\)|[^\n#]+)/gm)) list(names.replace(/[()]/g, "").replace(/#.*$/gm, ""), from, /\s+as\s+/);
    for (const [, names] of text.matchAll(/^[ \t]*import\s+([^\n#]+)/gm))
      for (const part of names.split(",")) {
        const [from, local = from] = part.trim().split(/\s+as\s+/);
        found.set(local, { from, name: "*" });
      }
  }
  importCache.set(file, found);
  return found;
}

// The file of `homes` (files that define `name`) that module `from` gives to `file`, through up to four re-exports.
function origin(file, from, name, homes, hops = 4) {
  const within = (path) => homes.find((h) => stem(h) === path || stem(h) === `${path}/index` || stem(h) === `${path}/__init__`);
  const ending = (path) => homes.find((h) => [path, `${path}/index`, `${path}/__init__`].some((p) => stem(h) === p || stem(h).endsWith(`/${p}`)));
  if (languageOf(file).link === "py") {
    const dots = /^\.*/.exec(from)[0].length;
    const path = from.slice(dots).replaceAll(".", "/");
    if (!dots) {
      const under = homes.filter((h) => `/${h}`.includes(`/${path}/`));
      return ending(path) ?? (under.length === 1 ? under[0] : undefined);
    }
    const base = posix.join(posix.dirname(file), "../".repeat(dots - 1), path).replace(/\/$/, "");
    return within(base) ?? homes.find((h) => h.startsWith(`${base}/`));
  }
  if (from[0] !== ".") return ending(from) ?? (/^[@~#]\//.test(from) ? ending(from.slice(2)) : undefined);
  const path = posix.join(posix.dirname(file), from).replace(/\/$/, "").replace(/\.[cm]?[jt]sx?$/, "");
  const home = within(path);
  if (home || hops === 0) return home;
  const barrel = [path, `${path}/index`].flatMap((p) => JS.map((e) => `${p}.${e}`)).find((p) => existsSync(`${root}/${p}`));
  if (!barrel) return undefined;
  const next = imports(barrel).get(name);
  if (next) return origin(barrel, next.from, next.name, homes, hops - 1);
  for (const [, star] of linesOf(barrel).join("\n").matchAll(/export\s*\*\s*from\s*["']([^"'\n]+)["']/g)) {
    const through = origin(barrel, star, name, homes, hops - 1);
    if (through) return through;
  }
  return undefined;
}

// Lines that bring a name in or pass it on, and use nothing.
const IMPORT_LINE = /^\s*(?:import\b|from\s+[\w.]+\s+import\b|export\b.*\bfrom\b|export\s*\{|export\s+default\s+[\w$]+\s*;?\s*$)|^\s*(?:module\.)?exports(?:\.([\w$]+)\s*=\s*\1|\s*=\s*[\w$]+)\s*;?\s*$|^\s*(?:const|let|var)\s+[\w${},:\s]+=\s*require\(/;

// Not uses: the name in a string, a comment at the line's end, or as an object key.
const bare = (line) => line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""').replace(/\s\/\/.*$/, "");
const key = (name) => new RegExp(String.raw`(^\s*|[{,]\s*)${literal(name)}\s*:(?!:)`, "g");

const own = { js: /^this$/, py: /^(?:self|cls)$/, other: /^(?:this|self|Self)$/ };

function report(name) {
  const files = mentioning(name);
  const code = files.filter(languageOf);
  const source = code.filter((f) => !TEST.test(f) && !/\.d\.[cm]?ts$/.test(f));
  const at = new Map(); // file -> lines that define the name
  for (const file of source) {
    const lines = linesOf(file);
    lines.forEach((line, i) => {
      if (line.includes(name) && definition(lines, i, languageOf(file))?.name === name) at.set(file, [...(at.get(file) ?? []), i]);
    });
  }
  const homes = [...at.keys()];
  // Class -> the file whose class of that name defines it, for `Class.method()`.
  const classes = new Map();
  for (const [file, lines] of at)
    for (const i of lines) {
      const path = enclosing(linesOf(file), i, languageOf(file)).split(".");
      if (path.length === 2) classes.set(path[0], classes.has(path[0]) ? undefined : file);
    }
  const tied = new Map(homes.map((f) => [f, []]));
  const loose = [];
  for (const file of source) {
    const language = languageOf(file);
    const lines = linesOf(file);
    const known = imports(file);
    const locals = new Set([name, ...[...known].filter(([, i]) => i.name === name).map(([local]) => local)]);
    let importing = false;
    let exporting = false;
    lines.forEach((line, i) => {
      if (/^\s*(?:import|export)\s+(?:type\s+)?\{[^}]*$|^\s*from\s+\S+\s+import\s+\([^)]*$|^\s*(?:const|let|var)\s+\{[^}=]*$/.test(line)) importing = true;
      if (/^\s*(?:module\.)?exports\s*=\s*\{|^\s*export\s+default\s+\{/.test(line)) exporting = true;
      const listed = exporting && /^\s*(?:(?:module\.)?exports\s*=\s*\{)?[\s\w$,]*\}?\s*;?\s*$/.test(line);
      if (exporting && /^\}|\}\s*;?\s*$/.test(line)) exporting = false;
      const skip = listed || importing || IMPORT_LINE.test(line) || language.comment.test(line) || at.get(file)?.includes(i);
      if (importing && /[})]/.test(line)) importing = false;
      const code = skip ? "" : language.link === "js" ? bare(line) : line;
      let found = false;
      let home;
      for (const local of locals) {
        const text = language.link === "js" ? code.replace(key(local), "$1").replace(new RegExp(String.raw`\bfunction\s*\*?\s+${literal(local)}\b`), "") : code;
        if (!word(local).test(text)) continue;
        found = true;
        // One line can hold both `options.name` and `name`.
        if (new RegExp(String.raw`(?<![\w$#.])${literal(local)}(?![\w$])`).test(text)) home ??= known.has(local) ? origin(file, known.get(local).from, name, homes) : at.has(file) ? file : undefined;
        for (const [, owner] of text.matchAll(new RegExp(String.raw`([\w$.]+)\??\.${literal(local)}(?![\w$])`, "g"))) {
          const module = known.get(owner);
          if (module) home ??= origin(file, module.name === "*" || language.link !== "py" ? module.from : `${module.from}${module.from.endsWith(".") ? "" : "."}${module.name}`, name, homes);
          else if (own[language.link ?? "other"].test(owner) && at.has(file)) home ??= file;
          else home ??= classes.get(owner.split(".").pop());
        }
        const inline = new RegExp(String.raw`require\(\s*["']([^"']+)["']\s*\)\.${literal(local)}(?![\w$])`).exec(line)?.[1];
        if (inline) home ??= origin(file, inline, name, homes);
      }
      if (!found) return;
      (tied.get(home) ?? loose).push({ file, line: i + 1, inside: enclosing(lines, i, language), text: line.trim().slice(0, WIDTH) });
    });
  }
  print(name, { at, tied, loose, tests: code.filter((f) => TEST.test(f)), other: files.filter((f) => !languageOf(f)), linked: homes.some((f) => languageOf(f).link) });
}

function places(uses, most) {
  const out = [];
  let file;
  for (const use of uses.slice(0, most)) {
    if (use.file !== file) out.push((file = use.file));
    out.push(`  ${use.line}${use.inside ? ` in ${use.inside}` : ""}: ${use.text}`);
  }
  const rest = uses.slice(most);
  if (rest.length) out.push(`… ${rest.length} more in ${[...new Set(rest.map((u) => u.file))].join(", ")}`);
  return out.join("\n");
}

const some = (files, most = 12) => files.slice(0, most).join(", ") + (files.length > most ? `, … ${files.length - most} more` : "");

function print(name, { at, tied, loose, tests, other, linked }) {
  const out = [`## ${name}`];
  if (!at.size) out.push("no definition found here: it may come from a package or be built at run time");
  const idle = [];
  for (const [file, lines] of at) {
    const where = lines.map((i) => `${file}:${i + 1}`).join(", ");
    const uses = tied.get(file);
    if (uses.length) out.push(`defined at ${where}; ${uses.length} uses tied to it:`, places(uses, LINKED));
    else idle.push(where);
  }
  if (idle.length) out.push(`${at.size > idle.length ? "also " : ""}defined at ${some(idle, 20)}${linked ? "; no use tied to it by an import" : ""}`);
  const any = [...tied.values()].some((u) => u.length);
  if (loose.length) out.push(`${loose.length} uses matched by name only${any ? " (a method on an object, or something else with this name)" : ""}:`, places(loose, any ? LOOSE : LINKED));
  if (!any && !loose.length) out.push("no uses outside tests");
  if (tests.length) out.push(`tests that name it: ${some(tests)}`);
  if (other.length) out.push(`other files that name it: ${some(other)}`);
  console.log(`${out.join("\n")}\n`);
}

const names = process.argv.slice(2).map((n) => n.replace(/\(\)$/, "").split(/\.|::/).pop());
if (!names.length || names.some((n) => !/^[\w$#]+$/.test(n))) fail("usage: callers.mjs <name>...");
for (const name of new Set(names)) report(name);
