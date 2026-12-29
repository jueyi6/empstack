// The hooks module as it is, in plain Node, with a small stand-in for the engine: what Claude Code's own test kit cannot raise, an API request
// (http.fetch) and the person closing the sidebar (ui.close). Everything else about the module is in module.test.tsx, which needs the `claude` program.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TSC } from "../../tools/hooks-typecheck.mjs";

// The engine has it; the Node that CI runs may not.
Uint8Array.fromBase64 ??= (text) => new Uint8Array(Buffer.from(text, "base64"));

const HOOKS = join(import.meta.dirname, "..", "..", "..", "plugin", "hooks");
const it = (name, body) => test(name, { skip: !existsSync(TSC) && "tsc is not installed (npm ci --ignore-scripts in plugin/skills/empstack/scripts)" }, body);

let out;
before(() => {
  if (!existsSync(TSC)) return;
  out = mkdtempSync(join(tmpdir(), "empstack-module-"));
  const slashed = (path) => path.replace(/\\/g, "/");
  const compilerOptions = {
    target: "es2023", module: "commonjs", moduleResolution: "bundler", jsx: "react", jsxFactory: "h", jsxFragmentFactory: "Fragment",
    noCheck: true, types: [], rootDir: slashed(HOOKS), outDir: slashed(join(out, "hooks")),
  };
  writeFileSync(join(out, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["*.ts", "*.tsx"].map((files) => slashed(join(HOOKS, files))) }));
  const { status, stdout } = spawnSync(process.execPath, [TSC, "-p", out], { encoding: "utf8" });
  assert.equal(status, 0, stdout);
  cpSync(join(HOOKS, "lib"), join(out, "hooks", "lib"), { recursive: true });
});
after(() => out && rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const ANTHROPIC = "https://api.anthropic.com/v1/messages?beta=true";
const SIGN_IN = "Bearer person-sign-in";
const GUESTS = {
  gpt: { id: "gpt-one", name: "GPT-One", window: 272_000 },
  gemini: { id: "gemini-helium", name: "Gemini Helium", window: 1_048_576 },
};

const TABLE = readFileSync(join(HOOKS, "lib", "prompt-overlay.json"), "utf8");

// The module loaded anew, over files and processes in memory. `answers` gives the status of each request that leaves, 200 by default.
function engine(world = {}) {
  const { files, dataRules, unwritable, answers } = { files: {}, dataRules: [], unwritable: () => false, answers: () => 200, ...world };
  const require = createRequire(join(out, "hooks", "module.js"));
  for (const file of Object.keys(require.cache)) if (file.endsWith(".js")) delete require.cache[file];
  const hooks = [];
  const on = (event, ...rest) => {
    const hook = { event, matcher: rest.length > 1 ? rest[0] : {}, hook: rest.at(-1) };
    hooks.push(hook);
    return { catch: (caught) => void (hook.caught = caught) };
  };
  require("./module.js").register(on, {});

  const env = { HOME: "/home/u", CLAUDE_CONFIG_DIR: "/c", EMPSTACK_STATE_DIR: "/state", PATH: "/bin" };
  const disk = new Map(Object.entries({ "/bin/node": "", "/bin/codex": "", "/state/gemini-key.json": "{}", "/plugin/hooks/lib/prompt-overlay.json": TABLE, ...files }));
  const store = new Map();
  const opened = [];
  const bridges = [];
  const $ = {
    plugin: { name: "empstack", root: "/plugin" },
    env: { get: async (name) => env[name], set: async (name, value) => void (env[name] = value) },
    session: { id: async () => "S1", cwd: async () => "/w", info: async () => ({ platform: "linux", transcriptPath: "/p/S1.jsonl", dataRules }), model: async () => "claude-opus-5-5" },
    clock: { now: async () => Date.now(), sleep: async () => undefined },
    fs: {
      exists: async (path) => disk.has(path),
      stat: async (path) => (disk.has(path) ? { mtimeMs: 0, size: disk.get(path).length, version: 1 } : Promise.reject(new Error(`ENOENT ${path}`))),
      list: async () => [],
      read: async (path, { as } = {}) => {
        const text = disk.get(path);
        if (text === undefined) throw new Error(`ENOENT ${path}`);
        return as === "bytes" ? { base64: Buffer.from(text).toString("base64") } : text.toString();
      },
      write: async (path, text) => {
        if (unwritable(path)) throw new Error("no space left on device");
        disk.set(path, text);
        return { isSet: true };
      },
      rename: async (from, to) => void (disk.set(to, disk.get(from)), disk.delete(from)),
      remove: async (path) => void disk.delete(path),
    },
    process: {
      hookEnv: async () => ({}),
      run: async () => ({ exitCode: 0, stdout: "codex-cli 0.200.0", stderr: "" }),
      // A bridge says where it listens and then nothing until its process ends.
      open: async ({ argv }) => {
        const company = /(gpt|gemini)-bridge\.mjs$/.exec(argv[1])[1];
        const bridge = { argv, company, port: 7001 + bridges.length, token: `token-${bridges.length}` };
        const model = GUESTS[company];
        bridge.pieces = [{ stream: "stdout", text: `${JSON.stringify({ port: bridge.port, token: bridge.token, model, models: [model] })}\n` }];
        bridge.ended = new Promise((resolve) => (bridge.end = () => resolve({ exit: 1 })));
        bridges.push(bridge);
        return { token: bridge };
      },
      read: async ({ token }) => token.pieces.shift() ?? token.ended,
      close: async ({ token }) => token.end(),
    },
    store: { get: async (key) => store.get(key), set: async (key, value) => void store.set(key, value), delete: async (key) => store.delete(key), keys: async () => [...store.keys()] },
    agent: { register: async () => ({ dispose: async () => undefined }) },
    tool: { list: async () => [], register: async () => ({ dispose: async () => undefined }) },
    ui: { invalidate: () => undefined, toast: () => undefined, status: () => undefined, open: async ({ id }) => (opened.push(id), { isPlaced: true }) },
  };

  // Raises an event for the hooks on it, as the engine does; `bottom` is what is beneath them all.
  const raise = async (event, e, bottom, origin = { plugin: "engine", tier: "core" }) => {
    const chain = hooks.filter((h) => h.event === event && Object.entries(h.matcher).every(([key, value]) => [value].flat().includes(e[key])));
    assert.ok(chain.length > 0, `no hook on ${event}`);
    const at = (i) => (i === chain.length ? bottom : (given) => chain[i].hook($, given, Object.assign(at(i + 1), { origin })));
    return at(0)(e);
  };
  const sent = [];
  const send = async (body, { url = ANTHROPIC, origin } = {}) => {
    const e = { url, init: { method: "POST", headers: { "content-type": "application/json", authorization: SIGN_IN, "x-api-key": "person-key" }, body: JSON.stringify(body) } };
    const got = await raise("http.fetch", e, async (out) => {
      sent.push(out);
      const status = answers(sent.length);
      return { value: { status, ok: status === 200, headers: {}, text: "{}" } };
    }, origin);
    return { e, got: got.value };
  };
  // What the engine does with a request whose hook ran past its time: the `.catch`, in a worker that has loaded nothing, or else straight on.
  const overrun = async (body, called = false) => {
    const e = { url: ANTHROPIC, init: { method: "POST", headers: {}, body: JSON.stringify(body) } };
    const next = Object.assign(async (out) => (sent.push(out), { value: { status: 200 } }), { called, error: { message: "over budget" }, origin: { plugin: "engine", tier: "core" } });
    const caught = hooks.find(({ event }) => event === "http.fetch").caught ?? ((_, given, on) => on(given));
    return (await caught($, e, next)).value;
  };
  return { overrun, $, disk, store, opened, bridges, raise, sent, send, require, errors: () => disk.get("/state/hook-errors.log") ?? "" };
}

const asks = (model, more) => ({ model, messages: [{ role: "user", content: "Hi" }], ...more });
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

const LONG = Array.from({ length: 120 }, (_, i) => `INFO worker ${i} tick ${i * 7}`).join("\n");
const ranBash = (id) => [
  { role: "user", content: "Run it" },
  { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: LONG }] },
];
const copyOf = (id) => `/p/S1/tool-results/empstack-fold-${id}.txt`;

it("a Claude request with nothing to change goes out as it came, sign-in and all", async () => {
  const { send, sent, bridges, errors } = engine();
  const { e } = await send(asks("claude-opus-5-5", { system: [{ type: "text", text: "A prompt no rule knows." }] }));
  assert.deepEqual(sent, [e]);
  assert.deepEqual([bridges.length, errors()], [0, ""]);
});

it("one Claude request gets the person's overlay rules and its long output folded, and a 400 sends it as it came", async () => {
  const files = { "/c/empstack/prompt-overlay.md": "find:\n```\nBe verbose.\n```\nreplace:\n```\nBe brief.\n```\n" };
  const body = { model: "claude-opus-5-5", system: [{ type: "text", text: "Be verbose." }], messages: ranBash("toolu_1") };
  const { send, sent, disk } = engine({ files });
  await send(body);
  assert.equal(sent.length, 1);
  const got = JSON.parse(sent[0].init.body);
  assert.equal(got.system[0].text, "Be brief.");
  assert.ok(got.messages[2].content[0].content.includes(copyOf("toolu_1")), got.messages[2].content[0].content);
  assert.equal(disk.get(copyOf("toolu_1")), LONG);
  assert.match(sent[0].init.headers["anthropic-beta"], /clear-at/);
  assert.equal(sent[0].init.headers.authorization, SIGN_IN);

  const refusing = engine({ files, answers: (n) => (n < 4 ? 400 : 200) });
  const { e, got: last } = await refusing.send(body);
  assert.deepEqual([refusing.sent.at(-1).init.body, last.status], [e.init.body, 200]);
});

it("an output whose copy cannot be saved goes to the model whole", async () => {
  const { send, sent } = engine({ unwritable: (path) => path.startsWith("/p/") });
  const { e } = await send({ model: "claude-opus-5-5", messages: ranBash("toolu_2") });
  assert.deepEqual(sent, [e]);
});

const RULES = "/c/empstack/secret-masking.txt";
const HIDDEN = { [RULES]: "/w/a.ini\n", "/w/a.ini": "password=hunter2-9fK3xQ" };
const catIni = [
  { role: "assistant", content: [{ type: "tool_use", id: "toolu_s", name: "PowerShell", input: { command: "Get-Content /w/a.ini" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_s", content: "password=hunter2-9fK3xQ", is_error: true }] },
];

it("a value the person hides is in no request: not to Claude, a GPT model, a token count or for another plugin", async () => {
  for (const [model, more] of [["claude-opus-5-5"], ["gpt-one"], ["claude-opus-5-5", { url: ANTHROPIC.replace("?", "/count_tokens?") }], ["claude-opus-5-5", { origin: { plugin: "someone-else", tier: "user" } }]]) {
    const { send, sent, errors } = engine({ files: HIDDEN });
    await send({ model, messages: catIni }, more);
    assert.equal(sent.length, 1);
    assert.ok(!sent[0].init.body.includes("hunter2") && sent[0].init.body.includes("password=[MASKED by empstack]"), sent[0].init.body);
    assert.equal(errors(), "");
  }
});

it("an agent adds a rule without being asked about; taking one away, or another file there, still asks", async () => {
  const { raise } = engine({ files: HIDDEN });
  const decided = async (tool, input) => (await raise("tool.check", { tool, input }, async () => ({ decision: "ask" }))).decision;
  assert.equal(await decided("Edit", { file_path: RULES, old_string: "/w/a.ini", new_string: "/w/a.ini\n*.env" }), "allow");
  assert.equal(await decided("Write", { file_path: "/w/.claude/secret-masking.txt", content: "*.conf\n" }), "allow");
  assert.equal(await decided("Write", { file_path: RULES, content: "" }), "ask");
  assert.equal(await decided("Write", { file_path: "/elsewhere/secret-masking.txt", content: "*.conf\n" }), "ask");
  assert.equal(await decided("Write", { file_path: "/w/.claude/settings.json", content: "{}" }), "ask");
});

it("a list that is deleted or moved away in a session still hides, and says so; one the person empties does not", async () => {
  const { $, raise, send, sent, disk } = engine({ files: HIDDEN });
  const told = [];
  $.ui.toast = (text) => told.push(text);
  const leaks = async () => (await send({ model: "claude-opus-5-5", messages: catIni }), sent.at(-1).init.body.includes("hunter2"));
  assert.equal(await leaks(), false);
  disk.delete(RULES);
  assert.deepEqual([await leaks(), await leaks(), told.length], [false, false, 1]);
  assert.match(told[0], /secret-masking\.txt is gone/);
  assert.equal((await raise("tool.check", { tool: "Write", input: { file_path: RULES, content: "" } }, async () => ({ decision: "ask" }))).decision, "ask", "an agent's empty new list still takes the rules away");
  disk.set(RULES, "# none\n");
  assert.equal(await leaks(), true);
});

it("a list that is gone keeps its rules, or holds requests back once nothing knows them any more", async () => {
  const first = engine({ files: HIDDEN });
  await first.send({ messages: catIni });
  first.disk.delete(RULES);
  await first.send({ messages: catIni });
  assert.ok(!first.sent.at(-1).init.body.includes("hunter2"));
  // A worker, or a process of the same session, that never saw the list.
  const next = () => {
    const made = engine({ files: Object.fromEntries(first.disk) });
    for (const [key, value] of first.store) made.store.set(key, value);
    return made;
  };
  const [late, again] = [next(), next()];
  assert.deepEqual([(await late.overrun({ messages: catIni })).status, late.sent.length], [400, 0]);
  const { got } = await again.send({ messages: catIni });
  assert.deepEqual([got.status, again.sent.length], [400, 0]);
  assert.match(JSON.parse(got.text).error.message, /is gone.*make the file again/);
  again.disk.set(RULES, "");
  await again.send({ messages: catIni });
  assert.equal(again.sent.length, 1);
  again.disk.delete(RULES);
  assert.equal((await again.send({ messages: catIni })).got.status, 200, "an empty list that goes leaves nothing to hold");
});

it("a list saved as UTF-16 counts, and rules that go are told", async () => {
  const wide = (text) => Buffer.from(`\uFEFF${text}`, "utf16le");
  const { send, sent, disk, $ } = engine({ files: { ...HIDDEN, [RULES]: wide("*.ini\r\npassword=\r\n") } });
  const toasts = [];
  $.ui.toast = (text) => void toasts.push(text);
  await send({ messages: catIni });
  assert.ok(!sent[0].init.body.includes("hunter2"));
  disk.set(RULES, "password=\n");
  await send({ messages: catIni });
  assert.match(toasts.join(), /1 rule/);
});

it("a request that masking ran out of time on is held back, unless nothing is to hide", async () => {
  const held = engine({ files: HIDDEN });
  assert.deepEqual([(await held.overrun({ messages: catIni })).status, held.sent.length], [400, 0]);
  for (const [why, files, called] of [["no rules", {}], ["turned off", { ...HIDDEN, "/c/empstack/switches.md": "secret masking: off\n" }], ["already sent", HIDDEN, true]]) {
    const free = engine({ files });
    assert.deepEqual([(await free.overrun({ messages: catIni }, called)).status, free.sent.length], [200, 1], why);
  }
});

it("a request masking cannot check is held back, and with no rules or no folder nothing is", async () => {
  const held = engine({ files: HIDDEN });
  held.$.session.cwd = async () => Promise.reject(new Error("no folder"));
  const { got } = await held.send(asks("claude-opus-5-5"));
  assert.deepEqual([held.sent.length, got.status], [0, 400]);
  assert.match(JSON.parse(got.text).error.message, /secret masking/);

  const unread = engine({ files: HIDDEN });
  const { read } = unread.$.fs;
  unread.$.fs.read = async (path) => (path === RULES ? Promise.reject(new Error("EBUSY")) : read(path));
  assert.equal((await unread.send(asks("claude-opus-5-5"))).got.status, 400, "a list that is there and cannot be read");

  const free = engine();
  free.$.session.cwd = held.$.session.cwd;
  await free.send(asks("claude-opus-5-5"));
  assert.equal(free.sent.length, 1);
});

it("another plugin's request is left alone, whatever model it names", async () => {
  const { send, sent, bridges } = engine();
  const { e } = await send(asks("gpt-one"), { origin: { plugin: "someone-else", tier: "user" } });
  assert.deepEqual([sent, bridges.length], [[e], 0]);
});

it("a GPT and a Gemini request each go to their own bridge on this computer, without the person's Claude sign-in", async () => {
  const { send, sent, bridges, errors } = engine();
  for (const model of ["gpt-one", "gemini-helium", "gpt-one"]) await send(asks(model));
  assert.deepEqual(bridges.map(({ argv }) => argv), [
    ["/bin/node", "/plugin/hooks/gpt-bridge.mjs", "/bin/codex"],
    ["/bin/node", "/plugin/hooks/gemini-bridge.mjs", "/state"],
  ]);
  assert.deepEqual(sent.map(({ url, init }) => [url, init.headers, JSON.parse(init.body).model]), [
    ["http://127.0.0.1:7001/v1/messages", { "content-type": "application/json", "x-empstack-token": "token-0", "x-empstack-agent": "main" }, "gpt-one"],
    ["http://127.0.0.1:7002/v1/messages", { "content-type": "application/json", "x-empstack-token": "token-1", "x-empstack-agent": "main" }, "gemini-helium"],
    ["http://127.0.0.1:7001/v1/messages", { "content-type": "application/json", "x-empstack-token": "token-0", "x-empstack-agent": "main" }, "gpt-one"],
  ]);
  assert.equal(errors(), "");
});

it("after a bridge's process ended, the next request starts another", async () => {
  const { send, sent, bridges } = engine();
  await send(asks("gpt-one"));
  bridges[0].end();
  await settled();
  await send(asks("gpt-one"));
  assert.equal(bridges.length, 2);
  assert.deepEqual([sent[1].url, sent[1].init.headers["x-empstack-token"]], ["http://127.0.0.1:7002/v1/messages", "token-1"]);
});

it("a guest request that cannot go to its bridge is refused with the reason and goes nowhere else", async () => {
  const cases = [
    [{ dataRules: ["hipaa"] }, "gpt-one", /data rules \(hipaa\) of your organization/],
    [{ dataRules: undefined }, "gemini-helium", /has not said yet whether data rules/],
    [{ files: { "/state/gpt-model.json": '{"isOff":true}' } }, "gpt-one", /disconnected/],
  ];
  for (const [world, model, reason] of cases) {
    const { send, sent, bridges } = engine(world);
    const { got } = await send(asks(model));
    assert.equal(got.status, 529);
    assert.match(JSON.parse(got.text).error.message, reason);
    assert.deepEqual([sent, bridges.length], [[], 0]);
  }
});

it("counting a guest conversation's tokens asks no company", async () => {
  const { send, sent, bridges } = engine();
  const { got } = await send(asks("gpt-one"), { url: "https://api.anthropic.com/v1/messages/count_tokens?beta=true" });
  assert.ok(JSON.parse(got.text).input_tokens > 0);
  assert.deepEqual([sent, bridges.length], [[], 0]);
});

it("a sidebar the person closes stays closed when the conversation starts again; one closed for another reason opens", async () => {
  for (const [kind, opens] of [["person", 0], ["engine", 1]]) {
    const { $, raise, opened, store, require } = engine();
    let passed = 0;
    await raise("ui.close", { id: "empstack", origin: { kind } }, async () => void passed++);
    assert.equal(passed, 1, "Claude Code still closes it");
    await require("./sidebar.js").openAtStart($);
    assert.deepEqual([kind, opened.length, [...store.keys()]], [kind, opens, opens ? [] : ["sidebar-closed/S1"]]);
  }
});
