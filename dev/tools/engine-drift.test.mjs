import { test } from "node:test";
import assert from "node:assert/strict";
import { breaks, compare, findings, itemsOf, normalize, paramsOf, parseValidate, partsOf, touches, validateErrors } from "./engine-drift.mjs";

const run = "C:\\Users\\me\\AppData\\Local\\Temp\\drift-1\\cli\\work";

test("a run's own paths, ids, dates, account and OS do not count as a change", () => {
  const a = normalize(`cwd ${run} or ${run.replace(/\\/g, "/")} session 0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7 on 2026-12-15`, [run]);
  assert.equal(a, "cwd <path> or <path> session <id> on <date>");
  assert.equal(normalize("Scratchpad directory: C:\\T\\claude\\s\\889101358736\\scratchpad, 2.1.346, 200000 tokens", ["C:\\T"]), "Scratchpad directory: <path>\\claude\\s\\<n>\\scratchpad, 2.1.346, 200000 tokens");
  assert.equal(normalize("The user's email address is me.x+1@mail.example.com. Use it.\n - OS Version: Windows 11 Home 10.0.26300\n - Shell: bash", []), "The user's email address is <email>. Use it.\n - OS Version: <os>\n - Shell: bash");
});

const shape = {
  system: [{ text: "You are Claude Code." }, { text: "# Memory\nkeep notes\n\nTail text." }],
  tools: [
    { name: "Bash", description: "Run a command.", input_schema: { type: "object" } },
    { name: "DeferredToolPlaceholder", description: "Placeholder.", input_schema: {}, defer_loading: true },
  ],
};
const records = [
  { section: "memory", text: "# Memory\nkeep notes" },
  { attachment: "instructions", text: "CLAUDE.md one" },
  { attachment: "instructions", text: "CLAUDE.md two" },
  { attachment: "instructions", text: "CLAUDE.md one" },
  { tool: "Bash", text: "Run a command.", deferred: false },
  { tool: "WebFetch", text: "Fetch a page.", deferred: true },
];

test("parts: each distinct text of a name once, numbered from the second; tools as described, with the schema of loaded ones", () => {
  const parts = partsOf(records, shape);
  assert.deepEqual(parts.attachments, [{ type: "instructions", text: "CLAUDE.md one" }, { type: "instructions#2", text: "CLAUDE.md two" }]);
  assert.deepEqual(parts.tools.map((t) => [t.name, t.deferred, !!t.schema]), [["Bash", false, true], ["WebFetch", true, false], ["DeferredToolPlaceholder", true, true]]);
});

test("items: sections, attachments and every tool, and the system text no section has", () => {
  const items = itemsOf(partsOf(records, shape), []);
  assert.deepEqual(Object.keys(items).sort(), ["attachment:instructions", "attachment:instructions#2", "section:memory", "system:rest", "tool:Bash", "tool:DeferredToolPlaceholder", "tool:WebFetch"]);
  assert.equal(items["tool:Bash"].chars, "Run a command.".length);
  assert.equal(items["tool:WebFetch"].deferred, true);
  assert.equal(items["tool:Bash"].deferred, undefined);
  assert.equal(items["system:rest"].chars, "You are Claude Code.\n\n\nTail text.".length);
  const schema = itemsOf(partsOf(records, { ...shape, tools: [{ ...shape.tools[0], input_schema: { type: "object", required: ["x"] } }] }), []);
  assert.notEqual(schema["tool:Bash"].hash, items["tool:Bash"].hash);
  const reworded = itemsOf(partsOf([...records.slice(0, 5), { tool: "WebFetch", text: "Fetch a URL.", deferred: true }], shape), []);
  assert.notEqual(reworded["tool:WebFetch"].hash, items["tool:WebFetch"].hash);
});

test("compare names what was added, removed and changed", () => {
  const pinned = { "tool:A": { chars: 1, hash: "a" }, "tool:B": { chars: 1, hash: "b" }, "tool:C": { chars: 1, hash: "c" } };
  const now = { "tool:A": { chars: 1, hash: "a" }, "tool:B": { chars: 2, hash: "b2" }, "tool:D": { chars: 1, hash: "d" } };
  assert.deepEqual(compare(pinned, now), { added: ["tool:D"], removed: ["tool:C"], changed: ["tool:B"] });
  assert.deepEqual(compare(pinned, { ...now, "tool:B": { chars: 1, hash: "b", deferred: true } }).changed, ["tool:B"]);
});

test("empstack's own touch points are marked", () => {
  assert.equal(touches("tool:Artifact"), true);
  assert.equal(touches("tool:SendUserFile"), true);
  assert.equal(touches("tool:Bash"), false);
  assert.equal(touches("section:memory"), false);
  assert.equal(touches("attachment:skill_listing"), true);
  assert.equal(touches("attachment:skill_listing#2"), true);
  assert.equal(touches("attachment:mcp_instructions_delta"), true);
  assert.equal(touches("attachment:todo_reminder"), false);
});

test("the validator's type errors come out per file, line numbers kept apart, each as its first sentence", () => {
  const text = [
    "Validating hooks: C:\\x\\plugin\\hooks\\hooks.json",
    "",
    "  ❯ ./module.tsx hooks: tool.describe{tool=?}",
    "",
    "Validating hooks: C:\\x\\plugin\\hooks\\compaction.ts",
    "",
    "⚠ Found 1 warning:",
    "",
    "  ❯ line 91, column 33: error TS2339: Property 'isInteractive' does not exist on type 'SessionInfo'.",
    "",
    "Validating hooks: /x/plugin/hooks/io.ts",
    "",
    "  ❯ line 67, column 33: error TS2304: Cannot find name 'setTimeout'.",
    "  ❯ line 5, column 28: error TS7016: Could not find a declaration file for module './lib/entry.mjs'. 'C:/Users/me/src/plugin/hooks/lib/entry.mjs' implicitly has an 'any' type.",
    "  ❯ line 6, column 28: error TS7016: Could not find a declaration file for module './lib/a.mjs'. '/home/me/src/plugin/hooks/lib/a.mjs' implicitly has an 'any' type.",
    "  ❯ line 7, column 28: error TS7016: Could not find a declaration file for module './lib/b.mjs'. 'C:\\Users\\me\\src\\plugin\\hooks\\lib\\b.mjs' implicitly has an 'any' type.",
  ].join("\r\n");
  const declared = (m) => `Could not find a declaration file for module './lib/${m}.mjs'.`;
  assert.deepEqual(parseValidate(text), [
    { file: "compaction.ts", line: 91, code: "TS2339", message: "Property 'isInteractive' does not exist on type 'SessionInfo'." },
    { file: "io.ts", line: 67, code: "TS2304", message: "Cannot find name 'setTimeout'." },
    { file: "io.ts", line: 5, code: "TS7016", message: declared("entry") },
    { file: "io.ts", line: 6, code: "TS7016", message: declared("a") },
    { file: "io.ts", line: 7, code: "TS7016", message: declared("b") },
  ]);
});

test("a long type in an error is left out, so a declaration that grew is not a new error, and the misspelled name stays", () => {
  const message = (text) => parseValidate(`Validating hooks: /x/hooks/sidebar.tsx\n  ❯ line 1, column 1: error TS7053: ${text}`)[0].message;
  const long = (more) => `'"idleMin" | "pruningSessions" | ${more}"session" | "autocompact" | "subagent" | "retention"'`;
  const index = (more) => message(`Element implicitly has an 'any' type because expression of type ${long(more)} can't be used to index type 'Record<"session" | "autocompact" | "subagent" | "retention", string>'. Property 'idleMin' does not exist on type 'X'.`);
  assert.equal(index(""), "Element implicitly has an 'any' type because expression of type '…' can't be used to index type '…'.");
  assert.equal(index('"reader" | '), index(""));
  assert.equal(message(`Property 'currentFolder' does not exist on type '{ readonly cwd: () => Promise<string>; readonly info: () => Promise<SessionInfo>; ... 9 more ...; }'.`), "Property 'currentFolder' does not exist on type '…'.");
});

test("type errors are read whatever mark a terminal prints before them, and one that cannot be read is no clean result", () => {
  const output = (mark) => ({ status: 0, stdout: `Validating hooks: /x/plugin/hooks/io.ts\n\n${mark}line 67, column 33: error TS2304: Cannot find name 'setTimeout'.\n`, stderr: "" });
  for (const mark of ["  ❯ ", "  > ", "  "]) assert.equal(validateErrors(output(mark)).length, 1, JSON.stringify(mark));
  assert.throws(() => validateErrors(output("  at the ")), /1 type error.* 0 of them/);
});

test("a validator run that did not check the hooks is an error, not a clean result", () => {
  assert.throws(() => validateErrors({ status: 1, stdout: "error: unknown command 'validate'", stderr: "" }), /checked no hooks/);
  assert.throws(() => validateErrors({ error: new Error("spawn ENOENT"), status: null, stdout: "", stderr: "" }), /ENOENT/);
  assert.deepEqual(validateErrors({ status: 0, stdout: "Validating hooks: /x/plugin/hooks/io.ts\n\n✔ Validation passed", stderr: "" }), []);
});

test("findings: a new version, each changed item with empstack's marked, and type errors the known list does not excuse", () => {
  const pin = { version: "2.1.346", entrypoints: { cli: { tokens: 100, items: { "tool:Bash": { chars: 10, hash: "a" }, "tool:Artifact": { chars: 5, hash: "b" } } } } };
  const now = { version: "2.1.350", entrypoints: { cli: { tokens: 120, items: { "tool:Bash": { chars: 10, hash: "a" }, "tool:Artifact": { chars: 7, hash: "c" } } } } };
  const errors = [{ file: "io.ts", line: 67, code: "TS2304", message: "Cannot find name 'setTimeout'." }, { file: "compaction.ts", line: 91, code: "TS2339", message: "gone" }];
  const lines = findings(pin, now, errors, ["io.ts TS2304 Cannot find name 'setTimeout'."]);
  assert.deepEqual(lines, [
    "version: 2.1.346 → 2.1.350",
    "cli changed: tool:Artifact 5 → 7 chars  ← empstack",
    "types: compaction.ts:91 TS2339 gone",
  ]);
  assert.deepEqual(findings(pin, { ...pin }, [], []), []);
  assert.deepEqual(findings(undefined, now, [], []), ["no record: run with --write once to start one"]);
});

test("a tool's parameters are kept by name, need and type", () => {
  const schema = { properties: { path: { type: "string" }, edits: { type: "array" }, value: { anyOf: [{ type: "string" }, { type: "null" }] }, mode: { enum: ["a"] } }, required: ["path"] };
  assert.equal(paramsOf(schema), "edits:array mode:any path*:string value:string|null");
  assert.equal(paramsOf({ type: "object" }), "");
});

test("without a sign-in, a break is a tool or parameter that is gone, retyped or newly required, not a new one", () => {
  const record = { version: "2.1.353", overlay: 1000, tools: { Bash: "command*:string timeout:number", Read: "file_path*:string", Glob: "pattern*:string" } };
  const now = { version: "2.1.358", overlay: 990, tools: { Bash: "command*:string timeout:number shell:string", Read: "file_path*:string", Glob: "pattern*:string", New: "x*:string" } };
  assert.deepEqual(breaks(record, now), []);
  assert.deepEqual(breaks(record, { ...now, tools: { Bash: "cmd*:string timeout*:number", Read: "file_path*:array" } }), [
    "tool gone: Glob",
    "tool Bash: command*:string is gone",
    "tool Bash: timeout:number is now timeout*:number",
    "tool Bash: cmd*:string is new and required",
    "tool Read: file_path*:string is now file_path*:array",
  ]);
  assert.match(breaks(record, { ...now, overlay: 600 })[0], /^system prompt overlay: 600 tokens off, under 700/);
  assert.deepEqual(breaks(undefined, now), ["no record: run with --offline --write once to start one"]);
});
