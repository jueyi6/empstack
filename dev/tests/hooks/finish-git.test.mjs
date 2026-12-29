import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stop as stopCheck } from "../../../plugin/hooks/lib/finish.mjs";
import { call, events, lab, testIo, writeTranscript } from "./run.mjs";
import { APP_NOTE, HANDED_BACK, HEREDOC, PROJECT, bash, checkout, code, codeLab, from, kickoff, launched, plan, ran, reportLab, reviewed, said, switches, write } from "./finish-lab.mjs";

test("Stop: lines that were taken back, by whatever means, are not reviewed", () => {
  for (const command of ["git checkout -- src/a.ts", "git stash", "sed -i '/const v/d' src/a.ts", "node undo.mjs"]) {
    const { dir, put, edit, sh } = checkout();
    const lines = [edit("run();", `run();\n${code(60)}`)];
    assert.equal(reviewed(lines, dir), "60");
    put("src/a.ts", "run();\n");
    assert.equal(reviewed([...lines, sh(command)], dir), undefined, command);
  }
  const { dir, put, edit } = checkout();
  const lines = [edit("run();", `run();\n${code(60)}`)];
  put("src/a.ts", `run();\n${code(25)}\n`);
  assert.equal(reviewed(lines, dir), "25");
  // Looking lines up in a file of several MB takes seconds, so there all of them count.
  put("src/a.ts", "run();\n".repeat(200_000));
  assert.equal(reviewed(lines, dir), "60");
});

test("Stop: lines that a formatter wrote anew, or that went to a commit on another branch, are reviewed", () => {
  const { dir, put, edit, sh } = checkout();
  const calls = Array.from({ length: 30 }, (_, i) => `  const { a${i}, b${i} } = await load('file${i}', { deep: true })`).join("\n");
  const lines = [edit("run();", `async function all() {\n${calls}\n}\nrun();`)];
  put("src/a.ts", readFileSync(join(dir, "src/a.ts"), "utf8").replaceAll("'", '"').replace(/await load\((.*), \{ deep: true \}\)/g, "await load(\n    $1,\n    { deep: true },\n  );").replaceAll("\n", "\r\n"));
  assert.equal(reviewed(lines, dir), "32");
  put("src/a.ts", "run();\n");
  assert.equal(reviewed([...lines, sh("git switch -c feat && git commit -qam feat && gh pr create --fill && git switch main")], dir), "32");
  assert.equal(reviewed([...lines, sh("git commit -qam feat"), sh("git checkout main")], dir), "32");
  assert.equal(reviewed([...lines, sh("git checkout -- src/a.ts; git commit -qam docs")], dir), undefined);
  for (const command of ["git commit -qam 'Fix checkout flow'", "git commit -qam 'Add a switch for x'", "git commit -qam docs; git checkout src/a.ts", "git commit -qam docs; git checkout .", "git commit -qam docs; git checkout HEAD~1 -- src"])
    assert.equal(reviewed([...lines, sh(command)], dir), undefined, command);
  for (const command of ["git commit -qam x; git checkout -b feat/a.b", "git -C . -c user.name=t commit -qam x && git -C \"$PWD\" switch -", "git --no-pager commit -qam x\ngit checkout main"])
    assert.equal(reviewed([...lines, sh(command)], dir), "32", command);
});

test("Stop: a heredoc whose call then failed counts by what it left in the file", () => {
  const { dir, put, sh } = checkout();
  const lines = [sh(`${HEREDOC(30)}\nnode --test`, { error: "Exit code 1\nnot ok 1 - adds" })];
  assert.equal(reviewed(lines, dir), undefined, "the shell never came to the write");
  put("src/a.ts", `${code(30)}\n`);
  assert.equal(reviewed(lines, dir), "30");
  assert.equal(reviewed([sh(HEREDOC(30), { error: "Permission to use Bash has been denied." })], dir), undefined);
});

test("Stop: a heredoc over a file that was there counts the lines it changed", () => {
  const { dir, put, git, sh } = checkout({ "src/a.ts": `${code(300)}\n` });
  const at = (lines) => [{ ...kickoff("Build it."), promptId: "p1", timestamp: "2026-02-01T00:00:00.000Z" }, ...lines];
  const write = (text) => {
    put("src/a.ts", `${text}\n`);
    return at([sh(`cat > src/a.ts <<'EOF'\n${text}\nEOF`)]);
  };
  assert.equal(reviewed(write(code(300).replace("v7 = 7", "v7 = 8")), dir), undefined);
  const more = write(`${code(300)}\n${code(25).replaceAll("v", "z")}`);
  assert.equal(reviewed(more, dir), "25");
  git("commit", "-qam", "more");
  assert.equal(reviewed(more, dir), "25", "committed in the request");
  assert.equal(reviewed([...more, sh("git commit -qam more && git switch -c feat")], dir), "25", "with a branch after it");
});

test("Stop: lines that a heredoc appended all count, though the file held the same ones", () => {
  for (const head of ["cat >> src/a.ts", "tee -a src/a.ts"]) {
    const { dir, put, sh } = checkout({ "src/a.ts": `${code(30)}\n` });
    put("src/a.ts", `${code(30)}\n${code(30)}\n`);
    assert.equal(reviewed([sh(`${head} <<'EOF'\n${code(30)}\nEOF`)], dir), "30", head);
  }
});

test("Stop: a heredoc in a request that made the first commit, or checked another branch out, counts by the commit from before the request", async () => {
  const at = (timestamp, ...lines) => [{ ...kickoff("Build it."), promptId: "p1", timestamp }, ...lines];
  const fresh = checkout();
  rmSync(join(fresh.dir, ".git"), { recursive: true, force: true });
  fresh.put("src/a.ts", `${code(30)}\n`);
  fresh.git("init", "-q");
  fresh.git("add", "-A");
  fresh.git("commit", "-qm", "first");
  assert.equal(reviewed(at("2026-02-01T00:00:00.000Z", fresh.sh(HEREDOC(30))), fresh.dir), "30", "the first commit is the request's own");

  const { dir, put, git, sh } = checkout();
  git("checkout", "-qb", "other");
  put("src/a.ts", `${code(30)}\n`);
  git("commit", "-qam", "other");
  git("checkout", "-q", "-");
  const began = new Date().toISOString();
  // git keeps times in whole seconds.
  await new Promise((done) => setTimeout(done, 1100));
  git("checkout", "-q", "other");
  assert.equal(reviewed(at(began, sh("git checkout other"), sh(HEREDOC(30))), dir), undefined, "the file was so on that branch");
});

test("Stop: heredocs over many files take a few git calls, and count in full when git does not answer", async () => {
  const names = ["src/한글 이름.ts", "src/a[1].ts", ...Array.from({ length: 118 }, (_, i) => `src/f${i}.ts`)];
  const { dir, put, sh } = checkout(Object.fromEntries(names.map((name) => [name, `${code(30)}\n`])));
  put(names[0], `${code(30)}\n${code(25).replaceAll("v", "z")}\n`);
  const lines = [{ ...kickoff("Build it."), promptId: "p1", timestamp: "2026-02-01T00:00:00.000Z" }, ...names.map((name, i) => sh(`cat > '${name}' <<'EOF'\n${code(30)}\n${i ? "" : `${code(25).replaceAll("v", "z")}\n`}EOF`)).flat()];
  const ask = async (git) => {
    const state = mkdtempSync(join(tmpdir(), "empstack-state-"));
    const io = testIo({ ...process.env, EMPSTACK_STATE_DIR: state, EMPSTACK_SWITCHES_FILE: join(state, "none.md"), CLAUDE_CODE_SESSION_ATTENDED: "1" });
    const waits = [];
    const transcript_path = writeTranscript(join(state, "t.jsonl"), lines);
    const sent = await stopCheck({ session_id: "s", cwd: dir, transcript_path }, { ...io, git: (args, ms) => (waits.push(ms), git(args, ms, io)) });
    return { n: /added (\d+) lines of code/.exec(sent?.context ?? "")?.[1], waits };
  };
  const answered = await ask((args, ms, io) => io.git(args, ms));
  assert.equal(answered.n, "25");
  assert.ok(answered.waits.length < 10, `${answered.waits.length} git calls`);
  const silent = await ask((args, ms) => new Promise((done) => setTimeout(done, Math.min(ms, 50))));
  assert.equal(silent.n, String(30 * names.length + 25));
  assert.ok(silent.waits.reduce((sum, ms) => sum + ms, 0) < 10_000, `${silent.waits}`);
});

test("Stop: a request whose shell ended outside the checkout still has its code reviewed", () => {
  const { prompt, stop } = codeLab();
  const began = { ...kickoff("Build it."), promptId: "p1", cwd: "/home/u/lab" };
  const review = (file, extra) => stop([began, write(file, 30)], extra);
  prompt("Build it.", "p1");
  assert.match(review("/home/u/lab/src/a.ts", { cwd: "/tmp/probe" }) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/);
  prompt("Build it.", "p2");
  assert.equal(review("/home/u/other/src/a.ts", { cwd: "/tmp/probe" }), undefined);
  // A session that began in the home folder does not make all of it the project.
  assert.equal(stop([{ ...began, cwd: "/home/u" }, write("/home/u/tools/src/a.ts", 30)], { cwd: "/home/u/lab" }), undefined);
});

test("Stop: code in another worktree of the checkout is reviewed, and that of another repository is not", () => {
  const { dir, git } = checkout();
  const tree = `${dir}-wt`;
  git("worktree", "add", "-q", tree);
  const other = checkout().dir;
  const added = (into, cwd) => {
    writeFileSync(join(into, "src/b.ts"), `${code(30)}\n`);
    const { prompt, stop } = lab();
    prompt("Build it.", "p1");
    return stop([write(`${into}/src/b.ts`, 30)], { cwd }) ?? "";
  };
  assert.ok(added(tree, dir).includes(`added 30 lines of code to:\n- ${tree}/src/b.ts\n`));
  assert.ok(added(dir, tree).includes(`added 30 lines of code to:\n- ${dir}/src/b.ts\n`));
  assert.match(added(tree, join(tree, "src")), /added 30 lines of code to:\n- src\/b\.ts\n/);
  assert.equal(added(other, dir), "");
  // git writes real paths; the session may stand in the checkout through a link, or in Windows' short names.
  const link = `${dir}-link`;
  symlinkSync(dir, link, "junction");
  assert.ok(added(tree, link).includes(`added 30 lines of code to:\n- ${tree}/src/b.ts\n`), "through a link");
});

test("Stop: a prompt typed over the end of a turn is a request of its own, with checks of its own", () => {
  const { prompt, stop, context } = codeLab();
  const starts = (text, prompt_id) => context({ ...events.UserPromptSubmit, hook_event_name: "TurnStart", prompt: text, prompt_id });
  const wrote = (id) => [{ ...kickoff("Build it."), promptId: id }, write("/home/u/lab/src/a.ts", 30)];
  prompt("Build it.", "p1");
  starts("Build it.", "p1");
  assert.match(stop(wrote("p1")) ?? "", /added 30 lines of code/);
  // Claude Code gives the prompt the running turn's id as it is typed, and an id of its own as its turn starts.
  prompt("Now the other one.", "p1");
  assert.equal(stop(wrote("p1")), undefined);
  starts("Now the other one.", "p2");
  assert.match(stop([...wrote("p1"), ...wrote("p2")]) ?? "", /added 30 lines of code/);
  // A task's notice goes on with the request that started the task, and so does a turn with no prompt.
  starts("<task-notification>done</task-notification>", "p3");
  starts("", "p4");
  assert.equal(stop([...wrote("p1"), ...wrote("p2")]), undefined);
});

test("Stop: edits elsewhere in the checkout count when the shell moved into a subfolder", () => {
  const { prompt, stop } = codeLab({ TEST_EXISTS: "^/home/u/lab(/src/.*|/.git)$" });
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/src/a.ts", 30)], { cwd: "/home/u/lab/plugin/hooks" }), /added 30 lines of code to:\n- src\/a\.ts\n/);
});

test("Stop: code in a file that a shell command then moved counts where it is now", () => {
  const { prompt, stop } = codeLab({ TEST_EXISTS: PROJECT.replace("(src[\\\\/]", "(src[\\\\/](?!moved/gone|.*\\.(ts|bak)/)") });
  const gone = "/home/u/lab/gone/a.ts";
  for (const [i, [command, now, cwd = "/home/u/lab"]] of [
    ["mv gone/a.ts src/b.ts", "src/b.ts"],
    ["git mv -f gone/a.ts src/lib/", "src/lib/a.ts"],
    ["git -C /home/u/lab mv gone/a.ts src/b.ts", "src/b.ts", "/home/u"],
    ["cd gone && mv 'a.ts' \"../src/b.ts\" && cd ..", "src/b.ts"],
    ["mkdir -p src/lib; mv gone/*.ts gone/x.md src/lib", "src/lib/a.ts"],
    ["mv gone src/moved", "src/moved/a.ts"],
    ["mv gone/a.ts tmp.ts\nmv tmp.ts src/b.ts", "src/b.ts"],
    ["mv gone/a.ts src/b.ts 2>/dev/null", "src/b.ts"],
    ["git mv gone/a.ts src/b.ts 2>&1 | tail -1", "src/b.ts"],
    ["mv gone/a.ts src/lib/ > log # as agreed", "src/lib/a.ts"],
    ["if true; then mv gone/a.ts \\\n  src/b.ts; fi", "src/b.ts"],
    ["pushd gone && mv a.ts ../src/b.ts", "src/b.ts"],
    ["mv -t src/lib gone/a.ts", "src/lib/a.ts"],
    ["mv gone/{a,x}.ts src/lib", "src/lib/a.ts"],
    ["D=\"$PWD/gone\"; mv \"$D\"/a.ts 'src'/b.ts", "src/b.ts"],
    ["mv gone/ src/moved/", "src/moved/a.ts"],
    ["mv gone/a.ts src/v1.2", "src/v1.2/a.ts"],
  ].entries()) {
    prompt("Build it.", `p${i}`);
    assert.match(stop([write(gone, 30), bash(command, cwd)]) ?? "", new RegExp(`added 30 lines of code to:\n- ${now}\n`), command);
  }
  prompt("Build it.", "q1");
  const failing = bash("mv gone/a.ts src/b.ts && npm test", "/home/u/lab", { error: "Exit code 1\n2 failing" });
  assert.match(stop([write(gone, 30), failing]) ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/);
  prompt("Build it.", "q2");
  const powershell = (command) => ran(call("PowerShell", { command })).map((l, i) => (i ? l : { ...l, cwd: "C:\\u\\lab" }));
  for (const [i, command] of ["Move-Item -Path .\\gone\\a.ts -Destination .\\src\\b.ts -Force", "Move-Item gone\\a.ts src\\b.ts -ErrorAction Stop", "Move-Item -Destination src\\b.ts -Path gone\\a.ts", "Set-Location gone; Move-Item a.ts ..\\src\\b.ts"].entries()) {
    prompt("Build it.", `w${i}`);
    assert.match(stop([write("C:\\u\\lab\\gone\\a.ts", 30), powershell(command)], { cwd: "C:\\u\\lab" }) ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/, command);
  }
  prompt("Build it.", "q4");
  // The move did not go through, or was taken back.
  assert.match(stop([write("/home/u/lab/src/a.ts", 30), bash("mv src/a.ts gone/b.ts || true", "/home/u/lab")]) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/);
  prompt("Look.", "q3");
  assert.equal(stop([write(gone, 30), bash("mv gone/a.ts /tmp/a.ts", "/home/u/lab")]), undefined);
  assert.equal(stop([write("/home/u/lab/src/a.ts", 30), bash("mv src/a.ts src/a.ts.bak", "/home/u/lab")]), undefined);
});

test("Stop: the lead's and its subagents' changes to one file count in the order they were made", () => {
  const { prompt, stop } = codeLab();
  const file = "/home/u/lab/src/a.ts";
  const at = (minute, lines) => lines.map((l) => ({ ...l, timestamp: `2026-12-26T00:${minute}:00.000Z` }));
  const edit = (old_string, new_string) => ran(call("Edit", { file_path: file, old_string, new_string }));
  const more = Array.from({ length: 40 }, (_, i) => `const z${i} = ${i};`).join("\n");
  prompt("Build it.", "p1");
  assert.match(stop([launched("w1"), at("20", edit("const v0 = 0;", `const v0 = 0;\n${more}`))], {}, { w1: [kickoff("Go."), at("10", write(file, 15))] }) ?? "", /added 55 lines of code/);
  prompt("Build it.", "p2");
  assert.equal(stop([launched("w1"), at("20", edit(code(50), ""))], {}, { w1: [kickoff("Go."), at("10", write(file, 60))] }), undefined);
});

test("Stop: code and an open plan from before the subagents reported back get their checks", () => {
  const { adds, says, works, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("completed", "in_progress", "pending"), write("/home/u/lab/src/a.ts", 10), launched("w1"), launched("w2"));
  works("w1", write("/home/u/lab/src/b.ts", 60));
  works("w2", write("/home/u/lab/src/c.ts", 50));
  assert.equal(ends("w1", "w2"), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  assert.equal(ends("w2"), undefined);
  says(HANDED_BACK, "n2", from("w2"));
  const note = ends();
  assert.match(note, /- step 3 \(pending\)/);
  assert.match(note, /added 120 lines of code to:\n- src\/a\.ts\n- src\/b\.ts\n- src\/c\.ts\n/);
  assert.match(note, /never ran the `simplify` skill/);
});

test("Stop: what a send-back of the same request already covered is not asked for again when a note comes in", () => {
  const { adds, says, works, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("in_progress", "pending"), write("/home/u/lab/src/a.ts", 150));
  assert.match(ends(), /step 2[\s\S]*added 150 lines/);
  adds(launched("rev"));
  says(HANDED_BACK, "n1", from("rev"));
  assert.equal(ends(), undefined);
  says(APP_NOTE, "n2");
  adds(write("/home/u/lab/src/b.ts", 25));
  assert.match(ends(), /added 25 lines of code to:\n- src\/b\.ts\n(?![\s\S]*(?:simplify|step 2))/);
  // The plan went on after its reminder.
  adds(plan("completed", "in_progress", "pending"));
  says(APP_NOTE, "n3");
  assert.match(ends(), /- step 3 \(pending\)/);
});

test("Stop: a reviewer the lead started itself, and a reply that names simplify, cover the request's code once their reports come in", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  adds(write("/home/u/lab/src/a.ts", 150), call("Agent", { prompt: "Switch: bug reviewer\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:" }), launched("rev"), said("No simplify needed; the reviewer runs."));
  assert.equal(ends("rev"), undefined);
  says(HANDED_BACK, "n1", from("rev"));
  adds(said("It found nothing."));
  assert.equal(ends(), undefined);
});

test("Stop: code a worker wrote while the reviewer ran is reviewed too, and that of a worker started to fix its finds is not", () => {
  const { adds, says, works, ends } = reportLab(switches("mode: standard\n"));
  const review = () => adds(call("Agent", { prompt: "Switch: bug reviewer\n\nThe tests in a change usually cover the inputs its author thought of. Look for the ones they did not:" }), launched("rev"));
  says("Build it.", "p1");
  adds(launched("w1"), launched("w2"));
  works("w1", write("/home/u/lab/src/b.ts", 60));
  works("w2", write("/home/u/lab/src/a.ts", 5));
  says(HANDED_BACK, "n1", from("w1"));
  review();
  works("w2", write("/home/u/lab/src/c.ts", 70));
  adds(launched("fix"));
  works("fix", write("/home/u/lab/src/d.ts", 40));
  assert.equal(ends("w2", "rev", "fix"), undefined);
  says(HANDED_BACK, "n2", from("w2"));
  assert.equal(ends("rev"), undefined);
  says(HANDED_BACK, "n3", from("rev"));
  assert.match(ends() ?? "", /added 70 lines of code to:\n- src\/c\.ts\n(?!- )/);
});

test("Stop: the code of a subagent from an earlier request counts once, in the request its report comes into", () => {
  const { adds, says, works, ends } = reportLab(switches("mode: standard\n"));
  says("Build it.", "p1");
  adds(launched("w1"));
  works("w1", write("/home/u/lab/src/b.ts", 30));
  assert.equal(ends("w1"), undefined);
  says("ok", "p2");
  assert.equal(ends("w1"), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  assert.match(ends() ?? "", /added 30 lines of code to:\n- src\/b\.ts\n/);
  // It is asked something more, in a later request.
  says("Ask it why.", "p3");
  works("w1", write("/home/u/lab/src/c.ts", 5));
  says(HANDED_BACK, "n2", from("w1"));
  assert.equal(ends(), undefined);
});

test("Stop: a plan waits for a nested session through a subagent's report, until the app says the session ended its turn", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  const start = ran(call("mcp__ccd_session__start_session", { title: "x" }));
  adds(plan("in_progress", "pending"), start);
  assert.equal(ends(), undefined);
  // A pull request's note says nothing about the session.
  for (const [i, text] of [HANDED_BACK, "<ci-monitor-event>\nchecks: passed\n</ci-monitor-event>"].entries()) {
    says(text, `n${i}`, from("w1"));
    assert.equal(ends(), undefined);
  }
  says(APP_NOTE, "n2");
  assert.match(ends() ?? "", /- step 2 \(pending\)/);
});

test("Stop: a question the person has not answered yet holds the plan when a report comes in after it", () => {
  const { adds, says, ends } = reportLab();
  says("Build it.", "p1");
  adds(plan("in_progress", "pending"), said("Which one should I build?"));
  assert.equal(ends(), undefined);
  says(HANDED_BACK, "n1", from("w1"));
  adds(said("The report changes nothing."));
  assert.equal(ends(), undefined);
  // Work went on without the answer.
  adds(plan("completed", "in_progress", "pending"), said("Step 1 is done."));
  assert.match(ends() ?? "", /- step 3 \(pending\)/);
});
