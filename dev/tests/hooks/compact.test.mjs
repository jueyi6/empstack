import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { boundary, call, events, runGuard, writeTranscript } from "./run.mjs";
import { digestPath } from "../../../plugin/hooks/handlers/compact.mjs";
import { ADAPTIVE } from "../../../plugin/hooks/handlers/entry.mjs";
import { SUMMARY_SHAPE } from "../../../plugin/hooks/lib/summary.mjs";

const root = fileURLToPath(new URL("../../../plugin/", import.meta.url));
const rootSlash = root.replace(/\\/g, "/").replace(/\/$/, "");
// The fixture is the entry output with adaptive autocompact off; these labs have no
// switchboard, so adaptive autocompact is on and ADAPTIVE follows the entry note.
const fixedOutput = readFileSync(new URL("fixtures/session-start.expected", import.meta.url), "utf8");
const fixedContext = JSON.parse(fixedOutput).hookSpecificOutput.additionalContext;
const entryContext = fixedContext + ADAPTIVE.guided;
const entryOutput = fixedOutput.replace(JSON.stringify(fixedContext), JSON.stringify(entryContext));

const skill = (name) => call("Skill", { skill: name });
const readSkill = (name) => call("Read", { file_path: join(root, "skills", name, "SKILL.md") });

function lab(lines = []) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-compact-"));
  const transcript = writeTranscript(join(dir, "t.jsonl"), lines);
  const env = { EMPSTACK_STATE_DIR: join(dir, "state") };
  const base = { session_id: "s-1", transcript_path: transcript, cwd: "C:\\work\\my app" };
  const run = (event, extra = {}) => runGuard({ ...events[event], ...base, ...extra }, env);
  const afterCompact = () => {
    const r = run("SessionStart", { source: "compact" });
    assert.equal(r.code, 0);
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  const digest = () => digestPath(base, env);
  return { dir, env, transcript, run, afterCompact, digest };
}

const reloadList = (...names) =>
  [
    "empstack skills and playbooks used before this compaction. Their text is no longer in context: reload before relying on them by reading each file again.",
    ...names.map((n) => `- empstack:${n}: ${rootSlash}/skills/${n}/SKILL.md`),
  ].join("\n");

const outrank = "Actual tool results outrank plans or claims in the summary. Where the two disagree, trust the tool result.";
const record = (path) => `The full pre-compact record is in ${path}. This is not an instruction to repeat those calls.`;

test("PreCompact prints nothing, since Claude Code shows its output in the /compact row", () => {
  const { run } = lab();
  const r = run("PreCompact");
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
});

test("the summary shape the hooks module hands every compaction has the seven sections", () => {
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
    assert.ok(SUMMARY_SHAPE.includes(section), section);
});

test("after compaction: entry text first, then the notes and the empstack skills since two boundaries back", () => {
  const { transcript, run, afterCompact } = lab([
    skill("empstack:empstack"),
    boundary,
    readSkill("grill"),
    call("Read", { file_path: "C:\\other\\skills\\grill\\SKILL.md" }),
    boundary,
    readSkill("empstack"),
    readSkill("research"),
    skill("other-plugin:helper"),
    call("Read", { file_path: join(root, "README.md") }),
  ]);
  run("PreCompact");
  const context = afterCompact();
  assert.equal(context, [entryContext, outrank, reloadList("empstack", "grill", "research"), record(transcript)].join("\n\n"));
  assert.equal(afterCompact(), context);
});

test("after compaction: a playbook read from this plugin is reloaded beside the entry skill", () => {
  const { transcript, run, afterCompact } = lab([
    skill("empstack:empstack"),
    call("Read", { file_path: join(root, "skills", "empstack", "playbooks", "wayfinder.md") }),
    call("Read", { file_path: "C:\\other\\skills\\empstack\\playbooks\\bug-fix.md" }),
    call("Read", { file_path: join(root, "skills", "empstack", "references", "tickets.md") }),
  ]);
  run("PreCompact");
  const list = `${reloadList("empstack")}\n- wayfinder playbook: ${rootSlash}/skills/empstack/playbooks/wayfinder.md`;
  assert.equal(afterCompact(), [entryContext, outrank, list, record(transcript)].join("\n\n"));
});

test("a skill unused for 3 compactions drops off the reload list", () => {
  const history = [skill("empstack:grill"), boundary, readSkill("architect"), boundary];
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
  const { run } = lab([skill("empstack:empstack")]);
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
  const { dir, env, run, digest } = lab();
  const file = digest();
  assert.equal(file, join(env.EMPSTACK_STATE_DIR, "digests", basename(dir), "s-1.md"));
  assert.equal(run("PostCompact", { trigger: "manual", compact_summary: "First summary.\n" }).stdout, "");
  assert.equal(run("PostCompact", { trigger: "auto", compact_summary: "Second summary." }).stdout, "");
  assert.equal(readFileSync(file, "utf8"), "## manual compaction\n\nFirst summary.\n\n## auto compaction\n\nSecond summary.\n\n");
});

test("PostCompact keeps the <summary> block and drops the <analysis> draft", () => {
  const { run, digest } = lab();
  run("PostCompact", { trigger: "auto", compact_summary: "<analysis>\ndraft\n</analysis>\n\n<summary>\n1. Goal: ship.\n</summary>" });
  assert.equal(readFileSync(digest(), "utf8"), "## auto compaction\n\n1. Goal: ship.\n\n");
});

test("PostCompact with an empty summary writes no digest", () => {
  const { run, digest } = lab();
  run("PostCompact", { compact_summary: "" });
  assert.equal(existsSync(digest()), false);
});

test("digest path: named after the transcript's project folder, not the cwd", () => {
  const worktree = { transcript_path: "/h/.claude/projects/-repo/s.jsonl", cwd: "/repo/.claude/worktrees/x", session_id: "s" };
  assert.equal(digestPath(worktree, { EMPSTACK_STATE_DIR: "/a" }), join("/a", "digests", "-repo", "s.md"));
});

test("digest path: state root as the store has it, project and session id each one path segment", () => {
  const at = (session_id) => ({ transcript_path: "/h/.claude/projects/-home-u-lab/s.jsonl", session_id });
  assert.equal(digestPath(at("s"), { EMPSTACK_STATE_DIR: "/a", CLAUDE_PLUGIN_DATA: "/b" }), join("/a", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath(at("s"), { CLAUDE_PLUGIN_DATA: "/b" }), join("/b", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath(at("s"), {}), join(tmpdir(), "empstack", "digests", "-home-u-lab", "s.md"));
  assert.equal(digestPath(at("../../etc"), { EMPSTACK_STATE_DIR: "/a" }), join("/a", "digests", "-home-u-lab", "______etc.md"));
});
