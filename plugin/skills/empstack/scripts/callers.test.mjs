// callers.mjs on scratch folders whose path holds a space and Korean letters.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A git hook names the real repository in these, and git takes them over the current folder.
for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete process.env[name];

const script = join(dirname(fileURLToPath(import.meta.url)), "callers.mjs");
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

function folder(files, { git = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "callers 한글 "));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  if (git) execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

function callers(dir, ...names) {
  const r = spawnSync(process.execPath, [script, ...names], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// The part of the answer tied to one definition, up to the next heading.
const tiedTo = (out, where) => out.split(/\n(?=\S*(?:defined at|\d+ uses matched|tests that|other files|no ))/).find((part) => part.includes(`defined at ${where}`)) ?? "";

test("an import ties a use to its definition, and a method with the same name is listed apart", () => {
  const dir = folder({
    "src/util.js": "export function destroy(s) {\n  s.end()\n}\n",
    "src/a.js": "import { destroy } from './util.js'\nexport class Pool {\n  close() {\n    destroy(this.s)\n  }\n}\n",
    "src/b.js": "import * as util from './util.js'\nexport const stop = (s) => {\n  util.destroy(s)\n}\n",
    "src/c.js": "export function end(socket) {\n  socket.destroy()\n}\n",
  });
  const out = callers(dir, "destroy");
  const tied = tiedTo(out, "src/util.js:1");
  assert.match(tied, /2 uses tied/);
  assert.match(tied, /src\/a\.js\n {2}4 in Pool\.close: destroy\(this\.s\)/);
  assert.match(tied, /src\/b\.js\n {2}3 in stop: util\.destroy\(s\)/);
  assert.doesNotMatch(tied, /socket/);
  assert.match(out, /1 uses matched by name only[^\n]*\nsrc\/c\.js\n {2}2 in end: socket\.destroy\(\)/);
});

test("a use under another name, through a barrel, and through require is found", () => {
  const dir = folder({
    "lib/core.ts": "export const parse = (s: string) => {\n  return s\n}\n",
    "lib/index.ts": "export * from './core'\n",
    "lib/named.ts": "export { parse } from './core'\n",
    "app/a.ts": "import { parse as read } from '../lib'\nfunction load() {\n  return read('x')\n}\n",
    "app/b.ts": "import {\n  parse,\n} from '../lib/named'\nexport function boot() {\n  return parse('y')\n}\n",
    "app/c.cjs": "const { parse } = require('../lib/core')\nconst lazy = () => require('../lib/core').parse('w')\nmodule.exports.go = function () {\n  return parse('z')\n}\n",
  });
  const tied = tiedTo(callers(dir, "parse"), "lib/core.ts:1");
  assert.match(tied, /4 uses tied/);
  assert.match(tied, /3 in load: return read\('x'\)/);
  assert.match(tied, /5 in boot: return parse\('y'\)/);
  assert.match(tied, /2 in lazy: /);
  assert.match(tied, /4 in go: return parse\('z'\)/);
});

test("two definitions of one name keep their own uses", () => {
  const dir = folder({
    "a/one.mjs": "export function run() {}\nexport function first() {\n  run()\n}\n",
    "b/two.mjs": "export function run() {}\n",
    "b/use.mjs": "import { run } from './two.mjs'\nrun()\n",
  });
  const out = callers(dir, "run");
  assert.match(tiedTo(out, "a/one.mjs:1"), /1 uses tied[^\n]*\na\/one\.mjs\n {2}3 in first: run\(\)/);
  assert.match(tiedTo(out, "b/two.mjs:1"), /1 uses tied[^\n]*\nb\/use\.mjs\n {2}2: run\(\)/);
});

test("Python: from-import, module import, relative import and self", () => {
  const dir = folder({
    "pkg/__init__.py": "",
    "pkg/store.py": "class Store:\n    def save(self):\n        self.flush_all()\n\n    def flush_all(self):\n        pass\n\n\ndef open_store():\n    return Store()\n",
    "pkg/cli.py": "from .store import open_store as start\n\n\ndef main():\n    return start()\n",
    "tool.py": "import pkg.store as st\nfrom pkg import store\n\n\ndef go():\n    st.open_store()\n    store.open_store()\n",
  });
  const tied = tiedTo(callers(dir, "open_store"), "pkg/store.py:9");
  assert.match(tied, /3 uses tied/);
  assert.match(tied, /5 in main: return start\(\)/);
  assert.match(tied, /6 in go: st\.open_store\(\)/);
  assert.match(tied, /7 in go: store\.open_store\(\)/);
  assert.match(tiedTo(callers(dir, "Store.flush_all"), "pkg/store.py:5"), /3 in Store\.save: self\.flush_all\(\)/);
});

test("C#: a static call is tied by its class, and a call on an object is matched by name", () => {
  const dir = folder({
    "Core/Cards.cs": "namespace Game\n{\n    public static class Cards\n    {\n        public static int Cost(int n)\n        {\n            return n;\n        }\n    }\n}\n",
    "Ui/Panel.cs": "namespace Game\n{\n    public class Panel\n    {\n        void Draw()\n        {\n            var c = Cards.Cost(1);\n            other.Cost(2);\n        }\n    }\n}\n",
  });
  const out = callers(dir, "Cost");
  assert.match(tiedTo(out, "Core/Cards.cs:5"), /1 uses tied[^\n]*\nUi\/Panel\.cs\n {2}7 in Panel\.Draw: var c = Cards\.Cost\(1\);/);
  assert.match(out, /1 uses matched by name only[^\n]*\nUi\/Panel\.cs\n {2}8 in Panel\.Draw/);
});

test("Go and Rust uses are matched by name", () => {
  const dir = folder({
    "a.go": "package a\n\nfunc Load() int {\n\treturn 1\n}\n\nfunc Boot() {\n\tLoad()\n}\n",
    "b.rs": "pub fn fetch() {}\n\nfn start() {\n    fetch();\n}\n",
  });
  assert.match(callers(dir, "Load"), /8 in Boot: Load\(\)/);
  assert.match(callers(dir, "fetch"), /4 in start: fetch\(\);/);
});

test("tests and files that are not code are named, and comments and exports are not uses", () => {
  const dir = folder({
    "src/x.js": "// total is used everywhere\nfunction total() {}\nmodule.exports.total = total;\n",
    "test/x.test.js": "require('../src/x').total()\n",
    "views/cart.html": "<b>{{ total }}</b>\n",
  });
  const out = callers(dir, "total");
  assert.match(out, /no uses outside tests/);
  assert.match(out, /tests that name it: test\/x\.test\.js/);
  assert.match(out, /other files that name it: views\/cart\.html/);
});

test("a folder that is no git repository is searched too, without node_modules", () => {
  const dir = folder({ "m.js": "function keep() {}\nkeep()\n", "node_modules/p/i.js": "keep()\n" }, { git: false });
  const out = callers(dir, "keep");
  assert.match(out, /2: keep\(\)/);
  assert.doesNotMatch(out, /node_modules/);
});

test("a call split over lines is not taken for a definition", () => {
  const dir = folder({ "s.js": "function send(a) {}\nfunction go() {\n  send(\n    1,\n  )\n}\n" });
  const out = callers(dir, "send");
  assert.match(out, /defined at s\.js:1; 1 uses tied/);
  assert.match(out, /3 in go: send\(/);
});

test("git's own grep settings do not change the answer", () => {
  const dir = folder({ "s.js": "function send(a) {}\nsend()\n" });
  for (const [key, value] of [["color.grep", "always"], ["grep.lineNumber", "true"], ["grep.column", "true"], ["grep.fullName", "true"]]) execFileSync("git", ["config", key, value], { cwd: dir });
  assert.match(callers(dir, "send"), /2: send\(\)/);
  mkdirSync(join(dir, "sub"));
  assert.match(callers(join(dir, "sub"), "send"), /s\.js\n {2}2: send\(\)/);
});

test("a name nothing holds, and a call with no name, say so", () => {
  const dir = folder({ "s.js": "let a\n" });
  assert.match(callers(dir, "missing"), /no definition found here[^\n]*\nno uses outside tests/);
  const r = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});
