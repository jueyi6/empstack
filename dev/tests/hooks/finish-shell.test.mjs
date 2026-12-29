import { test } from "node:test";
import assert from "node:assert/strict";
import { call, lab } from "./run.mjs";
import { HEADLESS, HEREDOC, WORKER_KICKOFF, bash, code, codeLab, kickoff, ran, said, todos, write } from "./finish-lab.mjs";

test("Stop: the plan reminder lets a turn the person limited end, and plan mode gets none", () => {
  const { prompt, stop } = lab();
  prompt("Plan it, but do only step 1 today.", "p1");
  assert.match(stop([todos("completed", "pending")]), /or, if you were asked to stop here, say so in one line and leave them open\./);
  assert.equal(stop([todos("completed", "pending")], { permission_mode: "plan" }), undefined);
});

test("Stop: code that is gone by the end of the turn is not reviewed", () => {
  const { prompt, stop } = codeLab();
  prompt("Find the bug.", "p1");
  assert.equal(stop([write("/home/u/lab/gone/probe.mjs", 40)]), undefined);
  const edit = (old_string, new_string) => ran(call("Edit", { file_path: "/home/u/lab/src/a.ts", old_string, new_string }));
  assert.equal(stop([edit("run();", `run();\n${code(24)}`), edit(`run();\n${code(24)}`, "run();")]), undefined);
  assert.match(stop([edit("run();", `run();\n${code(24)}`), edit(code(2), "")]), /added 22 lines of code to:\n- src\/a\.ts\n/);
});

test("Stop: code a subagent wrote in a worktree that was merged and removed counts for the project's file", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  assert.match(stop([write("/home/u/lab/.claude/worktrees/w1/src/a.ts", 25)]), /added 25 lines of code to:\n- src\/a\.ts\n/);
});

test("Stop: `claude -p` gets no bug review or simplify, and its plan reminder asks for the whole answer again", () => {
  const { prompt, stop } = codeLab(HEADLESS);
  prompt("Write it and print only JSON.", "p1");
  assert.equal(stop([write("/home/u/lab/src/a.ts", 150)]), undefined);
  const note = stop([write("/home/u/lab/src/a.ts", 150), todos("completed", "pending")]);
  assert.match(note, /- step 2 \(pending\)/);
  assert.doesNotMatch(note, /lines of code|do not write your answer again/);
  assert.match(note, /Only your last message is printed\. End with your whole answer in it again, in the form that was asked for\.$/);
});

test("SubagentStop: an agent whose answer is a StructuredOutput call has reported", () => {
  const { prompt, subStop } = lab();
  prompt("Do the thing.", "p1");
  const answer = call("StructuredOutput", { verdict: "pass" });
  const result = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: answer.message.content[0].id, content: "Structured output provided successfully" }] } };
  for (const brief of ["Judge it.", WORKER_KICKOFF]) assert.equal(subStop([kickoff(brief), said("Checking."), answer, result], { last_assistant_message: "" }), undefined, brief);
});

test("Stop: code a shell heredoc wrote counts, whichever way its path is given", () => {
  const { prompt, stop } = codeLab();
  for (const [i, [head, cwd]] of [
    ["cat > src/a.ts <<'EOF'", "/home/u/lab"],
    ["cat <<EOF > \"/home/u/lab/src/a.ts\"", "/home/u"],
    ["cd /home/u/lab/src && cat >> a.ts << \"EOF\"", "/home/u/lab"],
    ["mkdir -p src\ntee src/a.ts > /dev/null <<-EOF", "/home/u/lab"],
    ["cat > src/a.ts <<\\EOF", "/home/u/lab"],
    ["cat >| src/a.ts <<EOF", "/home/u/lab"],
    ["/bin/cat > src/a.ts <<EOF", "/home/u/lab"],
    ["command cat > src/a.ts <<EOF", "/home/u/lab"],
    ["cat > \"$PWD/src/a.ts\" <<EOF", "/home/u/lab"],
    ["cd /home/u/lab/src; cat > ${PWD}/a.ts <<EOF", "/home/u"],
    ["cd $PWD/src && tee a.ts <<EOF", "/home/u/lab"],
    ["D=src; cat > $D/a.ts <<EOF", "/home/u/lab"],
    ["export ROOT=/home/u/lab D='src'\nF=\"$ROOT/$D/a.ts\"\ncat > \"$F\" <<EOF", "/home/u"],
    ["ROOT=/home/u/lab; cat > \"$ROOT\"/src/a.ts <<EOF", "/home/u"],
    ["cat > \"src/it's/../a.ts\" <<EOF", "/home/u/lab"],
    ["D=gone; D=src\ncd \"$D\"\ncat > a.ts <<EOF", "/home/u/lab"],
    ["cat > run.sh <<'X'\ncd /elsewhere\nD=other\nX\nD=src/\ncat > ${D}a.ts <<EOF", "/home/u/lab"],
  ].entries()) {
    prompt("Build it.", `p${i}`);
    assert.match(stop([bash(`${head}\n${code(30)}\nEOF\nnode --test`, cwd)]) ?? "", /added 30 lines of code to:\n- src\/a\.ts\n/, head);
  }
  prompt("Look.", "q0");
  // A part the command does not tell, and quotes that keep the `$`.
  for (const head of ["cat > $OTHER/src/a.ts <<EOF", "D=$(mktemp -d); cat > $D/src/a.ts <<EOF", "D=src; cat > '$D/a.ts' <<EOF", "D=src; cat > ${D:-x}/a.ts <<EOF", "P=src; P=$P/$P; cat > $P/a.ts <<EOF"])
    assert.doesNotMatch(stop([bash(`${head}\n${code(30)}\nEOF`, "/home/u/lab")]) ?? "", /- src\/a\.ts/, head);
  prompt("Look.", "q1");
  assert.equal(stop([bash(`cat > src/a.ts <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab", { error: "Permission denied" })]), undefined);
  assert.equal(stop([bash(`cat > /tmp/probe.mjs <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab")]), undefined);
  assert.equal(stop([bash(`node --input-type=module <<'EOF'\n${code(30)}\nEOF`, "/home/u/lab")]), undefined);
  assert.equal(stop([bash(`cat > src/a.ts <<'EOF'\n${code(15)}\nEOF`, "/home/u/lab"), bash(`cat > src/a.ts <<'EOF'\n${code(15)}\nEOF`, "/home/u/lab")]), undefined);
});

test("Stop: a heredoc full of C++'s `<<` takes no time to read, whatever its end word", () => {
  const { prompt, stop } = codeLab();
  const cpp = Array.from({ length: 2400 }, (_, i) => `  std::cout << name${i} << value${i} << std::endl;`).join("\n");
  for (const [i, [open, close]] of [["'END-CPP'", "END-CPP"], ["EOF", "EO"]].entries()) {
    prompt("Build it.", `p${i}`);
    const start = Date.now();
    const note = stop([bash(`cat > src/a.cpp <<${open}\n${cpp}\n${close}`, "/home/u/lab")]);
    assert.ok(Date.now() - start < 1500, `${Date.now() - start} ms`);
    if (!i) assert.match(note ?? "", /src\/a\.cpp/);
  }
});

test("Stop: a heredoc of data whose lines are alike takes no time to read", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const start = Date.now();
  assert.match(stop([bash(`cat > zeros.csv <<'EOF'\n${"0\n".repeat(20000)}EOF\n${HEREDOC(30)}`, "/home/u/lab")]) ?? "", /added 30 lines of code/);
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});

test("Stop: a file written, deleted and written again counts once", () => {
  const { prompt, stop } = codeLab();
  prompt("Build it.", "p1");
  const file = "/home/u/lab/src/a.ts";
  assert.equal(stop([write(file, 15), bash(`rm ${file}`, "/home/u/lab"), write(file, 15)]), undefined);
  assert.match(stop([write(file, 15), write(file, 30, { original: code(15) })]) ?? "", /added 30 lines of code/);
});
