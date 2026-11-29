// Shared parts of the routing benchmarks: the judge call, the skill and agent
// descriptions at the working tree or a git ref, and the request files.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..", "..");
export const MODEL = process.env.JUDGE_MODEL ?? "sonnet";

export const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
export const jsonl = (name) => readFileSync(join(here, name), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));

// Runs claude -p in an empty folder, so no project file loads. `args` are the
// flags after -p, and `prepare(cwd)` may set the folder up first. Resolves
// with the stdout text and the stderr or spawn error.
export function claude(args, prompt, prepare) {
  const cwd = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  prepare?.(cwd);
  return new Promise((done) => {
    const child = spawn("claude", ["-p", ...args], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", (e) => (err += e.message));
    child.on("close", (code) => {
      // On Windows a process the session started can hold the folder for a
      // moment after it exits. An empty folder left in the temp dir is harmless.
      try {
        rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {}
      done({ code, out, err });
    });
    child.stdin.end(prompt);
  });
}

// One judge call with no tools, plugins, MCP servers or user settings and a
// replaced system prompt, so only the text passed in decides the answer.
// Resolves with the JSON object the judge wrote, or with the error.
export async function judge(system, prompt) {
  const { code, out, err } = await claude(
    ["--model", MODEL, "--tools", "", "--strict-mcp-config", "--setting-sources", "project,local", "--disable-slash-commands",
      "--no-session-persistence", "--max-turns", "1", "--output-format", "json", "--system-prompt", system],
    prompt,
  );
  try {
    const r = JSON.parse(out);
    const text = String(r.result ?? "");
    return { ok: true, answers: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), cost: r.total_cost_usd ?? 0 };
  } catch (e) {
    return { ok: false, error: `claude exit ${code}: ${e.message} ${err.slice(0, 300)}`, cost: 0 };
  }
}

// Every skill and agent with its description, from the working tree or, with
// a ref, from that commit.
export function items(ref) {
  const list = ref ? (dir) => git("ls-tree", "--name-only", `${ref}:${dir}`).split("\n").filter(Boolean) : (dir) => readdirSync(join(root, dir));
  const read = ref ? (path) => git("show", `${ref}:${path}`) : (path) => readFileSync(join(root, path), "utf8");
  const item = (kind, name, path) => {
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(read(path))?.[1] ?? "";
    const raw = (/^description:(.*)$/m.exec(block)?.[1] ?? "").trim();
    // A double-quoted YAML string escapes as JSON does for the \" and \\ that descriptions use.
    const description = raw.startsWith('"') ? JSON.parse(raw) : raw.replace(/^'(.*)'$/, "$1");
    return { id: `${kind}:${name}`, name, description };
  };
  return [
    ...list("skills").map((name) => item("skill", name, `skills/${name}/SKILL.md`)),
    ...list("agents").map((file) => item("agent", file.replace(/\.md$/, ""), `agents/${file}`)),
  ];
}

// The same order for the same seed, so two description sets are judged on
// the same item and request orders.
export function shuffled(list, seed) {
  const a = [...list];
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export const dollars = (results) => `$${results.reduce((n, r) => n + r.cost, 0).toFixed(2)}`;
