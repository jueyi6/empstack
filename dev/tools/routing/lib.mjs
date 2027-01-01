// Shared parts of the routing benchmarks: the judge call, the skill and agent
// descriptions at the working tree or a git ref, and the request files.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { frontmatter } from "../frontmatter.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..", "..", "..");
export const pluginRoot = join(root, "plugin");
export const MODEL = process.env.JUDGE_MODEL ?? "sonnet";

export const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
export const jsonl = (name) => readFileSync(join(here, name), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));

// An npm install on Windows leaves claude as claude.cmd, which only cmd.exe
// runs. So on Windows claude goes through cmd, which finds claude.exe as well,
// with each argument quoted. cmd cannot pass a quote, a % or a line break
// inside an argument.
export function command(args) {
  if (process.platform !== "win32") return ["claude", args, {}];
  const quoted = args.map((a) => {
    if (/["%\r\n]/.test(a)) throw new Error(`cmd.exe cannot pass this argument to claude: ${JSON.stringify(a.slice(0, 60))}`);
    return `"${a.replace(/\\+$/, "$&$&")}"`;
  });
  return [["claude", ...quoted].join(" "), undefined, { shell: true }];
}

export function claudeSync(args, options) {
  const [file, rest, extra] = command(args);
  return spawnSync(file, rest, { windowsHide: true, ...options, ...extra });
}

// Runs claude -p in an empty folder, so no project file loads. `args` are the
// flags after -p, and `prepare(cwd)` may set the folder up first. TE_DISABLE
// keeps TokenEconomizer, which a session with this checkout as a plugin runs,
// from recording the throwaway folder as a project. Resolves with the exit
// code, the stdout text and the stderr or spawn error. A session still running
// after `timeout` ms is killed.
export function claude(args, prompt, { prepare, timeout = 600_000 } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "empstack-routing-"));
  prepare?.(cwd);
  const [file, rest, extra] = command(["-p", ...args]);
  return new Promise((done) => {
    const child = spawn(file, rest, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, TE_DISABLE: "1" }, windowsHide: true, ...extra });
    let out = "";
    let err = "";
    // Killing cmd.exe would leave claude running and the pipes open.
    const timer = setTimeout(() => {
      err += `timed out after ${timeout / 1000} s. `;
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      else child.kill("SIGKILL");
    }, timeout);
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.stdin.on("error", () => {}); // a claude that never started closes stdin first
    child.on("error", (e) => (err += e.message));
    child.on("close", (code) => {
      clearTimeout(timer);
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
// replaced system prompt. The person's CLAUDE.md and rules reach it unless the
// bench runs with --clean; then only the text passed in decides the answer. The
// system prompt goes in a file, since it holds line breaks.
// Resolves with the JSON object the judge wrote, or with the error.
export async function judge(system, prompt) {
  const { code, out, err } = await claude(
    ["--model", MODEL, "--tools", "", "--strict-mcp-config", "--setting-sources", "project,local", "--disable-slash-commands",
      "--no-session-persistence", "--max-turns", "1", "--output-format", "json", "--system-prompt-file", "system-prompt.md"],
    prompt,
    { prepare: (cwd) => writeFileSync(join(cwd, "system-prompt.md"), system) },
  );
  try {
    const r = JSON.parse(out);
    const text = String(r.result ?? "");
    return { ok: true, answers: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), cost: r.total_cost_usd ?? 0 };
  } catch (e) {
    return { ok: false, error: `claude exit ${code}: ${e.message} ${err.slice(0, 300)}`, cost: 0 };
  }
}

export function items(ref) {
  const paths = ref
    ? git("ls-tree", "-r", "-z", "--name-only", ref, "--", "skills", "agents", "plugin/skills", "plugin/agents").split("\0")
    : [...readdirSync(join(pluginRoot, "skills")).map((name) => `plugin/skills/${name}/SKILL.md`), ...readdirSync(join(pluginRoot, "agents")).map((f) => `plugin/agents/${f}`)];
  // A ref from before the plugin/ folder holds the same files at the repo root.
  const skill = (path) => /^(?:plugin\/)?skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1];
  const agent = (path) => /^(?:plugin\/)?agents\/([^/]+)\.md$/.exec(path)?.[1];
  const found = [
    ...paths.filter(skill).map((path) => ({ id: `skill:${skill(path)}`, name: skill(path), path })),
    ...paths.filter(agent).map((path) => ({ id: `agent:${agent(path)}`, name: agent(path), path })),
  ];
  const texts = ref ? show(ref, found.map((f) => f.path)) : found.map((f) => readFileSync(join(root, f.path), "utf8"));
  return found.map(({ id, name }, i) => {
    const fields = frontmatter(texts[i]);
    return { id, name, description: fields?.description ?? "", isSeen: fields?.["disable-model-invocation"] !== "true" };
  });
}

function show(ref, paths) {
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd: root, input: paths.map((p) => `${ref}:${p}\n`).join(""), maxBuffer: 1 << 28 });
  let at = 0;
  return paths.map((path) => {
    const eol = out.indexOf(10, at);
    const header = out.toString("utf8", at, eol);
    const size = /^\S+ blob (\d+)$/.exec(header)?.[1];
    if (!size) throw new Error(`git cat-file ${ref}:${path}: ${header}`);
    at = eol + 1 + Number(size) + 1;
    return out.toString("utf8", eol + 1, at - 1);
  });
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
