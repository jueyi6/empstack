// Which calls only read empstack's own skill files, the ones the session-start note sends the model to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readsOwnSkills } from "../../../plugin/hooks/lib/own-files.mjs";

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
