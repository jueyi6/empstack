import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runGuard, testIo } from "./run.mjs";
import { agentFile } from "../../../plugin/hooks/lib/lines.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { isReadOnly } from "../../../plugin/hooks/lib/serial-reads.mjs";

const NOTE = /\[empstack\] Your last 3 messages each made only read-only calls, one at a time\./;

const read = ["Read", { file_path: "/repo/a.ts" }];
const grep = ["Grep", { pattern: "load", path: "/repo/src" }];
const cat = ["Bash", { command: "cat /repo/b.ts | head -40", description: "Show b" }];
const edit = ["Edit", { file_path: "/repo/a.ts", old_string: "a()", new_string: "b()" }];
const npmTest = ["Bash", { command: "npm test", description: "Run tests" }];
const todo = ["TodoWrite", { todos: [{ content: "read", status: "in_progress" }] }];

const USAGE = { input_tokens: 3, cache_read_input_tokens: 41_000, cache_creation_input_tokens: 997, output_tokens: 80 };

function lab(switches) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-serial-"));
  const vars = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "language.json"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
  };
  if (switches !== undefined) writeFileSync(vars.EMPSTACK_SWITCHES_FILE, switches);
  const transcript_path = join(dir, "t.jsonl");
  writeFileSync(transcript_path, "");
  const touched = { transcriptReads: 0, writes: 0 };
  const plain = testIo(vars);
  const io = {
    ...plain,
    tail: (path, bytes) => (touched.transcriptReads++, plain.tail(path, bytes)),
    readFrom: (path, from, max) => (touched.transcriptReads++, plain.readFrom(path, from, max)),
    write: (path, text) => (touched.writes++, plain.write(path, text)),
  };
  let n = 0;
  let promptId = "p0";
  const prompt = (id) => (promptId = id);
  const base = (agent_id) => ({ session_id: "s-1", cwd: dir, transcript_path, prompt_id: promptId, ...(agent_id && { agent_id }) });
  const hook = (use, agent_id) =>
    postToolUse({ ...base(agent_id), hook_event_name: "PostToolUse", tool_name: use.name, tool_input: use.input, tool_use_id: use.id, tool_response: {} }, io);
  // One assistant message as Claude Code writes it: a line per tool_use, all under the message's id, before any call runs; each result after its call's hooks.
  const message = async (calls, agent_id) => {
    const id = `msg_${n++}`;
    const uses = calls.map(([name, input]) => ({ type: "tool_use", id: `toolu_${n++}`, name, input }));
    const file = agent_id ? agentFile(transcript_path, agent_id) : transcript_path;
    mkdirSync(dirname(file), { recursive: true });
    for (const use of uses) appendFileSync(file, `${JSON.stringify({ type: "assistant", message: { id, role: "assistant", content: [use], usage: USAGE } })}\n`);
    let note;
    for (const use of uses) {
      const context = (await hook(use, agent_id)).context ?? "";
      if (NOTE.test(context)) note = context;
      appendFileSync(file, `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.id, content: "ok" }] } })}\n`);
    }
    return note;
  };
  const fires = async (calls, agent_id) => (await message(calls, agent_id)) !== undefined;
  const run = async (list, agent_id) => {
    const out = [];
    for (const calls of list) out.push(await fires(calls, agent_id));
    return out;
  };
  const compact = (agent_id) => assert.equal(runGuard({ ...base(agent_id), hook_event_name: "PreCompact", trigger: "auto" }, vars).code, 0);
  return { message, fires, run, compact, hook, prompt, touched };
}

test("the third message in a row that only reads gets the note, with the context it re-reads", async () => {
  const { message } = lab();
  assert.equal(await message([read]), undefined);
  assert.equal(await message([grep]), undefined);
  const note = await message([cat]);
  assert.match(note, NOTE);
  assert.match(note, /now ~42k tokens/);
  assert.match(note, /Send the reads you can already name together in one message; chain only when the next read needs this result\./);
});

test("a message that sent its reads together is not a one-at-a-time message: it starts the run over", async () => {
  const { run } = lab();
  assert.deepEqual(await run([[read], [read], [read, grep], [read]]), [false, false, false, false]);
  assert.deepEqual(await run([[read, grep, cat], [read], [read]]), [false, false, false]);
  assert.deepEqual(await run([[read]]), [true]);
});

test("a call that changes something ends the run, alone or beside reads in its message", async () => {
  const { run } = lab();
  assert.deepEqual(await run([[read], [read], [npmTest], [read], [read], [edit]]), [false, false, false, false, false, false]);
  assert.deepEqual(await run([[read], [read], [read, edit], [read], [read], [edit, read], [read], [read]]), Array(8).fill(false));
  assert.deepEqual(await run([[read]]), [true]);
});

test("plan tools neither count as reads nor end the run", async () => {
  const { run } = lab();
  assert.deepEqual(await run([[read], [todo], [read, todo], [todo], [read]]), [false, false, false, false, true]);
});

test("a new prompt starts the lead's run over; a subagent's run goes on across the lead's prompts", async () => {
  const { run, prompt } = lab();
  prompt("p1");
  assert.deepEqual(await run([[read], [read]]), [false, false]);
  prompt("p2");
  assert.deepEqual(await run([[read]]), [false], "the user's message came between the reads");
  assert.deepEqual(await run([[read], [read]]), [false, true]);
  assert.deepEqual(await run([[read], [read]], "agent-1"), [false, false]);
  prompt("p3");
  assert.deepEqual(await run([[read]], "agent-1"), [true], "a subagent's prompt_id follows the lead's prompts, which never reach the subagent");
});

test("once per context: a compaction rearms it, and the lead and each subagent keep their own run and note", async () => {
  const { fires, run, compact } = lab();
  assert.equal(await fires([read]), false);
  assert.equal(await fires([read], "agent-1"), false);
  assert.equal(await fires([read]), false);
  assert.equal(await fires([read], "agent-1"), false);
  assert.equal(await fires([read]), true, "the lead's third");
  assert.equal(await fires([read], "agent-1"), true, "the subagent's third, its run untouched by the lead's");
  assert.deepEqual(await run([[edit], [read], [read], [read]]), [false, false, false, false], "the lead got it this context");
  compact();
  assert.deepEqual(await run([[edit], [read], [read], [read]]), [false, false, false, true], "the lead's compaction rearms the lead");
  assert.deepEqual(await run([[edit], [read], [read], [read]], "agent-1"), [false, false, false, false], "and leaves a subagent alone");
  compact("agent-1");
  assert.deepEqual(await run([[edit], [read], [read], [read]], "agent-1"), [false, false, false, true]);
});

test("serial reads: off in the switchboard turns it off; on, or no line, leaves it on", async () => {
  const three = [[read], [grep], [cat]];
  assert.deepEqual(await lab("serial reads: off\n").run(three), [false, false, false]);
  assert.deepEqual(await lab("serial reads: on\n").run(three), [false, false, true]);
  assert.deepEqual(await lab("mode: solo\n").run(three), [false, false, true]);
});

test("a call that changes something reads no transcript, no read writes a file, and a read missing from the transcript sends nothing", async () => {
  const { run, hook, touched } = lab();
  await run([[npmTest], [edit]]);
  assert.equal(touched.transcriptReads, 0);
  await run([[read], [grep]]);
  assert.equal(touched.writes, 0);
  for (let i = 0; i < 4; i++) assert.doesNotMatch((await hook({ id: `toolu_missing${i}`, name: "Read", input: { file_path: "/repo/x" } })).context ?? "", NOTE);
});

test("read-only: the read tools, and shell commands that only read", () => {
  for (const tool of ["Read", "Grep", "Glob", "LS"]) assert.equal(isReadOnly(tool, {}), true, tool);
  const bash = [
    "ls -la",
    "cat a.ts | grep load | wc -l",
    "git status && git log --oneline -5",
    "git -C /repo diff HEAD~1 -- src",
    "git branch -a",
    "git stash list",
    "git ls-files | xargs grep -l load",
    'cd "/c/Users/x/my repo" && sed -n 1,40p a.js',
    "find . -name '*.ts' 2>/dev/null | head",
    "rg -n load src > /dev/null 2>&1",
    "grep 'a > b' notes.txt",
    "for f in a b; do head -3 $f; done",
    "d=~/x; ls ${d}/sub",
    "wc -l $(git ls-files)",
    "gh pr view 12 --json title",
    "gh api repos/o/r/pulls",
    "fd -e ts load",
    "yq '.a' a.yml",
    "git diff --output-indicator-new=x",
    "rg -l x docs | xargs -d '\\n' rg '^fact:' | head",
    "ls docs | xargs -I % head -3 docs/%",
    "find . -print0 | xargs -0 -n 5 grep -l x",
    'rg -l x docs | while IFS= read -r f; do echo "$f"; rg -m1 x "$f"; done',
    `echo "it's $(cat x) it's"`,
    "grep '>' a.txt; rg '>>> ' a.txt 2>&1 | head",
    "cat <<EOF\nx\nEOF",
    "command -v node; timeout 5 rg x",
    "awk '$1 > 3' a.txt",
    `awk '{print ($1 > 3 ? "a > b" : "c")}' a.txt`,
    "awk '$1 > 3 || /x/ {n++} END {print n}' a.txt",
    "sed -n '/ w x/,/e y/p' a.txt",
    "sed -E 's/a w b/ e c/g; s|x|w y|' /c/s/12/pad/ev/a.md",
  ];
  for (const command of bash) assert.equal(isReadOnly("Bash", { command }), true, command);
  for (const command of ["Get-Content a.txt | Select-String load", "Get-ChildItem -Recurse -Filter *.ts", "$t = Get-Content a.txt; $t | Measure-Object -Line"])
    assert.equal(isReadOnly("PowerShell", { command }), true, command);
});

test("not read-only: writes, runs, background shells and other tools", () => {
  const bash = [
    "npm test",
    "node dev/tools/check.mjs",
    "python x.py",
    "sed -i 's/a/b/' f.txt",
    "find . -name '*.tmp' -delete",
    "find . -name x -exec rm {} ;",
    "cat a > b",
    "echo done >> log.txt",
    "ls | tee out.txt",
    "git commit -m 'msg > x'",
    "git checkout main",
    "git branch -D old",
    "gh pr create --fill",
    "gh api -X POST repos/o/r/issues",
    "gh api repos/o/r/issues -f title=x",
    "mkdir -p x && ls x",
    "ls $(rm -rf y)",
    "sort -o out.txt a.txt",
    "tree -o out.txt",
    "git diff --output=a.patch",
    "git -C x log -p --output a.patch",
    "yq -i '.a = 1' a.yml",
    "fd -e tmp -x rm",
    "ls | xargs -I % rm %",
    "ls | xargs -d '\\n' sed -i s/a/b/",
    "ls | while read -r f; do echo x > $f; done",
    `echo "it's $(rm x) it's"`,
    'echo "`rm x`"',
    "echo $(ls)>out.txt",
    "ls > nul.txt",
    "cat <<EOF > out.txt\nx\nEOF",
    "cat <<EOF\n$(rm x)\nEOF",
    "command rm x",
    "awk '{print > FILENAME}' a.txt",
    "awk -i inplace '{print}' a.txt",
    "awk 'BEGIN {system(\"rm x\")}'",
    "awk '{print $1 | \"sh\"}' a.txt",
    "awk 'BEGIN {\"rm x\" | getline}'",
    "sed 's/a/b/w out' a.txt",
    "sed -n '/a/w out' a.txt",
    "sed -n -e p -e 'w out' a.txt",
    "sed 's/x/rm y/e' a.txt",
  ];
  for (const command of bash) assert.equal(isReadOnly("Bash", { command }), false, command);
  assert.equal(isReadOnly("Bash", { command: "cat a", run_in_background: true }), false);
  for (const command of ["Set-Content a.txt hi", "Get-Content a | Out-File b", "Remove-Item x"]) assert.equal(isReadOnly("PowerShell", { command }), false, command);
  for (const tool of ["Edit", "Write", "Agent", "WebFetch", "mcp__x__search", "TodoWrite"]) assert.equal(isReadOnly(tool, {}), false, tool);
});

// Each wrong answer is listed, not only the first.
const wrong = (commands, expected) => commands.filter((command) => isReadOnly("Bash", { command }) !== expected);

test("read-only: a find that runs readers, case statements, and options that only look like an output file", () => {
  const bash = [
    "find . -name '*.ts' -exec grep -l load {} \\;",
    "find . -type f -exec grep -l load {} + | head",
    "find . -exec grep -q x {} ';' -exec head -3 {} ';'",
    "find . -exec uniq -c {} \\;",
    "case $x in a) cat a.txt;; b|c) ls;; *) echo none;; esac",
    "case $x in\n  # first\n  (a)\n    cat a.txt\n    ;;\n  'b c' | d) ls ;;\nesac | head",
    "case $x in a) ls;& b) ls;;& c) ls; esac; ls",
    'case "$(uname)" in Linux) ls;; esac',
    "for f in a b; do case $f in a) case $y in b) ls;; esac;; c) cat c;; esac; done",
    "sort -t o -k 2 a.txt",
    "sort -to a.txt",
    "sort -u a.txt | uniq -c -f 1 - | sort -rn",
    "uniq -cw 5 a.txt",
    "uniq < a.txt",
    "ls | xargs -I % uniq %",
    "xxd -s 16 -l 0x20 a.bin | head",
    "awk -F f -v f=1 '{print f}' a.txt",
    "sed -n -e s/f/g/p a.txt",
    "find . -exec timeout 5 grep x {} \\;",
    "files=($(ls)); echo ${#files[@]}",
    "x=$(ls) cat a.txt",
    'cat "$(ls | head -1)"',
  ];
  assert.deepEqual(wrong(bash, true), []);
});

test("not read-only: output files named by an operand or a joined option, scripts in files, and commands behind find and case", () => {
  const bash = [
    "sort -uo f f",
    "sort f -ruof",
    "sort --outp=f f",
    "tree -ao out.txt",
    "uniq a.txt out.txt",
    "uniq -c -f 1 a.txt out.txt",
    "uniq - out.txt",
    "uniq -- a.txt out.txt",
    "uniq {a,b}",
    "uniq *.txt",
    "uniq <(sort a.txt) out.txt",
    "uniq $(ls) out.txt",
    "ls | xargs uniq",
    "ls | xargs -n 2 timeout 5 xxd",
    "find . -exec uniq {} +",
    "xxd a.bin out.txt",
    "xxd -r -p a.hex out.bin",
    "xxd -c 16 a.bin out.txt",
    "sed -f s.sed a.txt",
    "sed -nf s.sed a.txt",
    "sed --file=s.sed a.txt",
    "awk -f p.awk a.txt",
    "awk -F, -fp.awk a.txt",
    "awk --file p.awk a.txt",
    "awk -E p.awk a.txt",
    "awk -oout.awk '{print}' a.txt",
    "find . -exec",
    "find . -exec grep -q x {} \\; -exec rm {} \\;",
    "find . -exec sh -c 'rm {}' \\;",
    "find . -exec sed -i s/a/b/ {} +",
    "find . -exec cat {} \\; -delete",
    "case $x in a) rm a;; esac",
    "case $x in a) ls;; b) rm b;; esac",
    "case $x in a) ls;; esac; rm b",
    "case $x in a) ls;; esac > out.txt",
    "case $x in $(rm x)) ls;; esac",
    "case $(rm x) in a) ls;; esac",
    "'case' x in\nrm b\n",
    "echo case x in; rm b",
    "fd -Hx rm",
    "$(cat commands.txt)",
    "$(echo rm) ls",
    "echo $(case $x in a) rm b;; esac)",
    "ls | xargs -I % uniq % $(echo out.txt)",
    "find . -exec uniq {} $(echo out.txt) \\;",
    "find . -exec timeout 5 rm {} \\;",
  ];
  assert.deepEqual(wrong(bash, false), []);
});
