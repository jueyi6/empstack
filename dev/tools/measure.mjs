// What dev/tools/port-review.mjs, dev/tools/token-report.mjs and dev/tools/hook-bench.mjs
// share: git at a ref, a temporary worktree, token counts, the hook commands
// plugin/hooks/hooks.json registers, compact tables and saved baselines.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const pluginRoot = join(root, "plugin");

export const git = (args, cwd = root) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

export function showAt(ref, path, cwd = root) {
  const r = spawnSync("git", ["show", `${ref}:${path}`], { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
  return r.status === 0 ? r.stdout : null;
}

export const readOr = (file, fallback = null) => (existsSync(file) ? readFileSync(file, "utf8") : fallback);

export function worktree(ref) {
  const dir = join(mkdtempSync(join(tmpdir(), "empstack-base-")), "tree");
  git(["worktree", "add", "-q", "--detach", dir, ref]);
  return {
    dir,
    remove() {
      spawnSync("git", ["worktree", "remove", "--force", dir], { cwd: root });
      rmSync(dirname(dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      spawnSync("git", ["worktree", "prune"], { cwd: root });
    },
  };
}

// Which instructions of the person's the sessions started in `dir` get: "personal" or "none".
// --setting-sources project,local does not keep them out: below the home folder Claude Code
// finds ~/.claude as a parent folder's. `clean` leaves out every CLAUDE.md, the rules and auto
// memory, through variables each later session inherits.
export function instructions(clean, dir, { env = process.env, home = homedir() } = {}) {
  if (clean) Object.assign(env, { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" });
  const isOff = !["", "0", "false"].includes(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? "");
  const up = relative(home, dir);
  const isBelowHome = !isAbsolute(up) && !/^\.\.([\\/]|$)/.test(up);
  const hasAny = ["CLAUDE.md", ".claude/CLAUDE.md", ".claude/rules"].some((f) => existsSync(join(home, f)));
  return !isOff && isBelowHome && hasAny ? "personal" : "none";
}

// The names in `const <name> = new Set([...])` of a source text such as
// dev/tools/check.mjs, comments dropped; a bare identifier is looked up in `idents`.
export function parseSet(source, name, idents = {}) {
  const m = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`).exec(source);
  if (!m) return [];
  const body = m[1].replace(/\/\/.*$/gm, "");
  return [...body.matchAll(/"([^"]+)"|'([^']+)'|\b([A-Za-z_$][\w$]*)\b/g)].map((x) => x[1] ?? x[2] ?? idents[x[3]]).filter(Boolean);
}

// Tokens: the count_tokens API when ANTHROPIC_API_KEY is set, else chars / 4.
export const estimate = (text) => Math.round((text ?? "").length / 4);
export function tokenCounter({ key = process.env.ANTHROPIC_API_KEY, model = process.env.EMPSTACK_TOKEN_MODEL || "claude-haiku-5-5", width = 6 } = {}) {
  if (!key) return { exact: false, label: "est (chars/4)", count: async (text) => estimate(text) };
  const cache = new Map();
  let running = 0;
  const waiting = [];
  const slot = () => (running < width ? (running++, Promise.resolve()) : new Promise((r) => waiting.push(r)));
  const free = () => (waiting.length ? waiting.shift()() : running--);
  async function raw(text) {
    await slot();
    try {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch("https://api.anthropic.com/v1/messages/count_tokens", {
          method: "POST",
          headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model, messages: [{ role: "user", content: text }] }),
        });
        if ((res.status === 429 || res.status >= 500) && attempt < 4) {
          await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
          continue;
        }
        if (!res.ok) throw new Error(`count_tokens: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
        return (await res.json()).input_tokens;
      }
    } finally {
      free();
    }
  }
  // A message's framing, measured once on a one-token text and taken off every count.
  let framing;
  const count = async (text) => {
    if (!text) return 0;
    const id = createHash("sha1").update(text).digest("hex");
    if (!cache.has(id)) cache.set(id, (async () => Math.max(0, (await raw(text)) - (await (framing ??= raw("x").then((n) => n - 1)))))());
    return cache.get(id);
  };
  return { exact: true, label: `count_tokens ${model}`, count };
}

export function hookCommands(pluginRoot) {
  const { hooks = {} } = JSON.parse(readFileSync(join(pluginRoot, "hooks", "hooks.json"), "utf8"));
  return Object.entries(hooks).flatMap(([event, groups]) =>
    groups.flatMap((g) => g.hooks.filter((h) => h.type === "command").map((h) => ({ event, command: h.command, label: /\/([\w.-]+?)(?:\.m?js)?"/.exec(h.command)?.[1] ?? h.command }))),
  );
}

// The environment a hook runs in here: no empstack or TokenEconomizer setting
// of the person's, state in `scratch`, and the plugin at `pluginRoot`.
export function hookEnv(pluginRoot, scratch) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EMPSTACK_|TE_|TOKENECONOMIZER_|CLAUDE_)/.test(k)));
  mkdirSync(join(scratch, "repo", ".git"), { recursive: true });
  return {
    ...env,
    CLAUDE_PLUGIN_ROOT: pluginRoot.replace(/\\/g, "/"),
    CLAUDE_CONFIG_DIR: join(scratch, "claude"),
    EMPSTACK_STATE_DIR: join(scratch, "state"),
    TOKENECONOMIZER_HOME: join(scratch, "te"),
    EMPSTACK_SWITCHES_FILE: join(scratch, "no-switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(scratch, "no-language.json"),
  };
}

export function runHook(command, input, env) {
  const t = process.hrtime.bigint();
  const r = spawnSync("sh", ["-c", command], { input: JSON.stringify(input), env, encoding: "utf8", maxBuffer: 1 << 26 });
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export function hookContext(stdout) {
  try {
    const out = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");
    const c = out.hookSpecificOutput?.additionalContext;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}

export const events = () => JSON.parse(readFileSync(join(root, "dev", "tests", "hooks", "fixtures", "events.json"), "utf8"));

export const fmt = (n) => (n == null ? "-" : Math.round(n).toLocaleString("en-US"));
export const signed = (n) => (n == null ? "-" : n === 0 ? "0" : `${n > 0 ? "+" : "-"}${fmt(Math.abs(n))}`);

export function table(header, rows) {
  const all = [header, ...rows].map((r) => r.map((c) => String(c ?? "")));
  const widths = header.map((_, i) => Math.max(...all.map((r) => r[i]?.length ?? 0)));
  return all.map((r) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ").trimEnd()).join("\n");
}

const baselineFile = (kind, name) => join(tmpdir(), "empstack-bench", `${kind}-${String(name).replace(/[^\w.-]/g, "_")}.json`);
export function saveBaseline(kind, name, data) {
  const file = baselineFile(kind, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), ...data }, null, 2) + "\n");
  return file;
}
export function loadBaseline(kind, name) {
  const file = baselineFile(kind, name);
  if (!existsSync(file)) throw new Error(`no baseline "${name}" at ${file}; make one with --save ${name}`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// Files the model reads as text: skills and agents. Other files cost no prompt tokens.
export const modelReads = (path) => /^plugin\/(skills|agents)\//.test(path) && /\.(md|txt|json|ya?ml)$/.test(path);

// The value of a count option such as --runs: a whole number of 1 or more. Anything else ends the
// tool with exit 2 before it works, where Number("abc") would carry NaN into a loop that ran no
// time and reported no regression.
export function count(name, text, least = 1) {
  const n = Number(text);
  if (String(text).trim() === "" || !Number.isInteger(n) || n < least) {
    console.error(`--${name} takes a whole number of ${least} or more, got "${text}"`);
    process.exit(2);
  }
  return n;
}

// Whether `url` (import.meta.url) is the script node was started on. Node resolves a symlink or a
// Windows junction in the script's path for the module's URL and not for argv[1], so both are resolved.
export const isMain = (url) => {
  const real = (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return path;
    }
  };
  return Boolean(process.argv[1]) && real(resolve(process.argv[1])) === real(fileURLToPath(url));
};
