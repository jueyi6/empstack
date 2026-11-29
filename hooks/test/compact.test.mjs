import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { events, runGuard } from "./run.mjs";
import { digestPath } from "../handlers/compact.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const rootSlash = root.replace(/\\/g, "/").replace(/\/$/, "");
const entryOutput = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const entryContext = JSON.parse(entryOutput).hookSpecificOutput.additionalContext;

let callId = 0;
const call = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${++callId}`, name, input }] } });
const boundary = { type: "system", subtype: "compact_boundary", content: "Conversation compacted" };
const skill = (name) => call("Skill", { skill: name });
const readSkill = (name) => call("Read", { file_path: join(root, "skills", name, "SKILL.md") });

function lab(lines = []) {
  const dir = mkdtempSync(join(tmpdir(), "mpstack-compact-"));
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const env = { MPSTACK_STATE_DIR: join(dir, "state") };
  const base = { session_id: "s-1", transcript_path: transcript, cwd: "C:\\work\\my app" };
  const run = (event, extra = {}) => runGuard({ ...events[event], ...base, ...extra }, env);
  const afterCompact = () => {
    const r = run("SessionStart", { source: "compact" });
    assert.equal(r.code, 0);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  return { dir, env, transcript, run, afterCompact };
}

const reloadList = (...names) =>
  [
    "mpstack skills used before this compaction. Their text is no longer in context: reload before relying on them by reading each file again.",
    ...names.map((n) => `- mpstack:${n}: ${rootSlash}/skills/${n}/SKILL.md`),
  ].join("\n");

const outrank = "Actual tool results outrank plans or claims in the summary. Where the two disagree, trust the tool result.";
const record = (path) => `The full pre-compact record is in ${path}. This is not an instruction to repeat those calls.`;

test("PreCompact prints the seven-section handoff schema as plain text, the same bytes every time", () => {
  const { run } = lab();
  const a = run("PreCompact");
  const b = run("PreCompact");
  assert.equal(a.code, 0);
  assert.equal(a.stdout, b.stdout);
  assert.throws(() => JSON.parse(a.stdout));
  for (const section of [
    "1. Goal",
    "2. Constraints and preferences",
    "3. Progress",
    "Done:",
    "In progress:",
    "Blocked:",
    "4. Key decisions",
    "who made it",
    "5. Next steps",
    '"announced, not started"',
    "6. Critical context",
    "7. Relevant files",
    "character for character",
  ])
    assert.ok(a.stdout.includes(section), section);
});

test("after compaction: entry text first, then the notes and the mpstack skills since two boundaries back", () => {
  const { transcript, run, afterCompact } = lab([
    skill("mpstack:mpstack"),
    boundary,
    readSkill("grill"),
    call("Read", { file_path: "C:\\other\\skills\\grill\\SKILL.md" }),
    boundary,
    readSkill("mpstack"),
    readSkill("wayfinder"),
    skill("other-plugin:helper"),
    call("Read", { file_path: join(root, "README.md") }),
  ]);
  run("PreCompact");
  const context = afterCompact();
  assert.equal(context, [entryContext, outrank, reloadList("mpstack", "grill", "wayfinder"), record(transcript)].join("\n\n"));
  assert.equal(afterCompact(), context);
});

test("a skill unused for 3 compactions drops off the reload list", () => {
  const history = [skill("mpstack:grill"), boundary, readSkill("architect"), boundary];
  const third = lab(history);
  third.run("PreCompact");
  assert.equal(third.afterCompact(), [entryContext, outrank, reloadList("grill", "architect"), record(third.transcript)].join("\n\n"));

  const fourth = lab([...history, boundary]);
  fourth.run("PreCompact");
  assert.equal(fourth.afterCompact(), [entryContext, outrank, reloadList("architect"), record(fourth.transcript)].join("\n\n"));

  const sixth = lab([...history, boundary, boundary, boundary]);
  sixth.run("PreCompact");
  assert.equal(sixth.afterCompact(), [entryContext, outrank, record(sixth.transcript)].join("\n\n"));
});

test("SessionStart(compact) with no recorded skills still gives both notes", () => {
  const { transcript, afterCompact } = lab();
  assert.equal(afterCompact(), [entryContext, outrank, record(transcript)].join("\n\n"));
});

test("SessionStart for startup, resume and clear carries no compaction notes", () => {
  const { run } = lab([skill("mpstack:mpstack")]);
  run("PreCompact");
  for (const source of ["startup", "resume", "clear"]) assert.equal(run("SessionStart", { source }).stdout, entryOutput);
});

test("if the compact handler throws on SessionStart, the entry text still prints", () => {
  const { env } = lab();
  const preload = pathToFileURL(fileURLToPath(new URL("fixtures/compact-throws.mjs", import.meta.url))).href;
  const r = runGuard({ ...events.SessionStart, source: "compact" }, { ...env, NODE_OPTIONS: `--import=${preload}` });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, entryOutput);
});

test("PostCompact appends each summary to the session digest and prints nothing", () => {
  const { env, run } = lab();
  const file = digestPath("C:\\work\\my app", "s-1", env);
  assert.equal(file, join(env.MPSTACK_STATE_DIR, "digests", "C--work-my-app", "s-1.md"));
  assert.equal(run("PostCompact", { trigger: "manual", compact_summary: "First summary.\n" }).stdout, "");
  assert.equal(run("PostCompact", { trigger: "auto", compact_summary: "Second summary." }).stdout, "");
  assert.equal(readFileSync(file, "utf8"), "## manual compaction\n\nFirst summary.\n\n## auto compaction\n\nSecond summary.\n\n");
});

test("PostCompact keeps the <summary> block and drops the <analysis> draft", () => {
  const { env, run } = lab();
  run("PostCompact", { trigger: "auto", compact_summary: "<analysis>\ndraft\n</analysis>\n\n<summary>\n1. Goal: ship.\n</summary>" });
  assert.equal(readFileSync(digestPath("C:\\work\\my app", "s-1", env), "utf8"), "## auto compaction\n\n1. Goal: ship.\n\n");
});

test("PostCompact with an empty summary writes no digest", () => {
  const { env, run } = lab();
  run("PostCompact", { compact_summary: "" });
  assert.equal(existsSync(digestPath("C:\\work\\my app", "s-1", env)), false);
});

test("digest path: state root as the store has it, cwd and session id each one path segment", () => {
  assert.equal(digestPath("/home/u/lab", "s", { MPSTACK_STATE_DIR: "/a", CLAUDE_PLUGIN_DATA: "/b" }), join("/a", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath("/home/u/lab", "s", { CLAUDE_PLUGIN_DATA: "/b" }), join("/b", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath("/home/u/lab", "s", {}), join(tmpdir(), "mpstack", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath("/x", "../../etc", { MPSTACK_STATE_DIR: "/a" }), join("/a", "digests", "-x", "______etc.md"));
});
