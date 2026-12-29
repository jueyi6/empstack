import { test } from "node:test";
import assert from "node:assert/strict";
import { call, events, lab } from "./run.mjs";
import { SIMPLIFY, WORKER_KICKOFF, code, codeLab, kickoff, launched, moved, noReview, plan, ran, said, started, switches, task, todos, write } from "./finish-lab.mjs";

// bug review: a request that added 20 or more lines of code, its subagents' included, has a subagent that did not write them hunt for bugs.
test("Stop: 20 or more lines of code get one bug review per cycle, naming the files", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 15), ran(call("Edit", { file_path: "/home/u/lab/src/b.mjs", old_string: "x", new_string: code(10) }))];
  const note = stop(lines);
  assert.match(note, /^\[empstack finish check\]\n\nThis request added 25 lines of code to:\n- src\/a\.ts\n- src\/b\.mjs\nBefore you finish, have a subagent that did not write them hunt for bugs in this request's change to these files\./);
  assert.match(note, /`Switch: bug reviewer`/);
  assert.match(note, /gives it this text; if you may start no subagents, hunt with it yourself:\n/);
  assert.match(note, /- every failure of each read, write, spawn or external call: missing, refused, unreadable, partial, timeout, no answer, an answer of an unexpected type;\n/);
  assert.match(note, /Report only bugs you believe are real; no style notes\. Do not edit any file\./);
  assert.match(note, /Fix each bug it reports that holds up, minor ones included, each with a test you see fail first\. Leave one unfixed only when fixing it costs more than the bug, and say why in your reply\.$/);
  assert.equal(stop(lines), undefined);
  prompt("Next.", "p2");
  assert.match(stop([write("/home/u/lab/src/a.ts", 20)]), /added 20 lines of code to:/);
});

test("Stop: code in Python, Rust, Go or a shell script gets the bug review as TypeScript does", () => {
  for (const name of ["a.py", "a.rs", "a.go", "a.sh"]) {
    const { prompt, stop } = codeLab();
    prompt("Build it.", "p1");
    assert.match(stop([write(`/home/u/lab/src/${name}`, 20)]) ?? "", /added 20 lines of code to:/, name);
  }
});

test("Stop: under 20 lines of code, or code only outside the project, gets no bug review", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 19)]), undefined);
  assert.equal(stop([write("/tmp/scratch/probe.mjs", 300), write("/home/u/lab/README.md", 300), write("/home/u/lab/.empstack/prototypes/x/app.ts", 300)]), undefined);
});

// After a send-back the next stop carries stop_hook_active, which ends the turn unchecked, so both go back at once.
test("Stop: the bug review and simplify go back together, the review first", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 120)];
  assert.match(stop(lines), /added 120 lines of code to:\n- src\/a\.ts\n[\s\S]*say why in your reply\.\n\nThis request added 120 lines of code and never ran the `simplify` skill\./);
  assert.equal(stop(lines), undefined);
});

test("Stop: one file spelled two ways is named once", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const lines = [write("C:\\u\\lab\\src\\a.ts", 15), ran(call("Edit", { file_path: "c:/u/lab/src/A.ts", old_string: "x", new_string: code(10) }))];
  assert.match(stop(lines, { cwd: "C:\\u\\lab" }), /added 25 lines of code to:\n- src\\a\.ts\nBefore/);
});

test("Stop: a request whose lead already started a reviewer with the bug brief gets no second one", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const reviewer = call("Agent", { prompt: "Read /p/worker.md before anything else.\n\nSwitch: verifier\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:\n- other forms" });
  assert.equal(stop([write("/home/u/lab/src/a.ts", 30), reviewer]), undefined);
  prompt("Next.", "p2");
  const other = call("Agent", { prompt: "Read /p/worker.md before anything else.\n\nSwitch: verifier\n\nCheck that the diff matches the spec." });
  assert.match(stop([write("/home/u/lab/src/a.ts", 30), other]), /hunt for bugs/);
});

test("Stop: subagents' files are named too, and past 8 files the rest are counted", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const agents = { w1: [kickoff("Go."), ...Array.from({ length: 9 }, (_, i) => write(`/home/u/lab/src/f${i}.ts`, 3))] };
  const note = stop([write("/home/u/lab/src/a.ts", 3), launched("w1")], {}, agents);
  assert.match(note, /added 30 lines of code to:\n- src\/a\.ts\n- src\/f0\.ts\n(- src\/f\d\.ts\n){5}- src\/f6\.ts\n\.\.\.and 2 more files\.\n/);
});

test("Stop: a project folder given with a trailing slash still names its files from that folder", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.match(stop([write("C:\\u\\lab\\src\\a.ts", 30)], { cwd: "C:\\u\\lab\\" }), /to:\n- src\\a\.ts\n/);
});

test("Stop: solo mode, which starts no subagent unasked, or bug review: off skips the bug review", () => {
  for (const text of ["mode: solo\n", "bug review: off\n"]) {
    const { prompt, stop } = codeLab(switches(text));
    prompt("Build it.", "p1");
    assert.equal(stop([write("/home/u/lab/src/a.ts", 50)]), undefined, text);
  }
});

test("Stop: 100 or more lines of code without simplify get one continue per cycle", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const lines = [write("/home/u/lab/src/a.ts", 70), ran(call("Edit", { file_path: "/home/u/lab/src/b.mjs", old_string: "x", new_string: code(50) }))];
  assert.match(stop(lines), SIMPLIFY);
  assert.equal(stop(lines), undefined);
  prompt("Next.", "p2");
  assert.match(stop([write("/home/u/lab/src/a.ts", 120)]), SIMPLIFY);
});

test("Stop: under 100 code lines, docs and config, or files outside the project end the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 99)]), undefined);
  assert.equal(stop([call("Write", { file_path: "/home/u/lab/src/b.ts", content: `${code(99)}\n` })]), undefined);
  assert.equal(stop([write("/home/u/lab/README.md", 300), write("/home/u/lab/package.json", 300)]), undefined);
  assert.equal(stop([write("/tmp/scratch/probe.mjs", 300)]), undefined);
});

test("Stop: throwaway code under .empstack/, such as a prototype, does not count", () => {
  const { prompt, stop } = noReview();
  prompt("Prototype it.", "p1");
  assert.equal(stop([write("/home/u/lab/.empstack/prototypes/budget/app.ts", 300)]), undefined);
  assert.equal(stop([write("C:\\u\\lab\\.empstack\\prototypes\\budget\\app.ts", 300)], { cwd: "C:\\u\\lab" }), undefined);
});

test("Stop: failed and refused edits, and lines a Write kept from the file it replaced, are not added code", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const unread = write("/home/u/lab/src/a.ts", 60, { error: "File has not been read yet. Read it first before writing to it." });
  assert.equal(stop([unread, write("/home/u/lab/src/a.ts", 60)]), undefined);
  const refused = ran(call("Edit", { file_path: "/home/u/lab/src/b.ts", old_string: "x", new_string: code(120) }), { error: "The user doesn't want to proceed with this tool use." });
  assert.equal(stop([refused]), undefined);
  const old = code(150);
  const one = ran(call("Write", { file_path: "/home/u/lab/src/c.ts", content: old.replace("const v7 = 7;", "const v7 = 8;") }), { original: old });
  assert.equal(stop([one]), undefined);
});

test("Stop: a simplify call, a typed /simplify, or a reply that names simplify ends the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120), call("Skill", { skill: "simplify" })]), undefined);
  assert.equal(stop([{ ...kickoff("<command-name>/simplify</command-name>"), promptId: "p1" }, write("/home/u/lab/src/a.ts", 120)]), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120)], { last_assistant_message: "Skipped simplify: generated code." }), undefined);
});

test("Stop: code the lead's subagents wrote in this request counts toward the lines", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/src/a.ts", 20), launched("w1")], {}, { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 100)] }), SIMPLIFY);
});

test("Stop: lines from several subagents add up", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const agents = { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 60)], w2: [kickoff("Go."), write("/home/u/lab/src/c.ts", 60)] };
  assert.match(stop([launched("w1"), launched("w2")], {}, agents), /added 120 lines of code/);
});

test("Stop: simplify run by one of the lead's subagents, or a reply that names Simplify capitalized, ends the turn", () => {
  const { prompt, stop } = noReview();
  prompt("Build it.", "p1");
  const agent = { w1: [kickoff("Go."), write("/home/u/lab/src/b.ts", 100), call("Skill", { skill: "simplify" })], w2: [kickoff("Go."), write("/home/u/lab/src/c.ts", 10)] };
  assert.equal(stop([write("/home/u/lab/src/a.ts", 20), launched("w2"), launched("w1")], {}, agent), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 120)], { last_assistant_message: "Simplify is not needed: the code is generated." }), undefined);
});

test("Stop: a turn that ends on a question, or on a linked session it started or messaged, waits with its plan open", () => {
  const { prompt, stop } = lab();
  prompt("Do the thing.", "p1");
  const open = plan("completed", "in_progress", "pending");
  const ends = (text, ...calls) => stop([open, ...calls, said(text)], { last_assistant_message: text });
  assert.equal(ends("Two designs fit. Which one should I build?"), undefined);
  assert.equal(ends("남은 두 단계를 진행할지?\n"), undefined);
  assert.equal(ends("Started it; I review its commits when it reports.", ran(call("mcp__ccd_session__start_session", { prompt: "Goal: x." }))), undefined);
  assert.equal(ends("Sent.", ran(call("SendMessage", { to: "local_1a2b", message: "Fix the test too." }))), undefined);
  assert.match(ends("It could not start.", ran(call("mcp__ccd_session__start_session", { prompt: "Goal: x." }), { error: "refused" })), /- step 3 \(pending\)/);
  assert.match(ends("Is the first step done? Yes. Step 3 is next."), /- step 3 \(pending\)/);
  assert.match(ends("Sent.", call("SendMessage", { to: "worker-1", message: "go" })), /- step 3 \(pending\)/);
});

test("Stop: work this request started holds the checks, however Claude Code words its start; an id first seen in an earlier request does not", () => {
  const { prompt, stop } = lab();
  prompt("Run the build.", "p1");
  for (const [id, text] of [
    ["bth3yvow3", "Command did not complete within its 120s timeout and was moved to the background (ID: bth3yvow3). Output is being written to: /t/bth3yvow3.output."],
    ["bq2", "Command was manually backgrounded by user with ID: bq2. Output is being written to: /t/bq2.output."],
    ["wf3", "Workflow launched in background. Task ID: wf3\nTranscript dir: /t/x"],
    ["m4", "The call moved to the background as task m4."],
  ])
    assert.equal(stop([todos("pending"), started(text)], { background_tasks: [{ id, type: "shell", status: "running" }] }), undefined, text);
  const server = started("Command did not complete within its 120s timeout and was moved to the background (ID: srv1).");
  const tasks = [{ id: "srv1", type: "shell", status: "running" }];
  prompt("Now fix the bug.", "p2");
  assert.match(stop([server, kickoff("Now fix the bug."), todos("pending"), started("srv1 is still running")], { background_tasks: tasks }), /- step 1 \(pending\)/);
  assert.match(stop([kickoff("Now fix the bug."), todos("pending"), started("asrv12 done")], { background_tasks: tasks }), /- step 1 \(pending\)/);
});

test("SubagentStop: a suite the time limit moved to the background holds a background agent's checks", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const self = { id: events.SubagentStop.agent_id, type: "subagent", status: "running" };
  const lines = [kickoff(WORKER_KICKOFF), started("Command did not complete within its 120s timeout and was moved to the background (ID: bsh9).")];
  assert.equal(subStop(lines, { last_assistant_message: "Waiting.", background_tasks: [self, { id: "bsh9", type: "shell", status: "running" }] }), undefined);
});

test("Stop: tasks an interrupted request left are not sent back, unless this request took one up", () => {
  const { prompt, stop } = lab();
  prompt("Fix the typo.", "p2");
  const before = [kickoff("Migrate the users table."), task("1", "Write migration"), task("2", "Run it"), moved("1", "in_progress"), kickoff("[Request interrupted by user]"), kickoff("Fix the typo.")];
  assert.equal(stop([...before, task("3", "Fix typo"), moved("3", "completed"), said("Fixed.")]), undefined);
  assert.equal(stop([...before, moved("1", "deleted"), said("Dropped the migration.")]), undefined);
  const own = stop([...before, task("3", "Fix typo"), said("Started.")]);
  assert.match(own, /- Fix typo \(pending\)/);
  assert.doesNotMatch(own, /migration/);
  assert.match(stop([...before, moved("1", "completed"), said("Wrote it.")]), /open items:\n- Run it \(pending\)\n/);
});

test("Stop: a long line without a break takes no time to read for a question", () => {
  const { prompt, stop } = lab();
  for (const [i, word] of ["should `a` ", "please run ", "which one ", "ますか。", "# a\n\n", "\n\n\n"].entries()) {
    prompt("Do the thing.", `p${i}`);
    const text = word.repeat(15000);
    const start = Date.now();
    stop([plan("completed", "in_progress", "pending"), said(text)], { last_assistant_message: text });
    assert.ok(Date.now() - start < 3000, `${word}: ${Date.now() - start} ms`);
  }
});

test("Stop: a turn that ends by asking the person waits with its plan open, wherever the question stands in its closing lines", () => {
  const { prompt, stop } = lab();
  const ends = (text) => stop([plan("completed", "in_progress", "pending"), said(text)], { last_assistant_message: text });
  const waits = [
    "어느 쪽으로 할까요?\n\n1. A안: 빠름\n2. B안: 안전함",
    "정리했어요.\n\n어느 쪽으로 할까요?\n\n- A안: 빠름\n- B안: 안전함\n\n추천은 A안이에요.",
    "진행할까요? 답이 없으면 A안으로 합니다.",
    "배포 키가 없어요. 키를 어디에 두었는지 알려 주세요.",
    "둘 중 하나 골라줘.",
    "Delete the old table? (y/n)",
    "Which one do you want?\n\n| Option | Cost |\n| --- | --- |\n| A | 1 |",
    "Step 2 needs the API key. Let me know once it is in `.env`.",
    "I stopped before step 2: please confirm the table name.",
    "Which one should I build? With no answer I take A.\n\nSources: [Guide](https://a.test/x)",
    "Which one should I build?\n\nI would take A.\n\nSources:\n- [Guide](https://a.test/x)\n- https://b.test/y",
    "Which one should I build? I would take A.\nSources: [Guide v1. Setup](https://a.test/x), https://b.test/y",
    "어느 쪽으로 할까요?\n\n추천은 A안이에요.\n\n**출처:** [문서](https://a.test/x)",
    "어느 쪽으로 할까요?\n\n추천은 A안이에요.\n\n## 출처\n\n1. https://a.test/x\n2. https://b.test/y",
    "Sources: https://a.test/x\n- https://b.test/y\n\nWhich one should I build?",
    "どちらにしますか？返答がなければAで進めます。",
    "원하시는 쪽을 알려주시면 이어서 할게요.",
    "어느 쪽으로 갈지 정해 주시면 바로 진행하겠습니다.",
    "A로 갈지 B로 갈지 답 주시면 진행합니다.",
    "A안과 B안 중에 선택 부탁드려요.",
    "어느 쪽이 좋은지 말씀해 주세요. 그동안 2단계는 열어 둘게요.",
    "이 명령을 직접 실행해 주세요.\n\n```\nsudo systemctl restart x\n```",
    "I stopped before step 2. Whether to drop the table is your call.",
    "Tell me which one you want and I will go on.",
    "Should I look into why it failed? I can start now.",
    "Why did you set it to 5? I need to know before step 3.",
    "왜 실패했는지 더 파볼까요? 원하면 로그부터 봐요.",
    "왜 이 값을 5로 두셨나요? 알아야 3단계를 할 수 있어요.",
    "로그인해 주세요. 끝나면 이어서 진행합니다.",
    "`gh auth login`을 실행해 주세요. 로그인이 끝나야 다음 단계를 할 수 있습니다.",
    "아래 명령을 실행해 주세요.\n\n그 뒤 3단계를 이어서 하겠습니다.",
    "비밀번호를 입력해 주세요. 입력 후 엔터를 누르면 됩니다.",
    "키를 .env에 넣어 주시면 이어서 진행해요.",
    "어느 쪽으로 할지 알려줘요.",
    "진행해도 되는지 확인 바랍니다.",
    "That is your decision to make.",
    "Log in and tell me when it is done.",
    "I need your approval before I delete the table.",
    "Reply with A or B.",
    "Please run `gh auth login`, then I can go on.",
    "Waiting for your answer.",
    "It's up to you.",
    "What was the last version that worked? I need it to go on.",
    "Which should I use:\n- A\n- B",
    "결정해 주셔야 다음으로 가요.",
    "답을 기다리는 중이에요.",
    "진행할까요?~",
    "请选择 A 或 B。",
    "진행할까요?😊",
    "Which one do you want:\n\n- A\n- B",
    "Which database do you want me to use:\n- Postgres\n- SQLite\n\nI would take SQLite.",
    "Should I:\n\n1. drop the table\n2. keep it",
    "어느 쪽으로 할까요:\n\n- A\n- B",
    "어느 쪽으로 할까요?\n\n**A안** 빠르지만 위험해요. 되돌리기 어려워요.\n\n**B안** 느리지만 안전해요.\n\n추천은 B안이에요.",
    "어느 쪽으로 할까요?\n\n### A안\n빠름. 위험.\n\n### B안\n느림. 안전.",
    "Which way should I go?\n\n## Keep the queue\n\nIt works today. It is slow.\n\n## Drop the queue\n\nIt is fast. It needs a week.\n\nI would keep it.",
    "이 명령을 직접 실행해 주세요.\n\n```\nsudo systemctl restart x\n```\n\n끝나면 이어서 할게요.\n\n그동안 2단계는 열어 둘게요.",
    "Please run this:\n\n```\nsudo systemctl restart x\n```\n\nI'll continue once it is done.\n\nStep 2 stays open until then.",
    "Should I run this for you?\n\n```\nrm -r build\n```\n\nIt takes the old files away.\n\nThey come back with the next build.",
    "どちらにしますか。\n\n1. A\n2. B",
    "どちらにしますか。\n\n- A\n- B\n\nおすすめはAです。",
    "このまま進めてもよろしいでしょうか。",
    "どちらか選んでください。",
    "決まりましたらお知らせください。",
    "このコマンドを実行してください。",
    "Should I use `foo?`",
    "Two names fit. Do you want `foo` or **`bar?`**",
    "Is the cache on in your setup? Let me check the rest meanwhile.",
    "Is it fine to push to main? I will check CI after that.",
    "OK to drop the table? I'll verify the backup first.",
    "OK to drop the table? Let me check the backup now.",
    "Any preference between A and B? I'll look at the tests in the meantime.",
    "Which one is better? Let me test the rest while the build runs.",
    "What name do they use for the package? I'll look at the rest now.",
    "이 폴더를 지워도 되나요? 지우기 전에 백업은 확인하겠습니다.",
    "이 폴더를 지워도 되나요? 이제 백업을 확인해 볼게요.",
    "배포는 언제가 좋은가요? 그동안 로그를 확인하겠습니다.",
    "このまま進めていいですか？今からログを確認します。",
    "どちらにしますか？ログを確認してみます。",
    "어느 걸로 할까요?\n\n**A안**: 빨라요.\n\n**B안**: 안전해요.\n\n**C안**: 싸요.",
  ];
  const goesOn = [
    "앱을 다시 시작해 주세요. 남은 3단계는 이어서 할게요.",
    "README에 \"설치해 주세요\"라는 문구를 넣었어요. 다음은 2단계예요.",
    "에러 문구를 '키를 알려 주세요'로 바꿨어요. 이제 3단계를 할게요.",
    "버튼 글을 “하나를 골라 주세요.”로 고쳤습니다.",
    "3단계는 아직 안 했어요. 참고해 주세요.",
    "3단계를 이어서 할게요. 잠시만 기다려 주세요.",
    "이제 화면이 실패한 이유를 알려 줘요. 다음은 3단계예요.",
    "I made step 1 your choice of color. Next is step 3.",
    "It is your call that opens the port. Step 3 is next.",
    'The dialog now says "please confirm". Step 3 is next.',
    "Why did it fail? The path was wrong.",
    "왜 실패했을까요? 경로가 틀렸기 때문이에요.",
    "앱을 다시 시작해 주세요. 다음 단계는 이어서 할게요.",
    "The logs tell me what went wrong. I fix it now.",
    "The tests tell me when it breaks.",
    "What was the cause? A wrong path.",
    "원인이 뭐였을까요? 경로가 틀렸어요.",
    "Why did it fail? The path was wrong.\n\nFixed it.\n\nStep 3 is next.",
    "Fixed the `what now?` label. Step 3 is next.",
    "Reads https://a.test/x?y=1 now. Step 3 is next.",
    "```\nready?\n```\nStep 3 is next.",
    "1단계를 끝냈어요. 다음은 2단계예요.",
    "Step 3 is next.\n\nSources: https://a.test/what?",
    "Why did it fail? The path was wrong. Step 3 is next.\n\nSources: https://a.test/x",
    "なぜ失敗？パスが違った。直した。次は3です。",
    "なぜ失敗したのでしょうか。パスが違いました。",
    "ボタンを「選んでください」に直しました。次は3です。",
    "3を続けます。少々お待ちください。",
    "Now going to step 3: does the cache evict? Let me check that next.",
    "Is the cache stale? Now I'll look at the keys.",
    "캐시가 비워지나요? 확인해 볼게요.",
    "캐시가 비워지나요? 이제 코드를 확인하겠습니다.",
    "キャッシュは消えるのでしょうか？確認してみます。",
    "What changed?\n\n### Parser\nIt reads tabs.\n\n### CLI\nIt has a flag.",
    "What's next?\n\n**Step 3** The cache.\n\n**Step 4** The docs.",
    "Does it work?\n\n```\nok 1\n```\n\nYes.\n\nStep 3 is next.",
    "앱을 다시 시작해 주세요.\n\n```\nnpm start\n```\n\n남은 3단계는 이어서 할게요.\n\n2단계는 끝났어요.",
    "Renamed the test to `does it work?`",
    "Here is what I do next:\n\n- step 3",
  ];
  // Three plan reminders a request, so each text has a request of its own.
  for (const [i, text] of waits.entries()) {
    prompt("Do the thing.", `w${i}`);
    assert.equal(ends(text), undefined, text);
  }
  for (const [i, text] of goesOn.entries()) {
    prompt("Do the thing.", `g${i}`);
    assert.match(ends(text) ?? "", /- step 3 \(pending\)/, text);
  }
});
