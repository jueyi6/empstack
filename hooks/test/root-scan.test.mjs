import { test } from "node:test";
import assert from "node:assert/strict";
import { events, runPreToolUse } from "./run.mjs";

const bash = (command) => ({ ...events.PreToolUse, tool_input: { command } });
const decision = async (command) => {
  const out = (await runPreToolUse(bash(command))).stdout;
  return out ? JSON.parse(out).hookSpecificOutput : undefined;
};

// The call that leaked 11.5M registry handles on 2026-12-04 and 2026-12-05.
const INCIDENT = 'cd "C:/Users/after/Documents/empstack" && ls; ls hooks; find / -name "*.d.ts" -path "*claude-code*" 2>/dev/null | head';

test("the incident command is refused before it runs", async () => {
  const out = await decision(INCIDENT);
  assert.equal(out?.permissionDecision, "deny");
  assert.match(out.permissionDecisionReason, /root-scan guard.*`\/`/);
});

test("walks of a filesystem or drive root are refused", async () => {
  for (const command of [
    "find / -name foo",
    "find /proc/registry -name x",
    "find /c -name '*.log'",
    "find C:/ -iname x",
    "find 'C:\\' -name x",
    "/usr/bin/find.exe / -type f",
    "timeout 30 find / -name x",
    "grep -rn needle /",
    "grep -R --include='*.ts' needle /c/",
    "rg needle /",
    "ls -laR /",
    "du -sh /",
    "fd foo /",
    "echo hi; find /mnt/c -name x | head",
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("searches of a named folder, and non-walking uses of /, run", async () => {
  for (const command of [
    "find . -name '*.ts'",
    "find /c/Users/after/.claude -name '*.md'",
    "find ~/.claude -maxdepth 2",
    "find src -path /",
    "grep -r / src",
    "grep -n needle /etc/hosts",
    "grep needle /",
    "rg '/' hooks",
    "ls /",
    "ls -la /c/",
    "cd / && pwd",
    "du -sh /c/Users/after",
    "echo 'find / -name x'",
  ])
    assert.equal(await decision(command), undefined, command);
});
