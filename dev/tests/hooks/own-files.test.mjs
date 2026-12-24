// Which calls only read empstack's own skill files, the ones the session-start note sends the model to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openedFiles, readsOwnSkills } from "../../../plugin/hooks/lib/own-files.mjs";

const WIN = "C:\\Users\\a b\\플러그인\\plugin";
const own = "C:/Users/a b/플러그인/plugin/skills";
const read = (file_path, root = WIN) => readsOwnSkills("Read", { file_path }, root);
const bash = (command, root = WIN) => readsOwnSkills("Bash", { command }, root);

test("a Read inside the skills folder is one, in any spelling of the same path", () => {
  for (const path of [`${own}/grill/SKILL.md`, `${WIN}\\skills\\grill\\SKILL.md`, `c:${own.slice(2)}/grill/SKILL.md`, `/c${own.slice(2)}/grill/SKILL.md`]) assert.equal(read(path), true, path);
  assert.equal(read("/p/skills/grill/SKILL.md", "/p"), true);
});

test("a Read anywhere else is not", () => {
  for (const path of [`${own}/../../secret.md`, `${own}`, `${own}-other/x.md`, "C:/Users/a b/플러그인/plugin/hooks/io.ts", "/etc/passwd", "skills/grill/SKILL.md", "", undefined]) assert.equal(read(path), false, String(path));
  assert.equal(read("/p/Skills/x.md", "/p"), false, "another folder where case counts");
  assert.equal(read("/skills/x.md", ""), false, "no plugin folder known");
});

test("a shell command that only cats or heads skill files is one", () => {
  for (const command of [`cat "${own}/grill/SKILL.md"`, `cat '${own}/grill/SKILL.md'`, `head -5 "${own}/a.md"`, `head -n 20 "${own}/a.md"`, `cat "${own}/a.md" "${own}/b/c.md"`, ` cat "${own}/a.md" `]) assert.equal(bash(command), true, command);
  assert.equal(bash("cat /p/skills/grill/SKILL.md", "/p"), true);
});

test("a shell command with anything more in it is not", () => {
  const file = `"${own}/a.md"`;
  for (const command of [
    `cat ${file} && touch x`, `cat ${file}; ls`, `cat ${file} | sh`, `cat ${file} > x`, `cat ${file} &`, `cat ${file}\ntouch x`, `cat ${file} "C:/secret.md"`, `cat ${file} /etc/passwd`,
    `cat "${own}/$(touch x).md"`, `cat "${own}/\`touch x\`.md"`, `cat "${own}/$HOME.md"`, `cat "${own}/../../a.md"`, `cat "${own}/run.sh"`, `cat ${own}/a.md`, `rm ${file}`, `X=1 cat ${file}`, `cat`, "", undefined,
  ]) assert.equal(bash(command), false, String(command));
  assert.equal(bash("cat /p/skills/*.md", "/p"), false);
  assert.equal(bash("cat /p/skills/{a,b}.md", "/p"), false);
});

test("no other tool is, whatever path it names", () => {
  for (const tool of ["Edit", "Write", "PowerShell"]) assert.equal(readsOwnSkills(tool, { file_path: `${own}/a.md`, command: `cat "${own}/a.md"` }, WIN), false);
});

test("a file the shell prints whole or nearly whole is opened, as one the Read tool reads is", () => {
  const file = "/p/skills/grill/SKILL.md";
  const opened = (command, tool = "Bash") => openedFiles(tool, { command });
  assert.deepEqual(openedFiles("Read", { file_path: file }), [file]);
  for (const command of [
    `cat ${file}`, `cat -n "${file}" 2>/dev/null`, `cat ${file} 2>&1`, `cat ${file} | head -60`, `head -n 60 ${file}`, `head -n60 ${file}`, `sed -n '1,120p' ${file}`, `sed -n '1,$p' ${file} | tr -d '\r'`,
    `cd /p && ls; cat ${file} || true`, `cd /p/skills/grill && cat SKILL.md`, `cd /p/skills && cd grill && cat ./SKILL.md`,
  ])
    assert.deepEqual(opened(command).map((path) => path.replace("/./", "/")), [file], command);
  assert.deepEqual(opened(`cat ${file} /p/skills/empstack/playbooks/bug-fix.md /p/run.sh`), [file, "/p/skills/empstack/playbooks/bug-fix.md"]);
  const win = "C:\\p\\skills\\grill\\SKILL.md";
  for (const command of [`Get-Content "${win}"`, `gc -Raw -LiteralPath '${win}'`, `Get-Content ${win} -TotalCount 80`, `Get-Content -Path "${win}" -Encoding utf8 | Select-Object -First 100`, `(Get-Content "${win}") | Out-String`, `Set-Location C:\\p\\skills\\grill; type SKILL.md`])
    assert.deepEqual(opened(command, "PowerShell"), ["C:/p/skills/grill/SKILL.md"], command);
});

test("a search over a file, a glance at it, a copy and a write do not open it", () => {
  const file = "/p/skills/grill/SKILL.md";
  for (const command of [
    `grep -n steps ${file}`, `cat ${file} | grep steps`, `cat ${file} 2>&1 | grep steps`, `cat ${file} | wc -l`, `head -5 ${file}`, `head ${file}`, `cat ${file} | head -5`, `tail -80 ${file}`, `sed -n '80,160p' ${file}`,
    `sed -n '/Steps/p' ${file}`, `sed -i s/a/b/ ${file}`, `cat ${file} > /tmp/x`, `cat > ${file} <<'EOF'\ntext\nEOF`, `echo "cat ${file}"`, `N=$(cat ${file} | wc -c)`, `SIZE=$(cat ${file})`, `git diff ${file}`, "", undefined,
  ])
    assert.deepEqual(openedFiles("Bash", { command }), [], String(command));
  for (const command of [`Select-String steps ${file}`, `Get-Content ${file} | Select-String steps`, `Get-Content ${file} -TotalCount 5`, `Get-Content ${file} -Tail 80`]) assert.deepEqual(openedFiles("PowerShell", { command }), [], command);
  assert.deepEqual(openedFiles("Edit", { file_path: file }), []);
});
