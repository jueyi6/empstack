import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classify, findTranscripts, instructionLabel, kindOf, report, scanner, summarize } from "./session-overhead.mjs";
import { meterNote } from "../../plugin/hooks/lib/compaction.mjs";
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

test("each text empstack injects today is its own, by the names cues.mjs gives", () => {
  const texts = {
    "session-note": NOTE,
    meter: `${meterNote(45_000, 267_000)}.`,
    "plan-use": "Plan use: 83% of the 5-hour limit, resets in 2 h.",
    "compact-trust": "Actual tool results outrank plans or claims in the summary.",
    "repo-map": "# Repository map\nRanked key files and symbols",
    nudge: "Process check (automated): so far you've made 5 edits",
    unattended: "Nobody may be watching this session.",
    facts: "# repo operating manual (TokenEconomizer)",
    "finish-plan": "[empstack finish check]\n\nYour plan still has open items:\n- a (pending)",
    other: "[empstack] a message nobody listed yet",
  };
  for (const [id, text] of Object.entries(texts)) assert.deepEqual(classify(text).map((p) => p.id), [id]);
  assert.deepEqual(classify(`${NOTE}\n\n# Repository map\na.js`).map((p) => p.id), ["session-note", "repo-map"], "one hook text holds the notes of several checks");
  assert.deepEqual(classify("[empstack finish check] a line no cue names").map((p) => p.id), ["other"]);
});

test("the worker rules that open a subagent's brief count as injected, and the kickoff does not", () => {
  const rules = "[empstack worker rules]\n\nStay inside your task.";
  const row = scan([user(`${rules}\n\n---\n\nYour kickoff:\n\nfix the parser`)], "/p/s1/subagents/agent-1.jsonl");
  assert.deepEqual(row.injected, { "worker-rules": { count: 1, chars: rules.length } });
  assert.equal(row.prompts, 1);
});

test("lines a forked or resumed session copied count once", () => {
  const at = (line, second) => j({ ...JSON.parse(line), timestamp: `2026-12-01T10:00:0${second}.000Z` });
  const lines = [at(user("go"), 0), at(assistant(use("a", "/x/empstack/plugin/skills/help/SKILL.md")), 1), at(user([result("a", "x".repeat(40))]), 2), at(stop("[empstack finish check]\n\nYour plan still has open items:\n- a"), 3), at(reply("m1", 7), 4)];
  const counted = new Set();
  const read = (more) => {
    const s = scanner("/p/s.jsonl", "p", counted);
    for (const l of [...lines, ...more]) s.feed(l);
    return s.row();
  };
  const rows = [read(lines), read([at(user("now the docs"), 9)])];
  assert.deepEqual(rows.map((r) => [r.prompts, r.toolCalls, r.instructions.count, r.injected["finish-plan"]?.count, r.forced["finish-plan"]?.input]), [[1, 1, 1, 1, 112], [1, 0, 0, undefined, undefined]]);
});

test("foreign and legacy hooks are split from empstack's own", () => {
  assert.deepEqual(classify("mpstack is this user's engineering workflow.").map((p) => p.id), ["legacy"]);
  assert.deepEqual(classify("[pstack finish check] open items").map((p) => p.id), ["legacy"]);
  assert.deepEqual(classify("Contents of C:\\Users\\me\\Documents\\repos\\empstack\\docs\\AGENTS.md: rules").map((p) => p.id), ["foreign"]);
  assert.deepEqual(classify("Another plugin says hello").map((p) => p.id), ["foreign"]);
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

const stop = (content, hookEvent = "Stop") => j({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent, content: [content] } });
const reply = (id, output, model = "claude-opus-5-5") => j({ type: "assistant", message: { id, model, role: "assistant", content: [{ type: "text", text: "." }], usage: { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: output } } });

test("a Stop hook's text forces a turn, charged with its first API call's last usage line", () => {
  const row = scan([
    user("go"),
    reply("m0", 5),
    stop("[empstack finish check]\n\nYour plan still has open items:\n- a"),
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
    "finish-plan": { turns: 1, input: 112, output: 30 },
    foreign: { turns: 1, input: 112, output: 1 },
    other: { turns: 1, input: 0, output: 0 },
  });
  assert.equal(row.injected["finish-plan"].count, 1);
  assert.equal(row.injected.foreign, undefined, "a blocking error is not injected text");
});

test("SubagentStop counts in a subagent transcript, and the summary adds turns per source", () => {
  const plan = "[empstack finish check]\n\nYour plan still has open items:\n- a";
  const sub = scan([user("brief"), stop(plan, "SubagentStop"), reply("s1", 3)], "/p/s/subagents/a.jsonl");
  const main = scan([hook(NOTE), user("a"), stop(plan), reply("l1", 2), user("b")]);
  assert.deepEqual(summarize([sub, main, scan([user("plain")])]).forced.map((f) => [f.id, f.sessions, f.turns, f.input]), [["finish-plan", 2, 2, 224]]);
  assert.match(report([sub, main], [{ mtime: 0 }], { days: 14 }), /Forced turns[^\n]*\n.*\nfinish-plan\s+2\s+2\s+224\s+5\s+112$/);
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
