import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runPreToolUse } from "./run.mjs";

function lab(board) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-model-calls-"));
  const file = join(dir, "switches.md");
  if (board !== undefined) writeFileSync(file, board);
  return { file, env: { EMPSTACK_SWITCHES_FILE: file, EMPSTACK_STATE_DIR: join(dir, "state") } };
}

async function answer(command, { env } = lab(), tool_name = "Bash", session_id = "S1") {
  const { stdout } = await runPreToolUse({ ...events.PreToolUse, session_id, tool_name, tool_input: { command } }, env);
  const out = stdout ? JSON.parse(stdout).hookSpecificOutput : {};
  assert.equal(out.updatedInput, undefined, command);
  return { deny: out.permissionDecision === "deny" ? out.permissionDecisionReason : undefined, context: out.additionalContext };
}
const denial = async (...args) => (await answer(...args)).deny;

const RULE =
  "Start `claude -p` at `--model haiku --effort low`. Go up only when the answer takes judgment, such as code review, design or writing. A call that tests a certain model names that model.";

test("a claude call that names no model or no effort is refused, and the reason says which", async () => {
  assert.match(await denial('claude -p "Reply OK"'), /names no `--model` and no `--effort`/);
  assert.match(await denial('claude -p "Reply OK" --effort low'), /names no `--model`, /);
  assert.match(await denial('claude -p "Reply OK" --model sonnet'), /names no `--effort`, /);
  assert.equal(await denial('claude -p "Reply OK" --model haiku --effort low'), undefined);
  assert.equal(await denial("claude -p x --model=claude-haiku-5-5 --effort=low"), undefined);
});

test("every way a shell starts a model call is seen", async () => {
  for (const command of [
    "claude --print x",
    "claude --verbose -p x",
    "claude -cp x",
    'claude "Say hi" | head -5',
    'claude "$PROMPT"',
    'claude "$(cat prompt.txt)"',
    'claude --bg "Fix the build"',
    "echo hi | claude -p",
    "cd /tmp/x && claude -p x > out.txt 2>&1",
    "OUT=$(claude -p x)",
    'echo "said: $(claude -p x)"',
    "echo `claude -p x`",
    "for i in 1 2 3; do claude -p x; done",
    'ask() { claude -p "$1"; }; ask hi',
    "timeout 60 claude -p x",
    "timeout -k 5 60 claude -p x",
    "env -u CLAUDECODE claude -p x",
    "sudo -u me claude -p x",
    "xargs -I {} claude -p {}",
    "CLAUDE_CONFIG_DIR=/tmp/c claude -p x",
    "bash -c 'claude -p x'",
    "bash <<'EOF'\nclaude -p x\nEOF",
    "bash -s a.txt <<'EOF'\nclaude -p x\nEOF",
    "bash -eo pipefail <<'EOF'\nclaude -p x\nEOF",
    "bash 2>err.log <<'EOF'\nclaude -p x\nEOF",
    "bash /dev/stdin <<'EOF'\nclaude -p x\nEOF",
    "bash - <<< 'claude -p x'",
    "cat <<'EOF' > run.sh && bash run.sh\nclaude -p x\nEOF",
    "cat > ./run.sh <<'EOF'\nclaude -p x\nEOF\nchmod +x run.sh && ./run.sh a b",
    "tee run.sh >/dev/null <<EOF\nclaude -p x\nEOF\nsource run.sh",
    "/usr/local/bin/claude -p x",
    '"C:/Users/me/.local/bin/claude.exe" -p x',
    '"C:\\Users\\me\\.local\\bin\\claude.exe" -p x',
    "claude.cmd -p x",
    '"$CLAUDE_CODE_EXECPATH" -p x',
    "npx -y @anthropic-ai/claude-code -p x",
    "npx @anthropic-ai/claude-code@latest -p x",
    "claude -p x --model haiku --effort low; claude -p y",
    "# it's one check\nclaude -p x",
  ])
    assert.ok(await denial(command), command);
});

test("flags on a later line or after a substitution belong to the call", async () => {
  for (const command of [
    'claude -p "x" \\\n  --model haiku \\\n  --effort low',
    'claude -p "$(cat prompt.txt)" --model haiku --effort low',
    "claude -p \"$(cat <<'EOF'\nIt's one check; say (OK).\nEOF\n)\" --model haiku --effort low",
    "claude -p `cat prompt.txt` --model haiku --effort low",
    "claude -p x --mcp-config <(echo '{}') --model haiku --effort low",
    "for m in haiku sonnet; do claude -p x --model $m --effort low; done",
    'claude -p x --model "$(pick)" --effort low',
    "bash -c 'claude -p x --model haiku --effort low'",
    "claude -p $'it\\'s one\\ncheck' --model haiku --effort low",
  ])
    assert.equal(await denial(command), undefined, command);
});

test("a claude command that starts no model, and text that only names one, run", async () => {
  for (const command of [
    "claude --version",
    "claude --help",
    "claude plugin validate plugin",
    "claude mcp list",
    "claude mcp add box -- docker run -p 80:80 img",
    "claude mcp add box docker run -p 80:80 img",
    "which claude && ls -p ~/.claude",
    "grep -rn 'claude -p' docs",
    'echo "run claude -p x"',
    "git commit -m \"$(cat <<'EOF'\nfix: guard\n\nclaude -p x ran unguarded\nEOF\n)\"",
    "cat > notes.md <<'EOF'\nclaude -p x\nEOF",
    "bash ../commit.sh <<'EOF'\nfix: guard\n\nclaude -p x ran unguarded\nEOF",
    "bash -eo pipefail commit.sh <<< 'claude -p x'",
    "cat > msg.txt <<'EOF'\nclaude -p x\nEOF\ngit commit -F msg.txt && bash commit.sh msg.txt",
    "cat > run.sh <<'EOF'\nclaude -p x\nEOF\ncat run.sh; wc -l run.sh",
    "# claude -p x\nls",
    "node run-claude.mjs -p x",
    'claude() { command claude "$@"; }',
  ])
    assert.equal(await denial(command), undefined, command);
});

test("a PowerShell call is read by PowerShell's own quoting", async () => {
  const powershell = (command) => denial(command, lab(), "PowerShell");
  for (const command of ["claude -p x", "& 'C:\\Users\\me\\.local\\bin\\claude.exe' -p x", "$out = claude -p x", "if ($true) { claude -p x }", "& $env:CLAUDE_CODE_EXECPATH -p x", "$files | ForEach-Object { claude -p $_ }", "1..3 | % -Parallel { claude -p x } -ThrottleLimit 3", "try { Get-Date } catch { claude -p x }", "Start-Job { claude -p x }", "$r = (claude -p x)"])
    assert.ok(await powershell(command), command);
  for (const command of [
    "claude -p x `\n  --model haiku `\r\n  --effort low",
    "claude -p @'\nIt's one check.\n'@ --model haiku --effort low",
    'claude -p "say `"hi`"" --model haiku --effort low',
    "claude -p (Get-Content p.txt -Raw) --model haiku --effort low",
    "claude -p x --add-dir (Get-Location).Path --model $($m) --effort low",
    "$files | ForEach-Object { claude -p $_ --model haiku --effort low }",
    'claude -p \'{"a": [1, (2)]}\' --model haiku --effort low',
    'Write-Host "then (claude -p x)"',
    "claude --version",
  ])
    assert.equal(await powershell(command), undefined, command);
});

test("a pinned `claude -p` switch decides the model and effort", async () => {
  const board = lab("claude -p: haiku low   # checks\n");
  for (const command of ["claude -p x", "claude -p x --model sonnet --effort low", "claude -p x --model haiku --effort high", "claude -p x --model $m --effort low", "claude -p $F x"]) {
    const reason = await denial(command, board);
    assert.match(reason ?? "", /`--model haiku --effort low`/, command);
    assert.ok(reason.includes(board.file), "names the file the person set it in");
  }
  for (const model of ["haiku", "claude-haiku-5-5", "Haiku"]) assert.equal(await denial(`claude -p x --model ${model} --effort low`, board), undefined, model);
});

test("a pin with no effort leaves the effort to the call, and inherit lets every call run", async () => {
  const board = lab("claude -p: haiku\n");
  assert.match(await denial("claude -p x --model haiku", board), /`--model haiku --effort <effort>`/);
  assert.equal(await denial("claude -p x --model haiku --effort medium", board), undefined);
  assert.equal(await denial("claude -p x", lab("claude -p: inherit\n")), undefined);
});

test("a pinned default is for subagents and decides no claude call", async () => {
  assert.equal(await denial("claude -p x --model haiku --effort low", lab("default: opus high\n")), undefined);
  assert.ok(await denial("claude -p x", lab("default: inherit\n")));
});

test("the refusal and the subagent reference give one rule for picking the model", async () => {
  assert.ok((await denial("claude -p x")).endsWith(RULE));
  assert.ok(readFileSync(new URL("../../../plugin/skills/empstack/references/subagents.md", import.meta.url), "utf8").includes(RULE));
});

test("a bigger model named outright runs, and the rule comes with it once per session", async () => {
  const board = lab();
  const note = async (command, session) => {
    const { deny, context } = await answer(command, board, "Bash", session);
    assert.equal(deny, undefined, command);
    return context;
  };
  for (const command of ["claude -p x --model haiku --effort high", "claude -p x --model claude-haiku-4-5 --effort low", "claude -p x --model $m --effort low", "claude -p x --model `pick` --effort low"])
    assert.equal(await note(command), undefined, command);
  assert.ok((await note("claude -p x --model sonnet --effort low")).endsWith(RULE));
  assert.equal(await note("claude -p x --model opus --effort high"), undefined);
  assert.ok((await note("claude -p x --model haiku --effort low; claude -p y --model claude-opus-5-5 --effort low", "S2")).endsWith(RULE));
});

test("a person who set the `claude -p` switch gets no rule of thumb", async () => {
  for (const value of ["sonnet low", "inherit"]) assert.deepEqual(await answer("claude -p x --model sonnet --effort low", lab(`claude -p: ${value}\n`)), { deny: undefined, context: undefined }, value);
});

test("a model call behind flags, bunx, find -exec or a powershell -Command is seen", async () => {
  for (const command of [
    'claude --model sonnet "Say hi"',
    "claude --model sonnet $PROMPT",
    'claude --verbose --append-system-prompt "be brief" "Say hi"',
    "bunx @anthropic-ai/claude-code -p x",
    "find . -name '*.md' -exec claude -p {} \;",
    "find . -name '*.md' -exec sh -c 'claude -p x' \;",
    'powershell -Command "claude -p x"',
    "pwsh -NoProfile -c \"claude -p x\"",
    "powershell.exe -NoProfile -Command \"& 'claude.exe' -p x\"",
  ])
    assert.ok(await denial(command), command);
  for (const command of [
    "claude --model sonnet",
    "claude --model sonnet mcp list",
    'claude --append-system-prompt "be brief" --version',
    "find . -name x -exec ls {} \;",
    'powershell -Command "Get-Date"',
  ])
    assert.equal(await denial(command), undefined, command);
});

test("a PowerShell block comment holds no call, and quotes around its marks keep the call", async () => {
  const powershell = (command) => denial(command, lab(), "PowerShell");
  assert.equal(await powershell("<# run claude -p x later #>\nGet-Date"), undefined);
  assert.equal(await powershell("Get-Date <#\n claude -p x\n#> ; Get-Item a"), undefined);
  assert.ok(await powershell("Write-Host '<#'; claude -p x; Write-Host '#>'"));
});

test("a call that prints help or the version starts no model", async () => {
  for (const command of ["claude -p --help >/dev/null", "claude -p --version", "claude -p x -h", 'claude "Say hi" -v']) assert.equal(await denial(command), undefined, command);
  assert.ok(await denial("claude -p x --append-system-prompt --help"), "the text of another option");
});

test("a call whose options stand in a variable goes through, and a variable that is the prompt hides none", async () => {
  for (const command of [
    'F="--model haiku --effort low"; claude -p $F "hi"',
    'F="--model opus --effort high"; echo hi | claude -p $F',
    "F='--model haiku'; claude -p ${F} < prompt.txt",
    'args=(--model haiku --effort low); claude -p "${args[@]}" "hi"',
    'ask() { claude -p "$@"; }; ask hi --model haiku --effort low',
    'for f in "--model haiku --effort low" "--model sonnet --effort low"; do echo hi | claude -p $f; done',
    'claude $FLAGS -p "$PROMPT"',
  ])
    assert.deepEqual(await answer(command), { deny: undefined, context: undefined }, command);
  for (const command of ["$f = @('--model', 'haiku', '--effort', 'low'); claude -p @f 'hi'", "$f = '--model','haiku'; 'hi' | claude -p $f"])
    assert.equal(await denial(command, lab(), "PowerShell"), undefined, command);
  for (const command of [
    'claude -p "$PROMPT" > out.txt 2>&1',
    'claude -p "$PROMPT" <<< "$TEXT"',
    'P="- fix it"; claude -p "$P"',
    'claude -p "$PROMPT" --resume "$ID"',
    'claude -p "$PROMPT" --allowedTools Read Grep',
    'claude -p "$PROMPT" --add-dir a b --mcp-config x.json y.json',
    'claude -p "hi" --json-schema "$SCHEMA"',
    'F="--model haiku --effort low"; claude -p $F "hi"; claude -p "hi"',
  ])
    assert.match((await denial(command)) ?? "", /names no `--model` and no `--effort`/, command);
});

test("a call behind cmd, winpty or Start-Process is seen", async () => {
  const powershell = (command) => denial(command, lab(), "PowerShell");
  for (const command of ["cmd /c claude -p x", 'cmd.exe /d /c "cd web && claude -p x"', "cmd //c claude -p x", "winpty claude -p x", `powershell -Command "Start-Process claude -ArgumentList '-p','x'"`])
    assert.ok(await denial(command), command);
  for (const command of ["cmd /c dir", "cmd /c claude --version", 'cmd /c claude -p "it\'s one; check" --model haiku --effort low', "winpty claude mcp list"]) assert.equal(await denial(command), undefined, command);
  for (const command of [
    "cmd /c claude -p x",
    "Start-Process claude -ArgumentList '-p','x'",
    "Start-Process -NoNewWindow -Wait -FilePath 'C:\\Users\\me\\claude.exe' -ArgumentList @(\n  '-p',\n  'x'\n)",
    "Start-Process -ArgumentList '-p x' -FilePath claude",
    "start claude '-p x' -RedirectStandardOutput out.txt",
    "Start-Process cmd '/c claude -p x'",
  ])
    assert.ok(await powershell(command), command);
  for (const command of [
    "Start-Process claude",
    "Start-Process claude -ArgumentList $options",
    "Start-Process claude -ArgumentList 'mcp','list'",
    "Start-Process notepad 'claude -p x'",
    "Start-Process claude -ArgumentList '-p','\"it''s one, two\"','--model','haiku','--effort','low' -Wait",
    "Start-Process claude -ArgumentList '-p x --model haiku --effort low'",
  ])
    assert.equal(await powershell(command), undefined, command);
  assert.ok((await answer("cmd /c claude -p x --model opus --effort high")).context.endsWith(RULE));
  assert.ok((await answer("Start-Process claude '-p x --model opus --effort high'", lab(), "PowerShell")).context.endsWith(RULE));
});

test("a call behind a variable set from a substitution, or behind a program that starts it, is seen", async () => {
  for (const command of ['PATH="$(pwd)/bin:$PATH" claude -p x', 'X="a $(date) b" claude -p x', "flock /tmp/l claude -p x", "tmux new-session -d -s c 'claude -p x'", "wsl -d Ubuntu claude -p x"]) {
    assert.match((await denial(command)) ?? "", /names no `--model`/, command);
    assert.equal(await denial(command.replace("claude -p x", "claude -p x --model haiku --effort low")), undefined, command);
  }
});
