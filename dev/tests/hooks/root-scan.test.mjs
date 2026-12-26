import { test } from "node:test";
import assert from "node:assert/strict";
import { events, runPreToolUse } from "./run.mjs";

const bash = (command) => ({ ...events.PreToolUse, tool_input: { command } });
const decision = async (command) => {
  const out = (await runPreToolUse(bash(command))).stdout;
  return out ? JSON.parse(out).hookSpecificOutput : undefined;
};

// The call that leaked 11.5M registry handles on 2026-12-04 and 2026-12-05.
const INCIDENT = 'cd "C:/Users/me/Documents/empstack" && ls; ls hooks; find / -name "*.d.ts" -path "*claude-code*" 2>/dev/null | head';

test("the incident command is refused before it runs", async () => {
  const out = await decision(INCIDENT);
  assert.equal(out?.permissionDecision, "deny");
  assert.match(out.permissionDecisionReason, /root-scan guard.*`\/`/);
});

test("walks of a filesystem or drive root are refused", async () => {
  for (const command of [
    "find / -name foo",
    "find /proc/registry -name x",
    "find / -maxdepth 2 -name x",
    "find / -maxdepth 5 -name x",
    "tree -L 3 /",
    "find /c -name '*.log'",
    "find C:/ -iname x",
    "find 'C:\\' -name x",
    "/usr/bin/find.exe / -type f",
    "timeout 30 find / -name x",
    "grep -rn needle /",
    "grep -R --include='*.ts' needle /c/",
    "egrep -r needle /",
    "rg needle /",
    "ls -laR /",
    "du -sh /",
    "fd foo /",
    "echo hi; find /mnt/c -name x | head",
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("a walk inside a substitution, subshell, group, loop, condition or shell -c is refused, and find's leading options are not its paths", async () => {
  for (const command of [
    "cat $(find / -name x)",
    'echo "found: $(find / -name x)"',
    "F=$(find / -name x); echo $F",
    "echo `find / -name x`",
    "( find / -name x )",
    "{ find / -name x; }",
    "for n in a b; do find / -name $n; done",
    "if find / -name x -print -quit | grep -q .; then echo y; fi",
    "while true; do du -sh /; done",
    "! find / -name x",
    "env LC_ALL=C find / -name x",
    "bash -c 'find / -name x'",
    "find -L / -name libfoo.so",
    "find -H -O3 / -name x",
    "rg --files C:/ -g '*claude*'",
    '"$(which sudo)" find / -name x',
    "find \\\n  / \\\n  -name x",
    "# it's slow\nfind / -name x",
    "sudo -u me find / -name x",
    "bash -lc 'find / -name x'",
    "find $(echo -L) / -name x",
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("other spellings of a root are refused: a glob of its entries, a dot, doubled slashes, .., /cygdrive", async () => {
  for (const command of [
    "find /* -name x",
    "ls -R /*",
    "find /. -name x",
    "find C:/. -name x",
    "find //c -name x",
    "find /c/Users/.. -name x",
    "find /cygdrive/c -name x",
    "grep -rn foo /proc/registry32",
    "bash <<'EOF'\nfind / -name x\nEOF",
    "cat <<'EOF' > notes.md\nsee below\nEOF\nfind / -name x",
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("two .. above the home folder, a here-string, a heredoc read by a shell, and a walk that find's -exec runs are refused", async () => {
  for (const command of [
    // `~` is /c/Users/<name> in Git Bash, /home/<name> or /Users/<name> elsewhere.
    "find ~/../.. -name x",
    "find $HOME/../.. -name x",
    'ls -R "$HOME/../.."',
    "grep -rn foo ~/../..",
    "find ${HOME}/../../.. -name x",
    'bash <<< "find / -name x"',
    'cat <<< "x"\nfind / -name x',
    "echo $((x<<y))\nfind / -name x",
    "bash <<EOF; echo done\nfind / -name x\nEOF",
    "cat <<EOF | bash\nfind / -name x\nEOF",
    "find / -maxdepth 1 -exec find / -name x \\;",
    "find / -maxdepth 1 -exec grep -r foo {} +",
    "find / -maxdepth 1 -type d -exec du -sh {} \\;",
    "find . -name x -exec find / -name y \\;",
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("a depth glued to its flag, a home folder search, an arithmetic shift and an -exec on a named folder run", async () => {
  for (const command of [
    "fd -d1 x /",
    "tree -L1 /",
    "rg -d1 x /",
    "find / -maxdepth 1 -exec ls -d {} \\;",
    "find ~/proj -maxdepth 1 -exec du -sh {} \\;",
    "find ~/.. -maxdepth 3 -name x",
    "find ~ -name x",
    "echo $((1 << 2)); ls /",
    "x=$(( (a<<b) + $(wc -l < f) )); cat <<'EOF' > notes.md\nfind / -name foo\nEOF",
    "git commit -m \"$(cat <<'EOF'\nfind / -name x\nEOF\n)\"",
  ])
    assert.equal(await decision(command), undefined, command);
});

test("a walk held to the root's own entries runs, and so does a command quoted in a heredoc", async () => {
  for (const command of [
    "find / -maxdepth 1 -name x",
    "find / -maxdepth 0",
    "find / -prune -o -name x",
    "tree -L 1 /",
    "fd --max-depth 1 x /",
    "rg -d 1 --files /",
    "grep -r foo /proc/cpuinfo",
    "cat <<'EOF' > notes.md\nfind / -name foo\nEOF",
    "cat <<-EOF > notes.md\n\tfind / -name foo\n\tEOF",
  ])
    assert.equal(await decision(command), undefined, command);
  assert.equal((await decision("du -d 1 /"))?.permissionDecision, "deny", "du sums everything below, whatever its depth");
});

test("searches of a named folder, and non-walking uses of /, run", async () => {
  for (const command of [
    "find . -name '*.ts'",
    "find /c/Users/me/.claude -name '*.md'",
    "find ~/.claude -maxdepth 2",
    "find src -path /",
    "grep -r / src",
    "grep -n needle /etc/hosts",
    "grep needle /",
    "rg '/' hooks",
    "ls /",
    "ls -la /c/",
    "cd / && pwd",
    "du -sh /c/Users/me",
    "echo 'find / -name x'",
    "echo '$(find / -name x)'",
    'echo "find / -name x"',
    "rg --files src",
    "bash -c 'ls /'",
    "find -L src -name x",
  ])
    assert.equal(await decision(command), undefined, command);
});

test("grep and rg option values and -e patterns are not search paths, and the paths after them still count", async () => {
  for (const command of [
    'grep -rn -A 3 "/" src',
    'rg -C 3 "//" src',
    'rg -g "*.ts" "C:" src',
    'rg -e "/" src',
    'rg -ie / src',
    'rg -e a -e / src',
    'grep -rn --include="*.ts" needle src',
    'rg --max-count 5 "/" src',
  ])
    assert.equal(await decision(command), undefined, command);
  for (const command of [
    'grep -rn -A 3 foo /',
    'rg -g "*.ts" foo /',
    'rg -e foo /',
    'rg -A3 foo /',
    'grep -r --include="*.ts" needle /',
    'rg --files -g "*.ts" /',
    'rg -n -- foo /',
  ])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("a heredoc written with CRLF line ends closes, so a walk after it is refused", async () => {
  assert.equal((await decision("cat <<EOF > notes.md\r\nsee below\r\nEOF\r\nfind / -name x"))?.permissionDecision, "deny");
  assert.equal((await decision("cat <<-EOF\r\n\tx\r\n\tEOF\r\nfind / -name x"))?.permissionDecision, "deny");
  assert.equal(await decision("cat <<'EOF'\r\nfind / -name x\r\nEOF\r\nls src"), undefined);
});

test("the PowerShell tool is guarded only for the Git Bash commands it runs", async () => {
  const powershell = async (command) => {
    const out = (await runPreToolUse({ ...events.PreToolUse, tool_name: "PowerShell", tool_input: { command } })).stdout;
    return out ? JSON.parse(out).hookSpecificOutput : undefined;
  };
  for (const command of ["bash -c 'find / -name x'", "& 'C:\\Program Files\\Git\\bin\\bash.exe' -lc \"grep -rn foo /\"", "Get-Date; sh -c 'du -sh /'"])
    assert.equal((await powershell(command))?.permissionDecision, "deny", command);
  for (const command of ["Get-ChildItem -Recurse /", "ls -R /", "bash -c 'find src -name x'", "Write-Host \"find / -name x\""])
    assert.equal(await powershell(command), undefined, command);
});

test("a path that begins with a substitution is not the disk's root, whatever follows it", async () => {
  for (const command of [
    'F="$TEMP/a.md"; grep -rn "settings.read" "$(dirname $F)/.." --include=*.md -l | head',
    'find "$(git rev-parse --show-toplevel)/" -name "*.ts"',
    "ls -R $(npm root -g)/",
    "du -sh `pwd`/..",
    'find "$(pwd)"/. -name x',
    "find $(dirname $(pwd))/* -name x",
  ])
    assert.equal(await decision(command), undefined, command);
  for (const command of ['grep -rn x "$(cat pattern)" /', "ls $(pwd) ; find / -name x"])
    assert.equal((await decision(command))?.permissionDecision, "deny", command);
});

test("a walk behind a variable set from a substitution, or behind a program that starts it, is refused", async () => {
  for (const command of ['PATH="$(pwd)/bin:$PATH" find / -name x', "flock /tmp/l find / -name x", "watch 'find / -name x'"]) assert.equal((await decision(command))?.permissionDecision, "deny", command);
  for (const command of ['PATH="$(pwd)/bin:$PATH" find . -name x', 'X="$(pwd)/" ls', "tmux new-session -d -s w -c / 'find . -name x'"]) assert.equal(await decision(command), undefined, command);
});

test("a walk of the root inside WSL, which has no registry, goes on", async () => {
  for (const command of ["wsl find / -name x", 'wsl -d Ubuntu -e bash -lc "find / -name x"', "wsl -u root -- du -sh /", "watch 'wsl du -sh /'"]) assert.equal(await decision(command), undefined, command);
  assert.equal((await decision("wsl ls; find / -name x"))?.permissionDecision, "deny");
});
