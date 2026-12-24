import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGuard, testIo } from "./run.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";

const NOTE = /You just wrote comments or agent-facing prose\./;

function lab(switches) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-prose-"));
  const vars = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "language.json"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
  };
  if (switches !== undefined) writeFileSync(vars.EMPSTACK_SWITCHES_FILE, switches);
  const transcript_path = join(dir, "t.jsonl");
  writeFileSync(transcript_path, "");
  const io = testIo(vars);
  let n = 0;
  const base = (agent_id) => ({ session_id: "s-1", cwd: dir, transcript_path, ...(agent_id && { agent_id }) });
  const note = async (tool_name, tool_input, agent_id) =>
    (await postToolUse({ ...base(agent_id), hook_event_name: "PostToolUse", tool_name, tool_input, tool_use_id: `t${n++}`, tool_response: {} }, io)).context;
  const fires = async (...args) => NOTE.test((await note(...args)) ?? "");
  const compact = (agent_id) => assert.equal(runGuard({ ...base(agent_id), hook_event_name: "PreCompact", trigger: "auto" }, vars).code, 0);
  return { dir, note, fires, compact };
}

const edit = (file_path, old_string, new_string) => ["Edit", { file_path, old_string, new_string }];
const write = (file_path, content) => ["Write", { file_path, content }];

test("a comment the edit adds sends one line that names technical-writing's section", async () => {
  const { note } = lab();
  const text = await note(...edit("/repo/src/a.ts", "const a = 1", "// a starts at one so the loop below can skip index zero\nconst a = 1"));
  assert.match(text, NOTE);
  assert.match(text, /"Prose agents read" in .*skills\/technical-writing\/SKILL\.md/);
});

test("code with no comment, a comment the old text already had, and directive-only comments send nothing", async () => {
  const { fires } = lab();
  assert.equal(await fires(...edit("/repo/src/a.ts", "const a = 1", "const a = 2\nconst url = 'http://example.com/x'")), false);
  assert.equal(await fires(...edit("/repo/src/a.ts", "// why a is one\nconst a = 1", "  // why a is one\nconst a = 2")), false);
  assert.equal(await fires(...edit("/repo/src/a.ts", "x()", "// eslint-disable-next-line no-console\n// @ts-expect-error\n/* istanbul ignore next */\nx()")), false);
  assert.equal(await fires(...write("/repo/tool.py", "#!/usr/bin/env python3\n# -*- coding: utf-8 -*-\nimport os  # noqa: F401\nx = y  # type: ignore\n")), false);
  assert.equal(await fires(...edit("/repo/src/a.ts", "x()", "// ----------\nx()")), false);
});

test("each comment style fires in its own kind of file, and not in a file of another kind", async () => {
  const cases = [
    [write("/repo/a.py", "def f():\n    \"\"\"Return the cached value so callers skip the disk.\"\"\"\n"), true],
    [write("/repo/a.py", "x = 1  # the first slot is reserved for the header\n"), true],
    [write("/repo/run.sh", "# retries because the mirror drops the first request\ncurl x\n"), true],
    [write("/repo/q.sql", "-- the index covers this scan\nselect 1;\n"), true],
    [write("/repo/page.html", "<!-- kept for the old router -->\n<div></div>\n"), true],
    [write("/repo/a.tsx", "const v = <div>{/* the wrapper keeps focus inside */}</div>\n"), true],
    [write("/repo/a.ts", "/**\n * Returns the user, from the cache when it is warm.\n */\nexport const f = 1\n"), true],
    [write("/repo/notes.txt", "// this is plain text, not a comment\n"), false],
    [write("/repo/a.ts", "// 캐시가 따뜻하면 디스크를 읽지 않음\nexport const f = 1\n"), true],
    [write("/repo/a.py", "x = 1  # 첫 칸은 머리글 자리\n"), true],
    [write("/repo/a.ts", "const glob = 'src/**/*.ts'\n"), false],
  ];
  for (const [call, expected] of cases) assert.equal(await lab().fires(...call), expected, JSON.stringify(call));
});

test("an edit to agent-facing prose fires with no comment in it; other markdown does not", async () => {
  const added = "Run the tests before you commit.";
  for (const path of ["/repo/CLAUDE.md", "/repo/sub/AGENTS.md", "/repo/CLAUDE.local.md", "C:\\repo\\.claude\\rules\\style.md", "/repo/.claude/commands/ship.md", "/repo/plugin/skills/x/SKILL.md", "/repo/plugin/skills/x/references/y.md", "/repo/.claude/agents/reviewer.md"])
    assert.equal(await lab().fires(...edit(path, "", added)), true, path);
  assert.equal(await lab().fires(...edit("/repo/docs/guide.md", "", added)), false);
  assert.equal(await lab().fires(...edit("/repo/CLAUDE.md", "Run the tests before you commit.\nUse pnpm.", "Run the tests before you commit.")), false, "a deletion adds nothing");
});

test("MultiEdit is judged on each edit's added lines", async () => {
  const edits = [
    { old_string: "a()", new_string: "b()" },
    { old_string: "c()", new_string: "// c runs last because it flushes the queue\nc()" },
  ];
  assert.equal(await lab().fires("MultiEdit", { file_path: "/repo/a.js", edits }), true);
  assert.equal(await lab().fires("MultiEdit", { file_path: "/repo/a.js", edits: edits.slice(0, 1) }), false);
});

test("it fires once per context: a second hit is quiet, a compaction rearms it, and each subagent gets its own", async () => {
  const { fires, compact } = lab();
  const hit = edit("/repo/a.ts", "x()", "// x first, so the cache is warm\nx()");
  assert.equal(await fires(...hit), true);
  assert.equal(await fires(...hit), false);
  assert.equal(await fires(...edit("/repo/CLAUDE.md", "", "Use pnpm.")), false);
  assert.equal(await fires(...hit, "agent-1"), true);
  assert.equal(await fires(...hit, "agent-1"), false);
  compact();
  assert.equal(await fires(...hit), true, "the lead's compaction rearms the lead");
  assert.equal(await fires(...hit, "agent-1"), false, "and leaves a subagent alone");
  compact("agent-1");
  assert.equal(await fires(...hit, "agent-1"), true);
});

test("prose check: off in the switchboard turns it off; on, or no line, leaves it on", async () => {
  const hit = edit("/repo/a.ts", "x()", "// x first, so the cache is warm\nx()");
  assert.equal(await lab("prose check: off\n").fires(...hit), false);
  assert.equal(await lab("prose check: on\n").fires(...hit), true);
  assert.equal(await lab("mode: solo\n").fires(...hit), true);
});

test("a throwaway file sends nothing and leaves the one note of the context for the project's code", async () => {
  const { fires } = lab();
  const comment = "// the loop below skips index zero\nconst a = 1";
  for (const file of [
    "C:\\Users\\me\\AppData\\Local\\Temp\\claude\\s\\1\\scratchpad\\probe.mjs",
    "/tmp/claude-501/scratchpad/probe.py",
    "/private/var/folders/x1/abc/T/claude/probe.ts",
    "/repo/.empstack/proto/a.ts",
  ])
    assert.equal(await fires(...write(file, comment)), false, file);
  assert.equal(await fires(...write("/repo/src/a.ts", comment)), true);
});

test("a temp or tmp folder inside a project holds the project's code, not scratch", async () => {
  for (const file of ["/repo/src/temp/a.ts", "C:\\proj\\tmp\\a.js", "/c/Users/me/Temp/proj/a.ts"])
    assert.equal(await lab().fires(...write(file, "// the loop below skips index zero\nconst a = 1")), true, file);
});
