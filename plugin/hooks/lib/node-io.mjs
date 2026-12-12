import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { activeTeHome } from "./home.mjs";
import { languageFile } from "./language-file.mjs";
import { writeText } from "./store.mjs";
import { readFrom, readTail } from "./transcript.mjs";

const TE = fileURLToPath(new URL("../../te/scripts/te", import.meta.url));
const TE_HOOK = fileURLToPath(new URL("../../te/scripts/te-hook", import.meta.url));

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

function claim(path) {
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
  list: async (path) => attempt(() => readdirSync(path)) ?? [],
  head: async (path, bytes) => attempt(() => head(path, bytes)),
  tail: async (path, bytes) => attempt(() => readTail(path, bytes)),
  readFrom: async (path, from, maxBytes) => attempt(() => readFrom(path, from, maxBytes)),
  write: async (path, text) => writeText(path, text),
  canReplace: async () => true,
  later: async (save) => void (await save()),
  remove: async (path) => rmSync(path, { force: true }),
  replace: async (path, text) => writeText(path, text),
  realPath: async (path) => attempt(() => realpathSync.native(path)),
  claim: async (path) => claim(path),
  languageFile: async () => languageFile(env),
  agents: async () => [],
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  restore: async (root, tools) => {
    spawnSync("sh", [TE, "--cwd", root, "toolprune", "restore", "--hook", ...tools], { env, timeout: 4000, stdio: "ignore", windowsHide: true });
  },
  te: {
    home: async () => activeTeHome(env),
    env: async () => ({ loopguard: env.TE_LOOPGUARD, spiral: env.TE_SPIRAL, toolprune: env.TE_TOOLPRUNE, untool: env.TE_UNTOOL, repomap: env.TE_REPOMAP }),
    run: async (input) =>
      spawnSync("sh", [TE_HOOK, "--host", "claude"], { input: JSON.stringify(input), env, timeout: 60_000, encoding: "utf8", windowsHide: true }).stdout,
  },
});
