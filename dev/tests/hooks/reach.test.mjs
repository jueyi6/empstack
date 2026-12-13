import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { call, lab } from "./run.mjs";
import { heldPaths, holdsPath, unvisitedUses } from "../../../plugin/hooks/lib/reach.mjs";

const HEAD = "[empstack finish check]";
const INTRO = "Your edits changed these names, and this turn never opened these files that use them:";
const CLOSE = "Check each one, or say in your reply why it is unaffected.";
const typed = (text, promptId) => ({ type: "user", ...(promptId && { promptId }), message: { role: "user", content: text } });
const peer = (promptId) => ({
  type: "user",
  isMeta: true,
  origin: { kind: "peer" },
  promptId,
  message: { role: "user", content: "Another Claude session sent a message: carry on." },
});
const result = (use, content, is_error, toolUseResult) => ({
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.message.content[0].id, content, is_error }] },
  ...(toolUseResult && { toolUseResult }),
});
// A tool call and its result, as two transcript lines. `toolUseResult` is what
// Claude Code records beside the result, such as the text a Write replaced.
const ran = (name, input, content = "ok", isError = false, toolUseResult) => {
  const use = call(name, input);
  return [use, result(use, content, isError, toolUseResult)];
};
const todo = call("TodoWrite", { todos: [{ content: "step 1", status: "pending", activeForm: "x" }] });

function writeFiles(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
}

const LIB = 'export function greet(name) {\n  return "hi " + name;\n}\n\nexport const shared = 1;\nexport const limit = 5;\n';

function repo(files = {}, prefix = "empstack-reach-repo-") {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "core.autocrlf", "false");
  const many = {};
  for (let i = 0; i < 16; i++) many[`wide/w${String(i).padStart(2, "0")}.mjs`] = 'import { shared } from "../lib.mjs";\n';
  for (let i = 0; i < 10; i++) many[`more/m${i}.mjs`] = 'import { limit } from "../lib.mjs";\n';
  writeFiles(root, { "lib.mjs": LIB, "src/app.mjs": 'import { greet } from "../lib.mjs";\ngreet("x");\n', ...many, ...files });
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return root;
}

const rename = (root) => ran("Edit", { file_path: join(root, "lib.mjs"), old_string: "export function greet(name) {", new_string: "export function welcome(name) {" });
const listed = (...rows) => [HEAD, [INTRO, ...rows, CLOSE].join("\n")].join("\n\n");

test("reach: a renamed function with an unopened caller is listed", () => {
  const root = repo();
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  assert.equal(stop([typed("Rename greet."), rename(root)]), listed("- src/app.mjs: greet"));
  const multi = ran("MultiEdit", {
    file_path: join(root, "lib.mjs"),
    edits: [{ old_string: "hi", new_string: "hello" }, { old_string: "export function greet(name) {", new_string: "export function greet(name, loud) {" }],
  });
  prompt("Do it.", "p2");
  assert.equal(stop([typed("Add a parameter."), multi]), listed("- src/app.mjs: greet"));
});

test("reach: a JavaScript name its file does not export is private, so same-named code elsewhere is not listed", () => {
  const root = repo({
    "helpers.mjs": "function helper(x) {\n  return x;\n}\nexport const used = helper(1);\n",
    "other.mjs": "function helper() {}\nhelper();\n",
    "cjs.cjs": "function shout(s) {\n  return s;\n}\nmodule.exports = { shout };\n",
    "use.cjs": 'const { shout } = require("./cjs.cjs");\nshout("a");\n',
  });
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const local = ran("Edit", { file_path: join(root, "helpers.mjs"), old_string: "function helper(x) {", new_string: "function helper(x, y) {" });
  assert.equal(stop([typed("Change helper."), local]), undefined);
  prompt("Do it.", "p2");
  const cjs = ran("Edit", { file_path: join(root, "cjs.cjs"), old_string: "function shout(s) {", new_string: "function shout(s, loud) {" });
  assert.equal(stop([typed("Change shout."), cjs]), listed("- use.cjs: shout"));
});

test("reach: a name renamed in its export list in the same cycle still counts as exported", () => {
  const root = repo({
    "names.mjs": "function salute(n) {\n  return n;\n}\nexport { salute };\n",
    "call.mjs": 'import { salute } from "./names.mjs";\nsalute(1);\n',
    "cjs.cjs": "function shout(s) {\n  return s;\n}\nmodule.exports = { shout };\n",
    "use.cjs": 'const { shout } = require("./cjs.cjs");\nshout("a");\n',
  });
  // The file on disk is what both Edits left.
  const renamed = (file, after, ...pairs) => {
    writeFileSync(join(root, file), after);
    return pairs.map(([old_string, new_string]) => ran("Edit", { file_path: join(root, file), old_string, new_string }));
  };
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const esm = renamed("names.mjs", "function hail(n) {\n  return n;\n}\nexport { hail };\n", ["function salute(n) {", "function hail(n) {"], ["export { salute };", "export { hail };"]);
  assert.equal(stop([typed("Rename salute."), ...esm]), listed("- call.mjs: salute"));
  prompt("Do it.", "p2");
  const cjs = renamed("cjs.cjs", "function yell(s) {\n  return s;\n}\nmodule.exports = { yell };\n", ["function shout(s) {", "function yell(s) {"], ["module.exports = { shout };", "module.exports = { yell };"]);
  assert.equal(stop([typed("Rename shout."), ...cjs]), listed("- use.cjs: shout"));
});

test("reach: a caller already read, or shown in a Grep or Bash result, is not listed", () => {
  const root = repo();
  const caller = join(root, "src", "app.mjs");
  const cases = {
    read: ran("Read", { file_path: caller }, '1\timport { greet } from "../lib.mjs";'),
    grep: ran("Grep", { pattern: "greet", path: root }, "src/app.mjs:2:greet(\"x\");"),
    bash: ran("Bash", { command: "grep -rn greet ." }, 'src\\app.mjs:2:greet("x");'),
    // Git Bash on Windows writes C:\x as /c/x.
    gitBash: ran("Bash", { command: `cat "${caller.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)}"` }, "import"),
  };
  for (const [name, seen] of Object.entries(cases)) {
    const { prompt, stop } = lab();
    prompt("Do it.", "p1");
    assert.equal(stop([typed("Rename greet."), seen, rename(root)]), undefined, name);
  }
});

test("reach: a caller is listed when only a longer path ending in its own was read", () => {
  const root = repo({ "other/src/app.mjs": 'import { greet } from "../../lib.mjs";\ngreet("y");\n' });
  const cases = {
    absolute: [ran("Read", { file_path: join(root, "other", "src", "app.mjs") }, "1\timport"), listed("- src/app.mjs: greet")],
    relative: [ran("Bash", { command: "cat other/src/app.mjs" }, "import"), listed("- src/app.mjs: greet")],
    "./": [ran("Bash", { command: "cat ./src/app.mjs other/src/app.mjs" }), undefined],
  };
  for (const [name, [seen, expected]] of Object.entries(cases)) {
    const { prompt, stop } = lab();
    prompt("Do it.", "p1");
    assert.equal(stop([typed("Rename greet."), seen, rename(root)]), expected, name);
  }
});

test("reach: on Windows a caller read with other letter case is not listed", { skip: process.platform !== "win32" && "Windows paths only" }, () => {
  const root = repo();
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  assert.equal(stop([typed("Rename greet."), ran("Read", { file_path: join(root, "SRC", "App.mjs") }, "1\timport"), rename(root)]), undefined);
});

test("reach: a path with spaces and Korean letters counts as seen only when named whole", () => {
  const root = repo({ "화면 모음/my app.mjs": 'import { greet } from "../lib.mjs";\ngreet("z");\n' }, "empstack reach 클로드 ");
  const caller = join(root, "화면 모음", "my app.mjs");
  const gitBash = caller.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const one = listed("- src/app.mjs: greet");
  const both = listed("- src/app.mjs: greet", "- 화면 모음/my app.mjs: greet");
  const cases = {
    absolute: [ran("Read", { file_path: caller }, "1\timport"), one],
    relative: [ran("Bash", { command: 'cat "화면 모음/my app.mjs"' }, "import"), one],
    "./": [ran("Bash", { command: 'cat "./화면 모음/my app.mjs"' }, "import"), one],
    gitBash: [ran("Bash", { command: `cat "${gitBash}"` }, "import"), one],
    longer: [ran("Bash", { command: 'cat "other/화면 모음/my app.mjs"' }, "import"), both],
    suffix: [ran("Bash", { command: 'cat "화면 모음/my app.mjs.bak"' }, "import"), both],
    folder: [ran("Bash", { command: 'ls "화면 모음"' }, "my app.mjs"), both],
  };
  for (const [name, [seen, expected]] of Object.entries(cases)) {
    const { prompt, stop } = lab();
    prompt("Do it.", "p1");
    assert.equal(stop([typed("Rename greet."), seen, rename(root)]), expected, name);
  }
});

test("reach: heldPaths finds the same paths as holdsPath on each one", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const paths = [
    "src/app.mjs", "app.mjs", "other/src/app.mjs", "화면 모음/my app.mjs", "my app.mjs", "a b/c d.py", "ab", "x",
    "c:/users/u/한글폴더/repo/src/app.mjs", "/c/users/u/한글폴더/repo/src/app.mjs", "lib/a.mjs.mjs", "logs/0000",
  ];
  const glue = [" ", "\n", "\r\n", "\t", "/", "./", ".", "-", "_", "~", "x", "0", "가", '"', ":", "(", "other/", ".bak", "src/", "모음/", "app", ".mjs", "\u2028"];
  for (let i = 0; i < 5000; i++) {
    const text = Array.from({ length: 1 + Math.floor(random() * 7) }, () => (random() < 0.4 ? pick(paths) : pick(glue))).join("");
    assert.deepEqual([...heldPaths(text, paths)].sort(), paths.filter((p) => holdsPath(text, p)).sort(), JSON.stringify(text));
  }
});

test("reach: a body-only change, a failed Edit, or an edit before the last prompt lists nothing", () => {
  const root = repo();
  const file = join(root, "lib.mjs");
  const body = ran("Edit", { file_path: file, old_string: 'return "hi " + name;', new_string: 'return "hello " + name;' });
  const failed = ran("Edit", { file_path: file, old_string: "export function greet(name) {", new_string: "export function welcome(name) {" }, "String not found", true);
  for (const [name, lines] of Object.entries({ body: [body], failed: [failed], earlier: [rename(root), typed("Next.")] })) {
    const { prompt, stop } = lab();
    prompt("Do it.", "p1");
    assert.equal(stop([typed("Go."), ...lines]), undefined, name);
  }
});

test("reach: a Write is compared with the text it replaced, and a new file lists nothing", () => {
  const root = repo();
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const content = LIB.replace("greet", "welcome");
  const write = ran("Write", { file_path: join(root, "lib.mjs"), content }, "ok", false, { type: "update", originalFile: LIB });
  assert.equal(stop([typed("Rename greet."), write]), listed("- src/app.mjs: greet"));
  const unknown = ran("Write", { file_path: join(root, "lib.mjs"), content });
  const fresh = ran("Write", { file_path: join(root, "new.mjs"), content: "export function greet() {}\n" }, "ok", false, { type: "create", originalFile: null });
  prompt("Do it.", "p2");
  assert.equal(stop([typed("Add a file."), unknown, fresh]), undefined);
});

test("reach: a widely used name gets a count, a long list is cut at 8 files", () => {
  const root = repo();
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const edit = ran("Edit", {
    file_path: join(root, "lib.mjs"),
    old_string: "export const shared = 1;\nexport const limit = 5;",
    new_string: "export const shared = 2;\nexport const limit = 6;",
  });
  const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `- more/m${i}.mjs: limit`);
  assert.equal(stop([typed("Bump."), edit]), listed(...rows, "...and 2 more files.", "`shared` is used in 16 files."));
});

test("reach: once per cycle, again in the next cycle, and in the same continue as the plan check", () => {
  const root = repo();
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const lines = [typed("Rename greet."), todo, rename(root)];
  const first = stop(lines);
  assert.match(first, /Your plan still has open items/);
  assert.ok(first.endsWith(listed("- src/app.mjs: greet").slice(HEAD.length)));
  assert.doesNotMatch(stop(lines), /Your edits changed/);
  prompt("Do it.", "p2");
  assert.match(stop(lines), /Your edits changed/);
});

test("reach: runs at every workflow tier, whatever model answered or the switch says", () => {
  const root = repo();
  const said = (model) => ({ type: "assistant", message: { model, content: [{ type: "text", text: "Done." }] } });
  const board = (text) => {
    const file = join(mkdtempSync(join(tmpdir(), "empstack-reach-board-")), "switches.md");
    writeFileSync(file, text);
    return { EMPSTACK_SWITCHES_FILE: file };
  };
  const run = (env, model) => {
    const { prompt, stop } = lab(undefined, env);
    prompt("Do it.", "p1");
    return stop([typed("Rename greet."), todo, rename(root), said(model), said("<synthetic>")]);
  };
  assert.match(run({}, "claude-opus-5-5"), /Your edits changed/);
  assert.match(run(board("workflow: lite\n"), "claude-fable-5-2"), /Your edits changed/);
});

test("reach: a name is looked up only in files of its own language", () => {
  const root = repo({
    "entry.mjs": "export const ENTRY = 1;\n",
    "trace.py": "ENTRY = 1\nprint(ENTRY)\n",
    "use.ts": 'import { ENTRY } from "./entry.mjs";\n',
  });
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  const edit = ran("Edit", { file_path: join(root, "entry.mjs"), old_string: "export const ENTRY = 1;", new_string: "export const ENTRY = 2;" });
  assert.equal(stop([typed("Bump ENTRY."), edit]), listed("- use.ts: ENTRY"));
});

test("reach: a message from another session opens a cycle, and only that cycle's edits are checked", () => {
  const root = repo();
  const { prompt, stop } = lab();
  const first = [typed("Rename greet.", "p1"), rename(root)];
  prompt("Do it.", "p1");
  assert.equal(stop(first), listed("- src/app.mjs: greet"));
  prompt("Do it.", "p2");
  assert.equal(stop([...first, peer("p2")]), undefined);
  prompt("Do it.", "p3");
  assert.equal(stop([...first, peer("p2"), peer("p3"), rename(root)]), listed("- src/app.mjs: greet"));
});

test("reach: a subagent's whole transcript is checked, once", () => {
  const root = repo();
  const { prompt, subStop } = lab();
  prompt("Do it.", "p1");
  const lines = [typed("Rename greet."), rename(root), typed("A later message.")];
  assert.equal(subStop(lines), listed("- src/app.mjs: greet"));
  assert.equal(subStop(lines), undefined);
  assert.equal(subStop(lines, { agent_id: "a-other" }), listed("- src/app.mjs: greet"));
});

test("reach: edits outside any git repo list nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-reach-plain-"));
  writeFiles(dir, { "lib.mjs": LIB, "app.mjs": "greet();\n" });
  const { prompt, stop } = lab();
  prompt("Do it.", "p1");
  assert.equal(stop([typed("Rename greet."), rename(dir)]), undefined);
});

test("reach: definition forms across languages, and lines that are not definitions", async () => {
  const root = repo({
    "a.py": "class Widget:\n    def render(self):\n        pass\n",
    "b.go": "package b\n\ntype Server struct{}\n\nfunc (s *Server) Serve() {}\n",
    "c.rs": "pub struct Engine;\npub(crate) fn start_engine() {}\nconst MAX_SIZE: u32 = 1;\n",
    "d.ts": "export interface Shape {}\nexport type Point = { x: number };\nclass Box {\n  async resize(w: number): Promise<void> {\n  }\n}\n",
    "uses.py": "Widget render while\n",
    "uses.go": "Server Serve\n",
    "uses.rs": "Engine start_engine MAX_SIZE\n",
    "uses.ts": "Shape Point resize while\n",
  });
  const edit = (file, before, after) => ran("Edit", { file_path: join(root, file), old_string: before, new_string: after });
  const lines = [
    edit("a.py", "class Widget:\n    def render(self):", "class Gadget:\n    def draw(self):"),
    edit("b.go", "type Server struct{}\n\nfunc (s *Server) Serve() {}", "type Host struct{}\n\nfunc (s *Host) Run() {}"),
    edit("c.rs", "pub struct Engine;\npub(crate) fn start_engine() {}\nconst MAX_SIZE: u32 = 1;", "pub struct Motor;\npub(crate) fn go() {}\nconst MAX_SIZE: u32 = 2;"),
    edit("d.ts", "export interface Shape {}\nexport type Point = { x: number };", "export interface Form {}\nexport type Spot = { x: number };"),
    edit("d.ts", "  async resize(w: number): Promise<void> {\n  }", "  async scale(w: number): Promise<void> {\n  }"),
    edit("d.ts", "  while (x) {\n  }", "  for (;;) {\n  }"),
  ].flat();
  assert.deepEqual(await unvisitedUses(lines, nodeIo()), {
    files: [
      { file: "uses.go", names: ["Server", "Serve"] },
      { file: "uses.py", names: ["Widget", "render"] },
      { file: "uses.rs", names: ["Engine", "start_engine", "MAX_SIZE"] },
      { file: "uses.ts", names: ["Shape", "Point", "resize"] },
    ],
    wide: [],
  });
});

test("reach: a Python dunder method is not a name other files use", async () => {
  const root = repo({
    "a.py": "class Box:\n    def __init__(self, items):\n        pass\n    def __repr__(self):\n        pass\n    def pack(self):\n        pass\n",
    "b.py": "class Crate:\n    def __init__(self):\n        pass\n    def __repr__(self):\n        pass\n    def pack(self):\n        pass\n",
  });
  const lines = ran("Edit", {
    file_path: join(root, "a.py"),
    old_string: "def __init__(self, items):\n        pass\n    def __repr__(self):",
    new_string: "def __init__(self, items, size):\n        pass\n    def __repr__(self, deep):",
  });
  assert.deepEqual(await unvisitedUses(lines, nodeIo()), { files: [], wide: [] });
});

test("reach: the user's git grep settings do not change what is listed", async () => {
  const root = repo();
  for (const [k, v] of [["grep.lineNumber", "true"], ["grep.column", "true"], ["color.grep", "always"], ["grep.fullName", "true"]])
    execFileSync("git", ["-C", root, "config", k, v]);
  assert.deepEqual(await unvisitedUses(rename(root), nodeIo()), { files: [{ file: "src/app.mjs", names: ["greet"] }], wide: [] });
});
