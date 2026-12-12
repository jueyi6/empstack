import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as config from "../../../plugin/hooks/config.ts";
import { claudeDir } from "../../../plugin/hooks/lib/home.mjs";
import { languageFile } from "../../../plugin/hooks/lib/language-file.mjs";
import { nodeIo } from "../../../plugin/hooks/lib/node-io.mjs";
import { ENV as TE_ENV } from "../../../plugin/hooks/lib/te/config.mjs";
import { stateRoot } from "../../../plugin/hooks/lib/store.mjs";
import { switchesFile } from "../../../plugin/hooks/lib/switches.mjs";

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

const hooksModule = async () => ({
  claudeDir: await config.configDir(engine),
  switches: await config.switchesFile(engine),
  language: await config.languageFile(engine),
  state: await config.stateRoot(engine),
  te: await config.teHome(engine),
});
const commandHooks = async () => ({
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

test("the hooks module names every TokenEconomizer variable its settings read", async () => {
  const asked = new Set();
  const hookEnv = async () => new Proxy({}, { get: (_, name) => void (name !== "then" && asked.add(name)) });
  await config.teEnv({ env: { get: async (name) => void asked.add(name) }, process: { hookEnv } });
  assert.deepEqual([...asked].sort(), [...TE_ENV].sort());
});

for (const [name, changes] of Object.entries(cases))
  test(`the hooks module finds empstack's files where the command hooks do, ${name}`, () =>
    withEnv(changes, async () => assert.deepEqual(await hooksModule(), await commandHooks())));
