import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as config from "../../../plugin/hooks/config.ts";
import { claudeDir } from "../../../plugin/hooks/lib/home.mjs";
import { wholePath } from "../../../plugin/hooks/lib/paths.mjs";
import { languageFile } from "../../../plugin/hooks/lib/language-file.mjs";
import { ENV as TE_ENV } from "../../../plugin/hooks/lib/te/config.mjs";
import { nodeIo, stateRoot, switchesFile } from "./node-io.mjs";

const isWindows = process.platform === "win32";

// The hooks module's engine on this process's environment: names match in any case on Windows,
// and only hooks get CLAUDE_PLUGIN_DATA.
const get = (name) => (isWindows ? Object.entries(process.env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1] : process.env[name]);
const engine = {
  env: { get: async (name) => get(name) },
  session: { info: async () => ({ platform: isWindows ? "windows" : process.platform }) },
  process: { hookEnv: async () => ({ CLAUDE_PLUGIN_DATA: get("CLAUDE_PLUGIN_DATA") }) },
  fs: { read: async () => "", write: async () => {} },
};

async function withEnv(changes, run) {
  const saved = Object.fromEntries(Object.keys(changes).map((key) => [key, process.env[key]]));
  const set = (values) => Object.entries(values).forEach(([key, value]) => (value === undefined ? delete process.env[key] : (process.env[key] = value)));
  set(changes);
  try {
    return await run();
  } finally {
    set(saved);
  }
}

// A fresh copy each time: the module reads the folders once per load, and each case is a load of its own.
let loads = 0;
const hooksModule = async () => {
  const loaded = await import(`../../../plugin/hooks/config.ts?load=${++loads}`);
  return {
    claudeDir: await loaded.configDir(engine),
    switches: await loaded.switchesFile(engine),
    language: await loaded.languageFile(engine),
    state: await loaded.stateRoot(engine),
    te: await loaded.teHome(engine),
  };
};
const inNode = async () => ({
  claudeDir: claudeDir(),
  switches: switchesFile(),
  language: languageFile(),
  state: stateRoot(),
  te: await nodeIo().te.home(),
});

const dir = mkdtempSync(join(tmpdir(), "empstack-paths-"));
const cases = {
  "as this machine has it": {},
  "with no CLAUDE_CONFIG_DIR": { CLAUDE_CONFIG_DIR: undefined },
  "with every file moved by its variable": {
    CLAUDE_CONFIG_DIR: join(dir, "config"),
    EMPSTACK_SWITCHES_FILE: join(dir, "board.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "lang.json"),
    EMPSTACK_STATE_DIR: join(dir, "state"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
  },
  // Git Bash sets TMPDIR to a path of its own, which Node does not read on Windows.
  "with no plugin data folder and a TMPDIR apart from TEMP": {
    CLAUDE_PLUGIN_DATA: undefined,
    EMPSTACK_STATE_DIR: undefined,
    TMPDIR: "/c/elsewhere/T/",
    TEMP: join(dir, "temp"),
    TMP: join(dir, "tmp"),
  },
  "with TokenEconomizer turned off": { TE_DISABLE: "yes" },
  "with a TokenEconomizer side call": { TE_DISABLE: undefined, TE_SIDECALL: "1" },
};

test("a path as a model writes it becomes whole: from the home folder, a drive as Git Bash spells it, or the working folder", () => {
  const windows = { cwd: "C:\\work", home: "C:\\Users\\me", isWindows: true };
  const paths = (at, ...all) => all.map((path) => wholePath(path, at));
  assert.deepEqual(paths(windows, "~/Desktop/a.png", "/c/Users/me/a.png", "D:\\a.png", "/tmp/a.png", "~a.png"), ["C:\\Users\\me/Desktop/a.png", "C:/Users/me/a.png", "D:\\a.png", "/tmp/a.png", "C:\\work/~a.png"]);
  assert.deepEqual(paths({ cwd: "/work", home: "/home/me", isWindows: false }, "~/a.png", "/c/a.png", "a.png"), ["/home/me/a.png", "/c/a.png", "/work/a.png"]);
});

test("the hooks module names every TokenEconomizer variable its settings read", async () => {
  const asked = new Set();
  const hookEnv = async () => new Proxy({}, { get: (_, name) => void (name !== "then" && asked.add(name)) });
  await config.teEnv({ env: { get: async (name) => void asked.add(name) }, process: { hookEnv } });
  assert.deepEqual([...asked].sort(), [...TE_ENV].sort());
});

for (const [name, changes] of Object.entries(cases))
  test(`the hooks module finds empstack's files where its Node scripts do, ${name}`, () =>
    withEnv(changes, async () => assert.deepEqual(await hooksModule(), await inNode())));
