// A long synthetic session: the repository it worked in and its transcript, for the benches that time
// what the hooks do with one.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import "../tests/no-git-env.mjs";

// A repository of `count` files at `root` that all call greet() from lib.mjs, committed. Gives their paths.
export function buildRepo(root, count) {
  const files = [];
  for (let i = 0; i < count; i++) {
    const dir = `src/feature${i % 40}${i % 7 === 0 ? "/화면 모음" : ""}`;
    const name = i % 10 === 0 ? `my file ${i}.mjs` : i % 10 === 1 ? `화면${i}.mjs` : `file${i}.mjs`;
    files.push(`${dir}/${name}`);
  }
  const write = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  write("lib.mjs", 'export function greet(name) {\n  return "hi " + name;\n}\n');
  for (const f of files) write(f, 'import { greet } from "../../lib.mjs";\ngreet("x");\n');
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "bench@example.com");
  git("config", "user.name", "bench");
  git("config", "core.autocrlf", "false");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return files;
}

// The transcript lines of a session of about `bytes` bytes in that repository, the same each time, whose last call renames greet().
export function buildTranscript(root, files, bytes) {
  let seed = 42;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const lines = [{ type: "user", message: { role: "user", content: "greet 이름을 바꿔 줘." } }];
  let id = 0;
  let size = 0;
  const push = (name, input, content) => {
    const use = { type: "assistant", message: { content: [{ type: "tool_use", id: `t${++id}`, name, input }] } };
    const result = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${id}`, content }] } };
    lines.push(use, result);
    size += JSON.stringify(use).length + JSON.stringify(result).length + 2;
  };
  const gitBash = (p) => p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
  const words = ["const", "value", "return", "import", "파일", "변경", "확인", "함수", "export", "await", "result", "경로"];
  const filler = () => {
    const rows = [];
    for (let r = 0; r < 40; r++) {
      const kind = random();
      if (kind < 0.3) rows.push(`import { ${pick(words)} } from "./${pick(words)}.mjs";`);
      else if (kind < 0.5) rows.push(`// ${pick(words)} ${pick(words)} ${pick(words)}를 ${pick(words)}함`);
      else rows.push(`  ${pick(words)} ${pick(words)} = ${pick(words)}(${Math.floor(random() * 1000)});`);
    }
    return rows.map((row, n) => `${n + 1}\t${row}`).join("\n");
  };
  while (size < bytes) {
    const roll = random();
    const file = pick(files);
    if (roll < 0.04) push("Read", { file_path: join(root, file) }, filler());
    else if (roll < 0.06) push("Bash", { command: `cat "${gitBash(join(root, file))}"` }, filler());
    else if (roll < 0.1) {
      const listed = Array.from({ length: 30 }, () => pick(files));
      push("Bash", { command: "git ls-files other" }, listed.map((f) => (random() < 0.8 ? `other/${f}` : `${f}.bak`)).join("\n"));
    } else if (roll < 0.12) push("Grep", { pattern: "greet", path: root }, `./${file}:2:greet("x");`);
    else push("Bash", { command: `node ${pick(words)}.mjs` }, filler());
  }
  push("Edit", { file_path: join(root, "lib.mjs"), old_string: "export function greet(name) {", new_string: "export function welcome(name) {" }, "ok");
  return lines;
}
