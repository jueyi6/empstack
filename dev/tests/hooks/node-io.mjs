// The checks' io on Node, where the tests run them.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lastBytes, linesPast } from "../../../plugin/hooks/lib/file-window.mjs";
import { activeTeHome, claudeDir } from "../../../plugin/hooks/lib/home.mjs";
import { languageFile } from "../../../plugin/hooks/lib/language-file.mjs";
import * as paths from "../../../plugin/hooks/lib/paths.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../../../plugin", import.meta.url));
const TE = join(PLUGIN_ROOT, "te", "scripts", "te");

export const stateRoot = (env = process.env) => paths.stateRoot(env, tmpdir());
export const switchesFile = (env = process.env) => paths.switchesFile(env, homedir());

// Tests run events of one session in processes side by side. On Windows a rename onto a file fails with EPERM while another process renames onto or reads it,
// so it is retried up to a second, until it lands or another writer's file does (the later one): waiting for this one starved a writer under load.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
const RETRY_MS = 1000;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const fileId = (path) => statSync(path, { bigint: true, throwIfNoEntry: false })?.ino;

function rename(from, to) {
  const end = Date.now() + RETRY_MS;
  let held;
  for (let tries = 1; ; tries++) {
    try {
      return renameSync(from, to);
    } catch (error) {
      if (!BUSY.has(error.code)) throw error;
      const id = fileId(to);
      if (tries === 1) held = id;
      else if (id !== held) return rmSync(from, { force: true });
      if (Date.now() > end) throw error;
      pause(Math.min(tries * 2, 20));
    }
  }
}

function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, text);
  try {
    rename(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

const attempt = (read) => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

function bytesFrom(path, start, size) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(size - start);
    return buf.subarray(0, readSync(fd, buf, 0, buf.length, start));
  } finally {
    closeSync(fd);
  }
}

async function tail(path, max) {
  const { size } = statSync(path);
  return lastBytes(size, max, async (start) => bytesFrom(path, start, size));
}

async function readFrom(path, from, max) {
  const { size } = statSync(path);
  return linesPast(size, from, max, async (start) => bytesFrom(path, start, size));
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
  head: async (path, bytes) => attempt(() => bytesFrom(path, 0, bytes).toString("utf8")),
  tail: (path, bytes) => tail(path, bytes).catch(() => undefined),
  readFrom: (path, from, maxBytes) => readFrom(path, from, maxBytes).catch(() => undefined),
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
  isCompacting: () => env.TEST_COMPACTING === "1",
  stateRoot: async () => stateRoot(env),
  claudeDir: async () => claudeDir(env),
  switchesFile: async () => switchesFile(env),
  languageFile: async () => languageFile(env),
  pluginRoot: PLUGIN_ROOT,
  agents: async () => [],
  report: () => {},
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  // The plugin stops this after 4 s so a tool call never waits longer. A busy machine can take longer to start Python, and the tests check what a restore does.
  restore: async (root, tools) => {
    spawnSync("sh", [TE, "--cwd", root, "--host", "claude", "toolprune", "restore", "--hook", ...tools], { env, timeout: 60_000, stdio: "ignore", windowsHide: true });
  },
  te: {
    home: async () => activeTeHome(env),
    env: async () => env,
    run: async (args, cwd, input = "") => spawnSync("sh", [TE, ...args, "--host", "claude", "--cwd", cwd], { input, env, timeout: 20_000, encoding: "utf8", windowsHide: true }).stdout,
    start: async (args, cwd) => void spawnSync("sh", [TE, ...args, "--host", "claude", "--cwd", cwd], { env, timeout: 60_000, stdio: "ignore", windowsHide: true }),
  },
});
