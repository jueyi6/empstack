import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { events, runGuard, writeTranscript } from "./run.mjs";
import { detect, findLanguage, share } from "../lib/language.mjs";

const SET = fileURLToPath(new URL("../../skills/language/set.mjs", import.meta.url));
const SKILL = fileURLToPath(new URL("../../skills/language/SKILL.md", import.meta.url));

const typed = (content) => ({ type: "user", message: { role: "user", content } });
const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });

const ENGLISH = "I updated the hook so that it reads the settings file and checks the reply before the turn ends.";
const KOREAN = "훅이 설정 파일을 읽고 턴이 끝나기 전에 답변을 확인하도록 고쳤음. 테스트도 모두 통과했음.";

function lab() {
  const dir = mkdtempSync(join(tmpdir(), "empstack-language-"));
  const file = join(dir, "empstack", "language.json");
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), EMPSTACK_LANGUAGE_FILE: file };
  let n = 0;
  const transcript = (lines) => writeTranscript(join(dir, `t${n++}.jsonl`), lines);
  const context = (stdin) => {
    const r = runGuard(stdin, env);
    assert.equal(r.code, 0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : undefined;
  };
  const set = (...args) => spawnSync(process.execPath, [SET, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
  const prompt = (prompt, prompt_id, lines = [], extra = {}) =>
    context({ ...events.UserPromptSubmit, prompt, prompt_id, transcript_path: transcript(lines), ...extra });
  const stop = (reply, extra = {}, before = [typed("고쳐 줘")]) =>
    context({ ...events.Stop, transcript_path: transcript([...before, said(reply)]), last_assistant_message: reply, ...extra });
  return { file, set, prompt, stop };
}

test("Stop: a Korean setting and a mostly English reply get one rewrite note", () => {
  const { set, prompt, stop } = lab();
  assert.equal(set("한국어", "음슴체").status, 0);
  prompt("훅을 고쳐 줘", "p1");
  assert.equal(
    stop(ENGLISH),
    "[empstack language] Your reply was 0% Korean. Write the same content again in Korean, with no apology or preface. Keep code, commands, identifiers, paths, URLs and quoted text as they are.",
  );
});

test("Stop: a Korean reply, or one too short to judge, ends the turn", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  assert.equal(stop(KOREAN), undefined);
  assert.equal(stop("Done. See `index.ts`."), undefined);
});

test("Stop: code blocks, inline code, URLs and paths do not count as English", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  const reply = [
    "설정 파일을 읽도록 고쳤음.",
    "```js\nexport function Stop(input) { return readSettings() ? check(input) : undefined; }\n```",
    "`node tools/check.mjs` 통과함. C:\\Users\\me\\project\\hooks\\handlers\\language.mjs, /usr/local/lib/node_modules/empstack/hooks 참고.",
    "https://docs.example.com/hooks/reference/stop-event",
  ].join("\n");
  assert.equal(stop(reply), undefined);
});

test("share: Windows backslash paths do not count as English", () => {
  const reply = String.raw`세 파일 고쳤음: hooks\lib\reach.mjs, hooks\handlers\finish.mjs, hooks\lib\language.mjs, hooks\test\reach.test.mjs`;
  assert.deepEqual(share(reply, findLanguage("Korean")), { own: 6, letters: 6, ratio: 1 });
});

test("detect: a 25 KB run of hex with no slash takes well under the hook timeout", () => {
  const start = performance.now();
  assert.equal(detect(`이 값 확인해 줘 ${"deadbeef".repeat(3200)}`).language.name, "Korean");
  const ms = performance.now() - start;
  assert.ok(ms < 200, `${Math.round(ms)} ms`);
});

test("Stop: at most one rewrite per prompt, even when another check continued the turn", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  assert.ok(stop(ENGLISH, { stop_hook_active: true }));
  assert.equal(stop(ENGLISH), undefined);
  prompt("다시 해 줘", "p2");
  assert.ok(stop(ENGLISH));
});

test("Stop: only the turn that just ended is judged, after a message from another session or a task notification", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  const peer = { type: "user", isMeta: true, origin: { kind: "peer" }, message: { role: "user", content: "Another Claude session sent a message: done." } };
  const notification = { type: "user", origin: { kind: "task-notification" }, message: { role: "user", content: "<task-notification>done</task-notification>" } };
  const notes = [typed("고쳐 줘"), said(ENGLISH), said(ENGLISH)];
  prompt("Another Claude session sent a message: done.", "p2");
  assert.equal(stop(KOREAN, {}, [...notes, peer]), undefined);
  prompt("Another Claude session sent a message: done.", "p3");
  assert.equal(stop(KOREAN, {}, [...notes, notification]), undefined);
  assert.ok(stop(ENGLISH, {}, [typed("고쳐 줘"), said(KOREAN), peer]));
});

test("the setting names only the language, and an unreadable one turns the check off", () => {
  const { file, set, prompt, stop } = lab();
  set("한국어", "음슴체");
  assert.equal(readFileSync(file, "utf8"), '{"language":"Korean"}\n');
  writeFileSync(file, "not json");
  prompt("훅을 고쳐 줘", "p1");
  assert.equal(stop(ENGLISH), undefined);
});

test("Stop: no settings file, no check", () => {
  const { prompt, stop } = lab();
  prompt("훅을 고쳐 줘", "p1");
  assert.equal(stop(ENGLISH), undefined);
});

const englishBefore = [typed("hi"), said(ENGLISH)];

test("UserPromptSubmit: a Korean prompt after an English reply gets the offer, once per session", () => {
  const { prompt } = lab();
  assert.equal(
    prompt("이 훅이 무엇을 하는지 설명해 줘", "p2", englishBefore),
    `[empstack language] The user writes in Korean, but your last reply was in English. Answer in Korean now. In this reply, offer once, in Korean, to turn on empstack's check that sends a reply written in English back to be rewritten in Korean, in every session. On their yes, read ${SKILL} and follow it with Korean.`,
  );
  assert.equal(prompt("이 훅이 무엇을 하는지 다시 설명해 줘", "p3", englishBefore), undefined);
});

test("UserPromptSubmit: the offer reads the reply before the new prompt, whether or not the prompt is logged yet", () => {
  const { prompt } = lab();
  assert.ok(prompt("이 훅이 무엇을 하는지 설명해 줘", "p2", [...englishBefore, typed("이 훅이 무엇을 하는지 설명해 줘")]));
});

test("UserPromptSubmit: no offer for an English prompt, a reply already in Korean, a subagent, or a settings file", () => {
  const { set, prompt } = lab();
  assert.equal(prompt("Explain what this hook does, please.", "p1", englishBefore), undefined);
  assert.equal(prompt("이 훅이 무엇을 하는지 설명해 줘", "p2", [typed("hi"), said(KOREAN)]), undefined);
  assert.equal(prompt("이 훅이 무엇을 하는지 설명해 줘", "p3", englishBefore, { agent_id: "a1" }), undefined);
  set("Korean");
  assert.equal(prompt("이 훅이 무엇을 하는지 설명해 줘", "p4", englishBefore), undefined);
});

test("UserPromptSubmit: kana reads as Japanese, Han alone as Chinese, Cyrillic as its group", () => {
  assert.match(lab().prompt("このフックが何をするのか説明してください", "p1", englishBefore), /writes in Japanese,/);
  assert.match(lab().prompt("请解释一下这个钩子是做什么的", "p1", englishBefore), /writes in Chinese,/);
  assert.match(
    lab().prompt("Объясни, пожалуйста, что делает этот хук", "p1", englishBefore),
    /writes in a Cyrillic-script language \(Russian, Ukrainian, Bulgarian, Serbian\).*follow it with their language\./,
  );
});

test("set.mjs: refuses a Latin-script language, writes a native name, and turns off", () => {
  const { file, set } = lab();
  const spanish = set("Español");
  assert.equal(spanish.status, 2);
  assert.match(spanish.stdout, /Latin letters/);
  assert.equal(existsSync(file), false);
  assert.equal(set("日本語").status, 0);
  assert.equal(readFileSync(file, "utf8"), '{"language":"Japanese"}\n');
  assert.equal(set("off").status, 0);
  assert.equal(existsSync(file), false);
});
