import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boundary, call, events, runGuard, startNote as entryContext, startOutput as entryOutput, testIo, writeTranscript } from "./run.mjs";
import { digestPath } from "../../../plugin/hooks/lib/compact.mjs";
import { handle } from "../../../plugin/hooks/lib/events.mjs";
import { SUMMARY_SHAPE } from "../../../plugin/hooks/lib/summary.mjs";

const root = fileURLToPath(new URL("../../../plugin/", import.meta.url));
const rootSlash = root.replace(/\\/g, "/").replace(/\/$/, "");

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
  const digest = () => digestPath(base, env.EMPSTACK_STATE_DIR);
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
    "Of what an earlier summary holds, leave out finished work",
  ])
    assert.ok(SUMMARY_SHAPE.includes(section), section);
});

test("after compaction: entry text first, then the notes and the empstack skills since two boundaries back", () => {
  const { transcript, run, afterCompact } = lab([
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
  assert.equal(context, [entryContext, outrank, reloadList("grill", "empstack", "research"), record(transcript)].join("\n\n"));
  assert.equal(afterCompact(), context);
});

test("after compaction: a playbook read from this plugin is on the reload list", () => {
  const { transcript, run, afterCompact } = lab([
    skill("empstack:empstack"),
    call("Read", { file_path: join(root, "skills", "empstack", "playbooks", "wayfinder.md") }),
    call("Read", { file_path: "C:\\other\\skills\\empstack\\playbooks\\bug-fix.md" }),
    call("Read", { file_path: join(root, "skills", "empstack", "references", "tickets.md") }),
  ]);
  run("PreCompact");
  const list = `${reloadList()}\n- wayfinder playbook: ${rootSlash}/skills/empstack/playbooks/wayfinder.md`;
  assert.equal(afterCompact(), [entryContext, outrank, list, record(transcript)].join("\n\n"));
});

test("after compaction: a playbook the shell printed is reloaded as one the Read tool read, one it searched is not", () => {
  const { transcript, run, afterCompact } = lab([
    readSkill("grill"),
    call("Bash", { command: `cat "${rootSlash}/skills/empstack/playbooks/wayfinder.md" | head -60` }),
    call("Bash", { command: `grep -n Next "${rootSlash}/skills/empstack/playbooks/bug-fix.md"` }),
  ]);
  run("PreCompact");
  const list = `${reloadList("grill")}\n- wayfinder playbook: ${rootSlash}/skills/empstack/playbooks/wayfinder.md`;
  assert.equal(afterCompact(), [entryContext, outrank, list, record(transcript)].join("\n\n"));
});

test("a skill the Skill tool loaded is not on the reload list, since Claude Code carries its text over", () => {
  const { transcript, run, afterCompact } = lab([skill("empstack:empstack"), boundary, boundary, boundary, readSkill("empstack"), skill("empstack:help"), readSkill("grill")]);
  run("PreCompact");
  assert.equal(afterCompact(), [entryContext, outrank, reloadList("grill"), record(transcript)].join("\n\n"));
});

test("a skill unused for 3 compactions drops off the reload list", () => {
  const history = [readSkill("grill"), boundary, readSkill("architect"), boundary];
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

test("if the notes after a compaction cannot be made, the session still starts with the entry note", async () => {
  const reports = [];
  const { read, ...io } = testIo({ ...process.env, ...lab().env, TE_DISABLE: "1" });
  const answers = await handle({ ...events.SessionStart, source: "compact" }, {
    ...io,
    read: async (path) => (path.endsWith("/compact.json") ? Promise.reject(new Error("no")) : read(path)),
    report: (where, error) => reports.push(`${where}: ${error}`),
  });
  assert.deepEqual([answers, reports], [[{ context: entryContext }], ["SessionStart compact: Error: no"]]);
});

test("PostCompact appends each summary to the session digest and prints nothing", () => {
  const { dir, env, run, digest } = lab();
  const file = digest();
  assert.equal(resolve(file), join(env.EMPSTACK_STATE_DIR, "digests", basename(dir), "s-1.md"));
  assert.equal(run("PostCompact", { trigger: "manual", compact_summary: "First summary.\n" }).stdout, "");
  assert.equal(run("PostCompact", { trigger: "auto", compact_summary: "Second summary." }).stdout, "");
  assert.equal(readFileSync(file, "utf8"), "## manual compaction\n\nFirst summary.\n\n## auto compaction\n\nSecond summary.\n\n");
});

test("PostCompact keeps the <summary> block and drops the <analysis> draft", () => {
  const { run, digest } = lab();
  run("PostCompact", { trigger: "auto", compact_summary: "<analysis>\ndraft\n</analysis>\n\n<summary>\n1. Goal: ship.\n</summary>" });
  assert.equal(readFileSync(digest(), "utf8"), "## auto compaction\n\n1. Goal: ship.\n\n");
});

test("PostCompact leaves a digest it cannot read as it is", () => {
  const { run, digest } = lab();
  mkdirSync(digest(), { recursive: true });
  assert.equal(run("PostCompact", { trigger: "auto", compact_summary: "Summary." }).code, 0);
  assert.deepEqual(readdirSync(digest()), []);
});

// The engine's `$.fs.read` rejects a file over 4 MiB, and a write that fails part way leaves what it wrote.
const engineIo = (env, { failWrites = false } = {}) => {
  const io = testIo(env);
  const refuse = (path) => {
    if (failWrites) throw new Error(`EBUSY: ${path}`);
  };
  return {
    ...io,
    read: async (path) => (statSync(path, { throwIfNoEntry: false })?.size > 4 * 1024 * 1024 ? undefined : io.read(path)),
    write: async (path, text) => (failWrites ? (writeFileSync(path, ""), refuse(path)) : io.write(path, text)),
    replace: async (path, text) => (refuse(path), io.replace(path, text)),
  };
};
const compacted = (base, io, summary) => handle({ ...events.PostCompact, ...base, trigger: "auto", compact_summary: summary }, io);

test("PostCompact goes on in a next file once a digest is too big for the engine to read whole", async () => {
  const { env, digest, dir } = lab();
  const base = { session_id: "s-1", transcript_path: join(dir, "t.jsonl") };
  const file = digest();
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `## auto compaction\n\n${"x".repeat(5 * 1024 * 1024)}\n\n`);
  const io = engineIo(env);
  await compacted(base, io, "Late summary.");
  await compacted(base, io, "Later summary.");
  const next = file.replace(/\.md$/, ".2.md");
  assert.deepEqual([statSync(file).size > 5 * 1024 * 1024, readFileSync(next, "utf8")], [true, "## auto compaction\n\nLate summary.\n\n## auto compaction\n\nLater summary.\n\n"]);
});

test("PostCompact that fails to write leaves the digest's earlier summaries as they were", async () => {
  const { env, digest, dir } = lab();
  const base = { session_id: "s-1", transcript_path: join(dir, "t.jsonl") };
  await compacted(base, engineIo(env), "First summary.");
  const before = readFileSync(digest(), "utf8");
  await compacted(base, engineIo(env, { failWrites: true }), "Second summary.").catch(() => undefined);
  assert.equal(readFileSync(digest(), "utf8"), before);
});

test("PostCompact with an empty summary writes no digest", () => {
  const { run, digest } = lab();
  run("PostCompact", { compact_summary: "" });
  assert.equal(existsSync(digest()), false);
});

test("digest path: named after the transcript's project folder, not the cwd", () => {
  const worktree = { transcript_path: "/h/.claude/projects/-repo/s.jsonl", cwd: "/repo/.claude/worktrees/x", session_id: "s" };
  assert.equal(digestPath(worktree, "/a"), "/a/digests/-repo/s.md");
  assert.equal(digestPath({ ...worktree, transcript_path: "C:\\h\\.claude\\projects\\C--repo\\s.jsonl" }, "/a"), "/a/digests/C--repo/s.md");
});

test("digest path: project and session id are each one path segment, and neither is needed", () => {
  const transcript_path = "/h/.claude/projects/-home-u-lab/s.jsonl";
  assert.equal(digestPath({ transcript_path, session_id: "../../etc" }, "/a"), "/a/digests/-home-u-lab/______etc.md");
  assert.equal(digestPath({}, "/a"), "/a/digests/_/_.md");
});
