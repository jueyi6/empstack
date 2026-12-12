// The checks' io on Node, where the tests run them.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeTeHome, claudeDir } from "./home.mjs";
import { languageFile } from "./language-file.mjs";
import { parseJsonl, TAIL_BYTES } from "./lines.mjs";
import { stateRoot, writeText } from "./store.mjs";
import { switchesFile } from "./switches.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const TE = fileURLToPath(new URL("../../te/scripts/te", import.meta.url));

const attempt = (read) => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

function head(path, bytes) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(bytes);
    return buf.subarray(0, readSync(fd, buf, 0, bytes, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function readTail(path, tailBytes) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - tailBytes);
    const buf = Buffer.allocUnsafe(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start === 0 ? text : text.slice(text.indexOf("\n") + 1);
  } finally {
    closeSync(fd);
  }
}

// The whole lines past byte `from`, from at most the last `maxBytes`, and the byte after them. A `from` past the end (file replaced) reads from the tail.
export function readFrom(path, from, maxBytes) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const at = from <= size ? from : 0;
    const start = Math.max(at, size - maxBytes);
    const buf = Buffer.allocUnsafe(size - start);
    const read = buf.subarray(0, readSync(fd, buf, 0, buf.length, start));
    const whole = read.lastIndexOf(10) + 1;
    const text = read.subarray(0, whole).toString("utf8");
    const lines = (start === at ? text : text.slice(text.indexOf("\n") + 1)).split("\n");
    return { lines: lines.filter((l) => l.trim()), end: start + whole };
  } finally {
    closeSync(fd);
  }
}

export function readJsonl(path, { match, tailBytes = TAIL_BYTES } = {}) {
  let text;
  try {
    text = readTail(path, tailBytes);
  } catch {
    return [];
  }
  return parseJsonl(text, match);
}

function create(path) {
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, "", { flag: "wx" });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

export const nodeIo = (env = process.env) => ({
  read: async (path) => attempt(() => readFileSync(path, "utf8")),
  exists: async (path) => existsSync(path),
  list: async (path) => (attempt(() => readdirSync(path)) ?? []).map((name) => ({ name, mtime: attempt(() => statSync(join(path, name)).mtimeMs) ?? 0 })),
  head: async (path, bytes) => attempt(() => head(path, bytes)),
  tail: async (path, bytes) => attempt(() => readTail(path, bytes)),
  readFrom: async (path, from, maxBytes) => attempt(() => readFrom(path, from, maxBytes)),
  write: async (path, text) => writeText(path, text),
  later: async (work) => void (await work()),
  remove: async (path) => void (attempt(() => (unlinkSync(path), true)) ?? attempt(() => rmdirSync(path))),
  replace: async (path, text) => writeText(path, text),
  realPath: async (path) => attempt(() => realpathSync.native(path)),
  claim: async (path) => create(path),
  create: async (path) => create(path),
  mtime: async (path) => attempt(() => statSync(path).mtimeMs),
  git: async (args, ms) => {
    const { error, status, stdout } = spawnSync("git", args, { env, encoding: "utf8", timeout: ms, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return error ? undefined : { status, stdout };
  },
  isWindows: async () => process.platform === "win32",
  isMac: async () => process.platform === "darwin",
  isCompacting: async () => env.EMPSTACK_COMPACTING === "1",
  stateRoot: async () => stateRoot(env),
  claudeDir: async () => claudeDir(env),
  switchesFile: async () => switchesFile(env),
  languageFile: async () => languageFile(env),
  pluginRoot: PLUGIN_ROOT,
  agents: async () => [],
  report: () => {},
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  restore: async (root, tools) => {
    spawnSync("sh", [TE, "--cwd", root, "toolprune", "restore", "--hook", ...tools], { env, timeout: 4000, stdio: "ignore", windowsHide: true });
  },
  te: {
    home: async () => activeTeHome(env),
    env: async () => env,
    run: async (args, cwd, input = "") => spawnSync("sh", [TE, ...args, "--host", "claude", "--cwd", cwd], { input, env, timeout: 20_000, encoding: "utf8", windowsHide: true }).stdout,
    start: async (args, cwd) => void spawnSync("sh", [TE, ...args, "--host", "claude", "--cwd", cwd], { env, timeout: 60_000, stdio: "ignore", windowsHide: true }),
  },
});
