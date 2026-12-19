import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SOURCES, classify, findTranscripts, instructionLabel, kindOf, report, scanner, summarize } from "./session-overhead.mjs";
import { note } from "../../plugin/hooks/lib/entry.mjs";

const NOTE = note("/p");

const j = (o) => JSON.stringify(o);
const hook = (...content) => j({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent: "SessionStart", content } });
const user = (content, extra = {}) => j({ type: "user", message: { role: "user", content }, ...extra });
const assistant = (...blocks) => j({ type: "assistant", message: { role: "assistant", content: blocks } });
const use = (id, file_path, name = "Read") => ({ type: "tool_use", id, name, input: { file_path } });
const result = (id, content) => ({ type: "tool_result", tool_use_id: id, content });

function scan(lines, file = "/p/s.jsonl") {
  const s = scanner(file, "p");
  for (const l of lines) s.feed(l);
  return s.row();
}

test("the source table is ordered and the first match wins", () => {
  assert.deepEqual(SOURCES.map(([id]) => id), ["session-note", "te-manual", "tool-pruning", "meter", "switches", "language", "finish", "worker-contract", "compaction-reload"]);
  assert.equal(classify("empstack is this user's engineering workflow. Invoke it."), "session-note");
  assert.equal(classify("# repo operating manual (TokenEconomizer)"), "te-manual");
  assert.equal(classify("[empstack] Tool pruning: 3 tools"), "tool-pruning");
  assert.equal(classify("empstack context: 40%"), "meter");
  assert.equal(classify("ctx 66k/317k"), "meter");
  assert.equal(classify("[empstack] the switches.md changed on disk"), "switches");
  assert.equal(classify("[empstack language] Reply in Korean"), "language");
  assert.equal(classify("[empstack finish check] open items"), "finish");
  assert.equal(classify("[empstack worker contract] Start your report"), "worker-contract");
  assert.equal(classify("empstack skills and playbooks used before this compaction: x"), "compaction-reload");
  assert.equal(classify("[empstack] a message nobody listed yet"), "empstack-other");
});

test("foreign and legacy hooks are split from empstack's own", () => {
  assert.equal(classify("mpstack is this user's engineering workflow."), "legacy");
  assert.equal(classify("[pstack finish check] open items"), "legacy");
  assert.equal(classify("Contents of C:\\Users\\me\\Documents\\repos\\empstack\\docs\\AGENTS.md: rules"), "foreign");
  assert.equal(classify("Another plugin says hello"), "foreign");
  const row = scan([hook("empstack context: 10%", "mpstack is this user's workflow", "something foreign")]);
  const s = summarize([row]);
  assert.equal(s.sources.find((x) => x.id === "meter").count, 1);
  assert.deepEqual(s.outside.map((x) => [x.id, x.count]), [["legacy", 1], ["foreign", 1]]);
  assert.equal(s.sources.some((x) => ["legacy", "foreign"].includes(x.id)), false);
});

test("hook text is counted from hook_additional_context lines only, and a bad line is skipped", () => {
  const text = "empstack context: 10%";
  const row = scan([
    hook(text, text),
    "{not json but mentions hook_additional_context",
    j({ type: "api-request-blob", message: { role: "user", content: [{ type: "text", text }] } }),
    j({ type: "attachment", attachment: { type: "hook_success", content: text } }),
    j({ type: "attachment", attachment: { type: "hook_additional_context", content: [text] } }).replace(/^\{/, '{"type":"api-request-blob",'),
  ]);
  assert.deepEqual(row.injected, { meter: { count: 2, chars: 2 * text.length } });
});

test("a Read of an empstack file is paired with its result by id", () => {
  const path = "C:\\repo\\empstack\\plugin\\skills\\empstack\\playbooks\\feature.md";
  const row = scan([
    assistant(use("a", path), use("b", "C:\\repo\\empstack\\docs\\plans\\agents.md"), use("c", "/home/x/.claude/plugins/cache/empstack/empstack/0.15.51/GLOSSARY.md")),
    assistant(use("a", path)),
    user([result("b", "not counted"), result("c", [{ type: "text", text: "12345" }]), result("a", "x".repeat(40))]),
    user([result("zzz", "unknown id")]),
  ]);
  assert.equal(row.toolCalls, 3);
  assert.equal(row.prompts, 0);
  assert.deepEqual(row.instructions, { count: 2, chars: 45, files: { "skills/empstack/playbooks/feature.md": { count: 1, chars: 40 }, "GLOSSARY.md": { count: 1, chars: 5 } } });
});

test("instruction files are labeled from the plugin root, whichever copy was read", () => {
  for (const p of [
    "C:\\d\\empstack\\plugin\\skills\\help\\SKILL.md",
    "C:\\d\\empstack\\skills\\help\\SKILL.md",
    "C:\\d\\empstack\\.claude\\worktrees\\w1\\plugin\\skills\\help\\SKILL.md",
    "/u/.claude/plugins/cache/empstack/empstack/0.15.51.1/skills/help/SKILL.md",
    "/u/.claude/plugins/cache/empstack/empstack/560a46a9fc8d/skills/help/SKILL.md",
  ]) assert.equal(instructionLabel(p), "skills/help/SKILL.md", p);
  assert.equal(instructionLabel("/u/.claude/plugins/cache/pstack-code/pstack/0.15.36/skills/x/SKILL.md"), null);
  assert.equal(instructionLabel("C:\\d\\empstack\\dev\\tools\\check.mjs"), null);
  assert.equal(instructionLabel("C:\\d\\empstack\\docs\\plans\\agents.md"), null);
  assert.equal(instructionLabel("C:\\d\\empstack\\plugin\\skills\\empstack\\scripts\\watch-pr\\github.ts"), null);
});

test("overhead is averaged over the sessions that read an empstack instruction", () => {
  const reader = scan([hook("empstack context: 1%"), assistant(use("a", "/x/empstack/plugin/skills/help/SKILL.md")), user([result("a", "y".repeat(400))])]);
  const idle = scan([hook("empstack context: 2%"), assistant(use("b", "/elsewhere/notes.md"))]);
  const main = summarize([reader, idle]).kinds.find((k) => k.kind === "main");
  assert.equal(main.sessions, 2);
  assert.equal(main.reading, 1);
  assert.equal(main.overheadChars, "empstack context: 1%".length + 400);
  assert.equal(main.overheadPerCall, main.overheadChars);
});

test("--project keeps and --exclude drops project folders by name", () => {
  const dir = mkdtempSync(join(tmpdir(), "session-overhead-"));
  try {
    for (const p of ["C--repo-empstack", "C--game", "C--game-mcp"]) {
      mkdirSync(join(dir, p, "s1", "subagents"), { recursive: true });
      writeFileSync(join(dir, p, "s1.jsonl"), "");
      writeFileSync(join(dir, p, "s1", "subagents", "a.jsonl"), "");
    }
    const names = (opt) => [...new Set(findTranscripts(dir, opt).map((f) => f.project))].sort();
    assert.deepEqual(names({ exclude: "empstack" }), ["C--game", "C--game-mcp"]);
    assert.deepEqual(names({ project: "game", exclude: "mcp" }), ["C--game"]);
    assert.equal(findTranscripts(dir, { project: "empstack" }).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Skill body is counted, a prompt is a person-typed turn", () => {
  const body = "Base directory for this skill: C:\\u\\.claude\\plugins\\cache\\empstack\\empstack\\0.15.51\\skills\\recall\n\n# recall\nsteps";
  const foreign = "Base directory for this skill: C:\\u\\.claude\\plugins\\cache\\other\\other\\1.0\\skills\\x\n\nbody";
  const row = scan([
    user("fix the bug"),
    user([{ type: "text", text: "and then this" }]),
    user([{ type: "text", text: body }], { isMeta: true }),
    user([{ type: "text", text: foreign }], { isMeta: true }),
    user("<local-command-caveat>...", { isMeta: true }),
    user([result("t", "output")]),
  ]);
  assert.equal(row.prompts, 2);
  assert.deepEqual(row.instructions, { count: 1, chars: body.length, files: { "skills/recall/SKILL.md": { count: 1, chars: body.length } } });
});

test("a transcript under /subagents/ is a subagent", () => {
  assert.equal(kindOf("/u/.claude/projects/p/s1/subagents/agent-1.jsonl"), "subagent");
  assert.equal(kindOf("C:\\u\\.claude\\projects\\p\\s1\\subagents\\agent-1.jsonl"), "subagent");
  assert.equal(kindOf("/u/.claude/projects/p/s1.jsonl"), "main");
  assert.equal(scan([], "/u/projects/p/s1/subagents/a.jsonl").kind, "subagent");
});

const LITE_NOTE = "empstack is this user's engineering workflow, and yours is lite: how you solve the task is yours.";
const GUIDED_NOTE = "empstack is this user's engineering workflow. For any non-trivial engineering task, your first tool call is the Skill `empstack:empstack`. Follow it.";
const AUTO_NOTE = "empstack is this user's engineering workflow. For a non-trivial engineering task, invoke the Skill `empstack:empstack`.\n- If you are a stronger model than Sonnet: invoke it before your first edit.";
const stop = (content, hookEvent = "Stop") => j({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent, content: [content] } });
const reply = (id, output, model = "claude-opus-5-5") => j({ type: "assistant", message: { id, model, role: "assistant", content: [{ type: "text", text: "." }], usage: { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: output } } });

test("a main session's tier is its last session note's, and none without one", () => {
  assert.equal(scan([hook(LITE_NOTE)]).tier, "lite");
  assert.equal(scan([hook(GUIDED_NOTE)]).tier, "guided");
  assert.equal(scan([hook(GUIDED_NOTE), hook(LITE_NOTE)]).tier, "lite", "a compaction after /model gives a new note");
  assert.equal(scan([hook("empstack context: 1%")]).tier, null);
});

test("the one note is tier auto unless it names the workflow the person set", () => {
  assert.equal(scan([hook(NOTE), reply("m1", 1, "claude-haiku-5-5")]).tier, "auto");
  assert.equal(scan([hook(`${NOTE} empstack switches: workflow lite.`)]).tier, "lite");
  assert.equal(scan([hook(`${NOTE} empstack switches: workflow guided, subagent approval on.`)]).tier, "guided");
  assert.equal(scan([hook(AUTO_NOTE)]).tier, "auto", "the note that carried both branches");
});

test("a Stop hook's text forces a turn, charged with its first API call's last usage line", () => {
  const row = scan([
    user("go"),
    reply("m0", 5),
    stop("[empstack finish check]\n\nYour plan still has open items"),
    reply("m1", 7),
    reply("m1", 30),
    reply("m2", 4),
    user("next"),
    reply("m3", 99),
    j({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent: "UserPromptSubmit", content: ["[empstack language] Reply in Korean"] } }),
    reply("m4", 99),
    j({ type: "attachment", attachment: { type: "hook_blocking_error", hookEvent: "Stop", blockingError: { blockingError: "another plugin says keep going" } } }),
    reply("m5", 1),
    stop("[empstack language] Reply in Korean"),
    user("a prompt came before any call"),
    reply("m6", 50),
  ]);
  assert.deepEqual(row.forced, {
    finish: { turns: 1, input: 112, output: 30 },
    foreign: { turns: 1, input: 112, output: 1 },
    language: { turns: 1, input: 0, output: 0 },
  });
  assert.equal(row.injected.finish.count, 1);
  assert.equal(row.injected.foreign, undefined, "a blocking error is not injected text");
});

test("SubagentStop counts in a subagent transcript, and the summary adds turns per source and tier", () => {
  const sub = scan([user("brief"), stop("[empstack finish check] report", "SubagentStop"), reply("s1", 3)], "/p/s/subagents/a.jsonl");
  const lite = scan([hook(LITE_NOTE), user("a"), stop("[empstack finish check] x"), reply("l1", 2), user("b")]);
  const guided = scan([hook(GUIDED_NOTE), user("a")]);
  const s = summarize([sub, lite, guided, scan([user("plain")])]);
  assert.deepEqual(s.forced.map((f) => [f.id, f.sessions, f.turns, f.input]), [["finish", 2, 2, 224]]);
  assert.deepEqual(s.tiers.map((t) => [t.tier, t.sessions, t.forcedTurns, t.prompts]), [["auto", 0, 0, 0], ["lite", 1, 1, 2], ["guided", 1, 0, 1], ["none", 1, 0, 1]]);
  const out = report([sub, lite, guided], [{ mtime: 0 }], { days: 14 });
  assert.match(out, /Main sessions by tier[^\n]*\n.*\nlite\s+1\s+0\s+-\s+2\s+1\s+50\nguided\s+1\s+0\s+-\s+1\s+0\s+0\n/);
  assert.match(out, /Forced turns[^\n]*\n.*\nfinish\s+2\s+2\s+224\s+5\s+112$/);
});

test("the report shows empstack's total apart from foreign and legacy, per kind", () => {
  const main = scan([user("hi"), hook("empstack context: 1%", "foreign text"), assistant(use("a", "/x/empstack/plugin/skills/help/SKILL.md")), user([result("a", "y".repeat(400))])]);
  const sub = scan([hook("[empstack worker contract] go")], "/p/s/subagents/a.jsonl");
  const out = report([main, sub], [{ mtime: Date.UTC(2026, 0, 2) }], { days: 14, project: "" });
  assert.match(out, /2 transcripts \(1 main, 1 subagent\), 2026-01-02 to 2026-01-02/);
  assert.match(out, /= empstack injected/);
  assert.match(out, /foreign \(not empstack's\)/);
  assert.match(out, /skills\/help\/SKILL\.md\s+1\s+100/);
});
