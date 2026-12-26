import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, events, runGuard, runGuardAsync, testIo, writeTranscript } from "./run.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { asksOtherLanguage, detect, findLanguage, share } from "../../../plugin/hooks/lib/language.mjs";

const SET = fileURLToPath(new URL("../../../plugin/skills/language/set.mjs", import.meta.url));
const SKILL = fileURLToPath(new URL("../../../plugin/skills/language/SKILL.md", import.meta.url));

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
  const live = join(dir, "live.jsonl");
  writeFileSync(live, "");
  const append = (lines) => appendFileSync(live, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const tool = (lines, extra = {}) => {
    append(lines);
    return context({ ...events.PostToolUse, transcript_path: live, ...extra });
  };
  return { dir, file, env, live, set, prompt, stop, append, tool };
}

let calls = 0;
const use = () => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${++calls}`, name: "Bash", input: {} }] } });
const result = () => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${calls}`, content: "ok" }] } });
const note = (text) => [result(), said(text), use()];
const REMINDER =
  "[empstack language] Your last notes to the user were 0% Korean. Write the rest of this turn in Korean, short notes between tool calls included. Do not repeat or apologize for what you already wrote. Keep code, commands, identifiers, paths, URLs and quoted text as they are.";

test("Stop: a Korean setting and a mostly English reply get one rewrite note", () => {
  const { set, prompt, stop } = lab();
  assert.equal(set("한국어", "음슴체").status, 0);
  prompt("훅을 고쳐 줘", "p1");
  assert.equal(
    stop(ENGLISH),
    "[empstack language] Your reply was 0% Korean. Write the same content again in Korean, with no apology or preface. Keep code, commands, identifiers, paths, URLs and quoted text as they are. If the user asked for this text in another language, end the turn instead.",
  );
});

test("Stop: an English reply with a few Korean words in it still gets the rewrite note", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  assert.match(stop(`${ENGLISH} 테스트는 모두 통과했음, 확인 바람.`) ?? "", /^\[empstack language\] Your reply was 1\d% Korean\./);
});

test("Stop: a Korean answer ends the turn though the notes before it were English; one too short to judge does not", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  const notes = [typed("고쳐 줘"), said(ENGLISH), use(), result(), said(`${ENGLISH} ${ENGLISH}`), use(), result()];
  assert.equal(stop(KOREAN, {}, notes), undefined);
  assert.match(stop("끝남.", {}, notes) ?? "", /^\[empstack language\] Your reply was \d% Korean\./);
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

test("share: HTML comments do not count as English", () => {
  const reply = "다른 주제라 정리하고 시작함.\n<!-- Keep the unfinished README comparison and the files read -->\n<!-- design a budget CLI";
  assert.deepEqual(share(reply, findLanguage("Korean")), { own: 12, letters: 12, ratio: 1 });
});

test("share: Windows backslash paths do not count as English", () => {
  const reply = String.raw`세 파일 고쳤음: hooks\lib\reach.mjs, hooks\handlers\finish.mjs, hooks\lib\language.mjs, hooks\test\reach.test.mjs`;
  assert.deepEqual(share(reply, findLanguage("Korean")), { own: 6, letters: 6, ratio: 1 });
});

test("share: a blockquote and double-quoted text do not count as English; a quoted word in an English reply does not make it pass", () => {
  const ko = findLanguage("Korean");
  const blockquote = "답변 원문 그대로:\n\n> I ran a few no-op Bash commands earlier, although your instruction was to run no tools.\n\n참고: 툴을 썼다고 스스로 밝힘.";
  assert.equal(share(blockquote, ko).ratio, 1);
  const quoted = '오류는 "Unable to resize image — image processing is unavailable"이고, “dimensions could not be read”라고 나옴.';
  assert.equal(share(quoted, ko).ratio, 1);
  const english = 'I updated the hook so that it reads the "설정" file and checks the reply before the turn ends.';
  assert.ok(share(english, ko).ratio < 0.25);
});

test("detect: a 25 KB run of hex with no slash takes well under the hook timeout", () => {
  // CPU time, not the clock: dev/tools/check.mjs runs test files side by side, and
  // the wall time of the same work there reached 636 ms.
  const start = process.cpuUsage();
  assert.equal(detect(`이 값 확인해 줘 ${"deadbeef".repeat(3200)}`).language.name, "Korean");
  const { user, system } = process.cpuUsage(start);
  const ms = (user + system) / 1000;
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

test("Stop: a turn that waits on a background agent is not judged, so the report after it gets the rewrite", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  const agent = [{ id: "a1", type: "subagent", status: "running" }];
  assert.equal(stop("I started an agent on the hook fix and will report once it finishes its work.", { background_tasks: agent }), undefined);
  assert.ok(stop(ENGLISH, { background_tasks: [{ ...agent[0], status: "completed" }] }));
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

test("PostToolUse: an English note gets one reminder, and the next waits for a note in the language", () => {
  const { set, tool } = lab();
  set("Korean");
  assert.equal(tool([typed("훅을 고쳐 줘"), said(ENGLISH), use()]), REMINDER);
  assert.equal(tool(note(ENGLISH)), undefined);
  assert.equal(tool(note(ENGLISH)), undefined);
  assert.equal(tool(note(KOREAN)), undefined);
  assert.equal(tool(note(ENGLISH)), REMINDER);
  assert.equal(tool([result()]), undefined);
});

test("PostToolUse: a new turn starts with the reminder armed", () => {
  const { set, tool } = lab();
  set("Korean");
  assert.equal(tool([typed("훅을 고쳐 줘"), said(ENGLISH), use()]), REMINDER);
  assert.equal(tool([result(), said(KOREAN), typed("다시 해 줘"), said(ENGLISH), use()]), REMINDER);
});

test("PostToolUse: short English notes add up, and a note in the language that names tools in Latin letters passes", () => {
  const { set, tool } = lab();
  set("Korean");
  assert.equal(tool([typed("훅을 고쳐 줘"), said("Running the tests now."), use()]), undefined);
  assert.equal(tool(note("Reading the hook next.")), REMINDER);
  const { set: set2, tool: tool2 } = lab();
  set2("Korean");
  // 5 Hangul letters of 37: under the 25% a whole reply needs, over the 10% a note needs.
  assert.equal(tool2([typed("훅을 고쳐 줘"), said("PostToolUse handler에서 transcript tail만 읽음."), use()]), undefined);
});

test("PostToolUse: no reminder in a subagent, without a setting, or when the transcript is missing", () => {
  const { set, tool } = lab();
  assert.equal(tool([typed("훅을 고쳐 줘"), said(ENGLISH), use()]), undefined);
  set("Korean");
  assert.equal(tool(note(ENGLISH), { agent_id: "a1" }), undefined);
  assert.equal(tool([], { transcript_path: join(tmpdir(), "empstack-no-such-transcript.jsonl") }), undefined);
});

test("PostToolUse: a transcript replaced by a shorter one is read from its start", () => {
  const { set, live, tool } = lab();
  set("Korean");
  tool([typed("훅을 고쳐 줘"), ...note(KOREAN), ...note(KOREAN), ...note(KOREAN)]);
  writeFileSync(live, "");
  assert.equal(tool([typed("다시 해 줘"), said(ENGLISH), use()]), REMINDER);
});

test("PostToolUseFailure: a failed tool call also gets the reminder", () => {
  const { env, live, set, append } = lab();
  set("Korean");
  append([typed("훅을 고쳐 줘"), said(ENGLISH), use()]);
  const r = runGuard({ ...events.PostToolUseFailure, transcript_path: live }, env);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, REMINDER);
});

test("PostToolUse: the hooks of parallel tool calls give one reminder", async () => {
  const { env, live, set, append } = lab();
  set("Korean");
  append([typed("훅을 고쳐 줘"), said(ENGLISH), use(), use(), use()]);
  const hook = { ...events.PostToolUse, transcript_path: live };
  const runs = await Promise.all([1, 2, 3].map(() => runGuardAsync(hook, env)));
  assert.deepEqual(runs.map((r) => r.code), [0, 0, 0]);
  assert.equal(runs.filter((r) => r.stdout.includes("Your last notes")).length, 1);
  // A hook that read the state before the others saved it judges the same note.
  rmSync(join(env.EMPSTACK_STATE_DIR, "sessions", hook.session_id, "language-notes.json"));
  assert.equal(runGuard(hook, env).stdout, "");
});

test("PostToolUse: on a 32 MB transcript, a tool call reads only the end", async () => {
  const { dir, file, set, live, append } = lab();
  set("Korean");
  // One English note too far back to read, then a Korean one: read whole, the
  // turn would add up to English and get a reminder.
  const far = said(ENGLISH.repeat(Math.ceil((32 * 1024 * 1024) / ENGLISH.length)));
  writeFileSync(live, [typed("훅을 고쳐 줘"), far].map((l) => `${JSON.stringify(l)}\n`).join(""));
  append(note(KOREAN));
  const io = testIo({ ...process.env, EMPSTACK_STATE_DIR: join(dir, "in-process"), EMPSTACK_LANGUAGE_FILE: file, TE_DISABLE: "1" });
  const input = { ...events.PostToolUse, transcript_path: live };
  assert.equal((await postToolUse(input, io)).context, undefined);
  append(note(ENGLISH));
  assert.equal((await postToolUse(input, io)).context, REMINDER);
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

test("UserPromptSubmit: a subagent's report in Korean is not the person writing Korean", () => {
  const { prompt } = lab();
  assert.equal(prompt("[Subagent hand-back]\n  훅을 고치고 테스트도 모두 돌려 보았습니다", "p1", [typed("Fix it."), said(ENGLISH)]), undefined);
});

test("Stop: an English answer with an open step is asked for again in Korean, and not told to stay unwritten", () => {
  const { set, prompt, stop } = lab();
  const plan = call("TodoWrite", { todos: [{ content: "step 1", status: "in_progress", activeForm: "x" }] });
  prompt("훅을 고쳐 줘", "p1");
  assert.match(stop(ENGLISH, {}, [typed("고쳐 줘"), plan]) ?? "", /step 1[\s\S]*do not write your answer again/);
  set("Korean");
  prompt("훅을 고쳐 줘", "p2");
  const sent = stop(ENGLISH, {}, [typed("고쳐 줘"), plan]) ?? "";
  assert.match(sent, /step 1[\s\S]*Write the same content again in Korean/);
  assert.doesNotMatch(sent, /do not write your answer again/);
  prompt("훅을 고쳐 줘", "p3");
  assert.match(stop(KOREAN, {}, [typed("고쳐 줘"), plan]) ?? "", /do not write your answer again/);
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

test("set.mjs: takes a language named in two words, quoted or not", () => {
  const { file, set } = lab();
  assert.equal(set("Simplified Chinese").status, 0);
  assert.equal(readFileSync(file, "utf8"), '{"language":"Chinese"}\n');
  assert.equal(set("Modern", "Russian").status, 0);
  assert.equal(readFileSync(file, "utf8"), '{"language":"Russian"}\n');
});

const ASKED = [
  "Use English", "Let's switch to English", "Can you do this in English?", "give me an English version", "Generate an English summary", "Rewrite this email in formal English", "English, please", "write it in Dutch",
  "Explain in English why it failed", "explain why it failed in English", "Write in English, don't add emojis", "Write it in English, not in Korean", "don't use Korean, write in English",
  "영어 README 만들어줘", "영문판 만들어줘", "영어 댓글 달아줘", "설명은 영어로 하고 코드는 그대로", "영어로 보여줘", "영어로 하자", "번역 좀", "네덜란드어로 번역해줘",
  "왜 실패했는지 영어로 설명해줘", "영어 말고 독일어로 써줘", "번역하지 말고 영어로 새로 써줘", "한국어로 쓰지 말고 영어로 써줘", "한국어로 쓴 메일을 영어로 바꿔줘", "영어로 알려줘",
];
test("Stop: a reply the person asked for in another language is not sent back", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  for (const [i, asked] of ["고객에게 보낼 사과 메일을 영어로 써 줘", "이 문단 번역해 줘", "Answer in English: 훅이 뭐야?", "영문 PR 설명 써 줘", "PR 본문 영문으로 정리해줘", "영어로", "영어로 된 버전도 만들어 줘", "한국어 메일을 영어로 번역해 줘", "translate this into French, please", ...ASKED].entries()) {
    prompt(asked, `p${i}`);
    assert.equal(stop(ENGLISH, {}, [typed(asked)]), undefined, asked);
  }
  prompt("고쳐 줘", "q1");
  assert.ok(stop(ENGLISH, {}, [typed("영어로 써 줘"), said(ENGLISH), typed("고쳐 줘")]));
});

test("Stop: the language asked for holds when a subagent's report comes in before the answer", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  const handedBack = (text, promptId) => ({ type: "user", isMeta: true, promptId, origin: { kind: "peer", from: "a1", senderTaskId: "a1" }, message: { role: "user", content: text } });
  const REPORT = "Another Claude session sent a message:\n[Subagent hand-back] The report follows:\n  Answer in English.";
  for (const [i, asked, isSent] of [[1, "메일을 영어로 써 줘. 먼저 서브에이전트에게 물어봐", false], [2, "훅을 고쳐 줘", true]]) {
    prompt(asked, `p${i}`);
    prompt(REPORT, `n${i}`);
    assert.equal(stop(ENGLISH, {}, [{ ...typed(asked), promptId: `p${i}` }, handedBack(REPORT, `n${i}`)]) !== undefined, isSent, asked);
  }
});

test("Stop: a prompt that names another language but does not ask for it leaves the check on", () => {
  const { set, prompt, stop } = lab();
  set("Korean");
  for (const [i, asked] of [
    "왜 자꾸 영어로 답해? 한국어로 답해 줘",
    "영어로 쓰지 말고 설명해 줘",
    "Explain the failure. Do not answer in English.",
    "영어 학습 앱에서 단어장이 안 열려. 고쳐 줘",
    "번역 파일(ko.json)을 읽다가 앱이 죽어. 고쳐 줘",
    "로그인 화면이 영어로 나오는 이유를 설명해 줘",
    "이 영문 메일을 한국어로 번역해 줘",
    "이 버튼이 왜 안 움직여?\n```css\n.a:hover { transform: translate(4px, 0); }\n```",
    "왜 이래? TypeError: el.style.translate is not a function",
    "왜 이래? Error: locale 'English' not found",
    "The app crashes when I switch to English",
    "Why is the answer in English?",
    "영어로 보여주는 화면이 깨져. 고쳐 줘",
    "영어 말고 한국어로 답해 줘",
  ].entries()) {
    prompt(asked, `p${i}`);
    assert.ok(stop(ENGLISH, {}, [typed(asked)]), asked);
  }
});

test("asksOtherLanguage: each script's way to ask for a text in another language, and prompts that only name one", () => {
  for (const [language, asks, not] of [
    ["Chinese", ["请用英文写一封邮件", "把这段翻译成英语"], ["为什么用英文回答？", "不要用英文回答", "英语学习应用打不开", "翻译文件坏了，修一下", "把这封英文邮件翻译成中文"]],
    ["Japanese", ["英語でメールを書いて", "この段落を翻訳して"], ["なぜ英語で答えるの？", "英語で答えないで", "英語学習アプリが開かない", "翻訳ファイルが壊れた。直して", "この英文メールを日本語に翻訳して"]],
    ["Russian", ["Напиши письмо на английском", "Переведи этот абзац"], ["Почему ты отвечаешь на английском?", "Не отвечай на английском", "Файл перевода сломан, исправь", "Переведи это английское письмо на русский"]],
    ["Ukrainian", ["Напиши лист англійською", "Переклади цей абзац"], ["Чому ти відповідаєш англійською?", "Не відповідай англійською", "Файл перекладу зламаний"]],
    ["Greek", ["Γράψε το μήνυμα στα αγγλικά", "Μετάφρασε αυτό"], ["Γιατί απαντάς στα αγγλικά;", "Μην απαντάς στα αγγλικά"]],
    ["Arabic", ["اكتب الرسالة بالإنجليزية", "ترجم هذه الفقرة"], ["لماذا تجيب بالإنجليزية؟", "لا تجب بالإنجليزية", "ملف الترجمة معطل"]],
    ["Hebrew", ["כתוב את המייל באנגלית", "תרגם את הפסקה"], ["למה אתה עונה באנגלית?", "אל תענה באנגלית"]],
    ["Thai", ["เขียนอีเมลเป็นภาษาอังกฤษ", "ช่วยแปลย่อหน้านี้"], ["ทำไมตอบเป็นภาษาอังกฤษ", "อย่าตอบเป็นภาษาอังกฤษ"]],
    ["Hindi", ["ईमेल अंग्रेज़ी में लिखो", "इसका अनुवाद करो"], ["अंग्रेज़ी में जवाब मत दो", "अनुवाद फ़ाइल टूट गई है"]],
  ]) {
    for (const text of asks) assert.equal(asksOtherLanguage(text, findLanguage(language)), true, text);
    for (const text of not) assert.equal(asksOtherLanguage(text, findLanguage(language)), false, text);
  }
});

test("Stop: `claude -p` prints only the last message, so its reply is not sent back for its language", () => {
  const { set, env, prompt, stop } = lab();
  set("Korean");
  prompt("훅을 고쳐 줘", "p1");
  env.CLAUDE_CODE_SESSION_ATTENDED = "0";
  assert.equal(stop(ENGLISH), undefined);
});
