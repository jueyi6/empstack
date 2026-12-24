import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boundary, events, runGuard, startNote, writeTranscript } from "./run.mjs";

// Budget: the 1,186-character note (2026-12-19, the plugin folder counted as `<plugin>`) plus 10%. A change that needs more raises it here, on purpose, so every session's cost is a choice.
const BUDGET = 1305;
const ROOT = /`([^`]+)\/skills`/.exec(startNote)?.[1];

test("every file the session-start note names is there", () => {
  const files = [...startNote.matchAll(/`([\w/-]+\.md)`/g)].map((m) => m[1]);
  assert.equal(files.length, 6);
  assert.deepEqual(files.filter((file) => !existsSync(join(ROOT, "skills", file))), []);
});

test(`the session-start note, TokenEconomizer's part with it, stays within ${BUDGET} characters`, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-note-"));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const env = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
    EMPSTACK_SWITCHES_FILE: join(dir, "no-switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "no-language.json"),
  };
  const input = { ...events.SessionStart, source: "startup", cwd: repo };

  const { code, stdout, stderr } = runGuard(input, env);
  assert.equal(code, 0, stderr);
  const note = JSON.parse(stdout).hookSpecificOutput.additionalContext.replaceAll(ROOT, "<plugin>");
  assert.ok(note.length <= BUDGET, `the session-start note is ${note.length} characters, over the budget of ${BUDGET}:\n${note}`);
});

test("SessionStart: a resumed or forked session that still holds the note gets no second one", () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-note-"));
  const noted = { type: "attachment", attachment: { type: "hook_additional_context", content: [startNote], hookName: "SessionStart:startup" } };
  const start = (source, ...lines) => runGuard({ ...events.SessionStart, source, transcript_path: writeTranscript(join(dir, "t.jsonl"), lines) }).stdout;
  assert.equal(start("resume", noted), "");
  assert.equal(start("fork", noted), "");
  assert.match(start("resume", noted, boundary), /engineering workflow/);
  assert.equal(start("resume", noted, boundary, noted), "");
  assert.match(start("resume", { ...noted, attachment: { ...noted.attachment, content: [startNote.replace("empstack is", "empstack was")] } }), /engineering workflow/);
  assert.match(start("compact", noted), /engineering workflow/);
});
