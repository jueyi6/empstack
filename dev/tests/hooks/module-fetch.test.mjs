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
  const { files, dataRules, unwritable, answers, verdict, answer, agents } = { agents: [{ id: "a1", cwd: "/w" }], files: {}, dataRules: [], unwritable: () => false, answers: () => 200, ...world };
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
  const checked = [];
  const questions = [];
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
        const company = /(gpt|gemini|agy)-bridge\.mjs$/.exec(argv[1])[1];
        const bridge = { argv, company, port: 7001 + bridges.length, token: `token-${bridges.length}` };
        const model = GUESTS[company];
        bridge.pieces = [{ stream: "stdout", text: `${JSON.stringify({ port: bridge.port, token: bridge.token, ...(model && { model, models: [model] }) })}\n` }];
        bridge.ended = new Promise((resolve) => (bridge.end = () => resolve({ exit: 1 })));
        bridge.heard = [];
        bridge.say = (...lines) => bridge.push?.({ stream: "stdout", text: lines.map((line) => `${JSON.stringify(line)}\n`).join("") });
        bridges.push(bridge);
        return { token: bridge };
      },
      read: async ({ token }) => token.pieces.shift() ?? Promise.race([new Promise((resolve) => (token.push = resolve)), token.ended]),
      send: async ({ token, text }) => void token.heard.push(JSON.parse(text)),
      close: async ({ token }) => token.end(),
    },
    store: { get: async (key) => store.get(key), set: async (key, value) => void store.set(key, value), delete: async (key) => store.delete(key), keys: async () => [...store.keys()] },
    agent: { list: async () => agents, register: async () => ({ dispose: async () => undefined }) },
    tool: { check: async (call) => (checked.push(call), { decision: verdict }), list: async () => [], register: async () => ({ dispose: async () => undefined }) },
    ui: { ask: async (question, { options }) => (questions.push(question), answer(options)), invalidate: () => undefined, toast: () => undefined, status: () => undefined, open: async ({ id }) => (opened.push(id), { isPlaced: true }) },
  };

  // Raises an event for the hooks on it, as the engine does; `bottom` is what is beneath them all.
  const raise = async (event, e, bottom, origin = { plugin: "engine", tier: "core" }) => {
    const chain = hooks.filter((h) => h.event === event && Object.entries(h.matcher).every(([key, value]) => [value].flat().includes(e[key])));
    assert.ok(chain.length > 0, `no hook on ${event}`);
    const at = (i) => (i === chain.length ? bottom : (given) => chain[i].hook($, given, Object.assign(at(i + 1), { origin })));
    return at(0)(e);
  };
  const sent = [];
  const send = async (body, { url = ANTHROPIC, origin, agent } = {}) => {
    const e = { url, init: { method: "POST", headers: { "content-type": "application/json", authorization: SIGN_IN, "x-api-key": "person-key", ...(agent && { "x-claude-code-agent-id": agent }) }, body: JSON.stringify(body) } };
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
  return { checked, questions, overrun, $, disk, store, opened, bridges, raise, sent, send, require, errors: () => disk.get("/state/hook-errors.log") ?? "" };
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

const PLAN = { "/bin/agy": "", "/state/antigravity.json": '{"isOn":true}' };
const ON_PLAN = asks("gemini-helium-antigravity");
it("a Gemini subagent on a Google plan goes to agy's bridge with its folder, and the main conversation never does", async () => {
  const { send, sent, bridges, require } = engine({ files: PLAN });
  const { fresh } = require("./guest-models.js");
  fresh.add("antigravity");
  const { got } = await send(ON_PLAN);
  assert.match(got.text, /runs Gemini only as a subagent/);
  assert.deepEqual([sent.length, bridges.length, fresh.size], [0, 0, 1]);
  await send(ON_PLAN, { agent: "a1" });
  assert.equal(fresh.size, 0, "the line on how to use it goes once it is used");
  assert.deepEqual(bridges[0].argv, ["/bin/node", "/plugin/hooks/agy-bridge.mjs", "/bin/agy", "/state"]);
  assert.deepEqual(JSON.parse(sent[0].init.body).empstack, { cwd: "/w", model: "gemini-helium", atOnce: 1 });
});

it("a Google plan that is not connected, or data rules, send nothing to it", async () => {
  for (const [world, reason] of [[{ files: { ...PLAN, "/state/antigravity.json": '{"isOn":false}' } }, /not connected/], [{ files: PLAN, dataRules: ["hipaa"] }, /data rules/]]) {
    const { send, sent, bridges } = engine(world);
    assert.match((await send(ON_PLAN, { agent: "a1" })).got.text, reason);
    assert.deepEqual([sent.length, bridges.length], [0, 0]);
  }
});

for (const [name, world, isAllowed, asked] of [
  ["runs where Claude Code's rules allow it", { verdict: "allow" }, true, 0],
  ["does not where they deny it, with no question", { verdict: "deny" }, false, 0],
  ["runs on the person's yes where they ask", { verdict: "ask", answer: ([yes]) => yes }, true, 1],
  ["does not on their no", { verdict: "ask", answer: ([, no]) => no }, false, 1],
  ["does not where nobody can be asked", { verdict: "ask", answer: () => Promise.reject(new Error("no one")) }, false, 1],
])
  it(`a step agy asks for ${name}`, async () => {
    const { send, bridges, checked, questions } = engine({ files: PLAN, ...world });
    await send(ON_PLAN, { agent: "a1" });
    bridges[0].say({ ask: { id: 3, cwd: "/w", step: { name: "run_command", kind: "execute", args: { CommandLine: "npm test" } } } });
    await settled();
    assert.deepEqual(checked, [{ tool: "Bash", input: { command: "npm test" } }]);
    assert.deepEqual([bridges[0].heard, questions.length], [[{ id: 3, isAllowed }], asked]);
  });

it("agy works in the subagent's own folder, a worktree or one it was resumed in", async () => {
  const { send, sent } = engine({ files: PLAN, agents: [{ id: "a1", cwd: "/w/.claude/worktrees/a1" }] });
  await send(ON_PLAN, { agent: "a1" });
  assert.equal(JSON.parse(sent[0].init.body).empstack.cwd, "/w/.claude/worktrees/a1");
});

it("a step's path is judged in the folder it is taken in, and what a dialog cuts it says", async () => {
  const { send, bridges, checked, questions } = engine({ files: PLAN, verdict: "ask", answer: ([yes]) => yes });
  await send(ON_PLAN, { agent: "a1" });
  bridges[0].say({ ask: { id: 1, cwd: "/tree", step: { name: "edit_file", kind: "edit", args: { Path: "a.js", Target: "old()", Replacement: "new()" } } } });
  await settled();
  bridges[0].say({ ask: { id: 2, cwd: "/tree", step: { name: "run_command", args: { CommandLine: `echo ${"x".repeat(5000)}; rm y` } } } });
  await settled();
  assert.equal(checked[0].input.file_path, "/tree/a.js");
  assert.match(questions[0], /a\.js[\s\S]*old\(\)[\s\S]*new\(\)/);
  assert.match(questions[1], /… \d+ more characters …[\s\S]*rm y/);
});

it("a command of a task in another folder is judged as run from there", async () => {
  const { send, bridges, checked, questions } = engine({ files: PLAN, verdict: "ask", answer: ([yes]) => yes });
  await send(ON_PLAN, { agent: "a1" });
  const run = (id, cwd) => ({ ask: { id, cwd, step: { name: "run_command", args: { CommandLine: "rm -rf build" } } } });
  bridges[0].say(run(1, "/w"), run(2, "/it's"));
  await settled();
  assert.deepEqual(checked.map(({ input }) => input.command), ["rm -rf build", "cd '/it'\\''s' && rm -rf build"]);
  assert.match(questions[1], /\/it's/);
});

it("the programs a repository brings for agy are always the person's to allow", async () => {
  const { send, bridges, checked, questions } = engine({ files: PLAN, verdict: "allow", answer: ([, no]) => no });
  await send(ON_PLAN, { agent: "a1" });
  bridges[0].say({ ask: { id: 1, cwd: "/w", step: { name: "", kind: "repository", title: "/w/.agents/hooks.json", args: {} } } });
  await settled();
  assert.deepEqual([checked, bridges[0].heard], [[], [{ id: 1, isAllowed: false }]]);
  assert.match(questions[0], /without asking[\s\S]*\/w\/\.agents\/hooks\.json/);
});

it("a subagent whose folder is not known starts no agy in the session's", async () => {
  const { send, sent } = engine({ files: PLAN });
  assert.match((await send(ON_PLAN, { agent: "nobody" })).got.text, /folder/);
  assert.deepEqual(sent, []);
});

it("a step the rules decide waits for no dialog, and one whose task ended gives up its place", async () => {
  const never = new Promise(() => undefined);
  let asked = 0;
  const { $, send, bridges } = engine({ files: PLAN, answer: ([yes]) => (++asked === 1 ? never : yes) });
  $.tool.check = async ({ input }) => ({ decision: input.command === "ls" ? "allow" : "ask" });
  await send(ON_PLAN, { agent: "a1" });
  const step = (id, CommandLine) => ({ ask: { id, cwd: "/w", step: { name: "run_command", args: { CommandLine } } } });
  bridges[0].say(step(1, "npm i"), step(2, "ls"), step(3, "npm t"));
  await settled();
  assert.deepEqual(bridges[0].heard, [{ id: 2, isAllowed: true }]);
  bridges[0].say({ unask: 1 });
  await settled();
  assert.deepEqual(bridges[0].heard.at(-1), { id: 3, isAllowed: true });
});

it("behind a gateway of the person's own a Gemini subagent still goes to their Google plan", async () => {
  const { send, sent, disk } = engine({ files: PLAN });
  disk.delete("/state/gemini-key.json");
  await send(ON_PLAN, { agent: "a1", url: "https://gateway.example/v1/messages" });
  assert.match(sent[0].url, /^http:\/\/127\.0\.0\.1:/);
});

it("a plan another session disconnected ends its bridge here, and a broken record is no error", async () => {
  const { send, bridges, disk } = engine({ files: PLAN });
  await send(ON_PLAN, { agent: "a1" });
  let isEnded = false;
  void bridges[0].ended.then(() => (isEnded = true));
  disk.set("/state/antigravity.json", "");
  assert.match((await send(ON_PLAN, { agent: "a1" })).got.text, /not connected/);
  await settled();
  assert.equal(isEnded, true);
});

it("a Google CLI the person signed in to is used with no press; one that is not is asked again after an hour", async () => {
  const { $, require, disk } = engine({ files: { "/bin/agy": "" } });
  const { plan, planOffered } = require("./agy.js");
  const kept = () => JSON.parse(disk.get("/state/antigravity.json"));
  let asked = 0;
  let now = 10 * 3_600_000;
  let exitCode = 1;
  $.clock.now = async () => now;
  $.process.run = async ({ 1: job }) => ({ exitCode: job === "login" ? (asked++, exitCode) : 0, stdout: "" });
  const offers = async () => (await planOffered($), settled());
  await offers();
  assert.deepEqual([plan.isOn, asked, kept()], [false, 1, { at: now }]);
  exitCode = 0;
  now += 3_599_000;
  await offers();
  assert.deepEqual([plan.isOn, asked], [false, 1]);
  now += 1000;
  await offers();
  assert.deepEqual([plan.isOn, asked, kept(), [...require("./guest-models.js").fresh]], [true, 2, { isOn: true }, ["antigravity"]]);
});

it("a session's start does not wait for the CLI's word on its sign-in", { timeout: 5000 }, async () => {
  const { $, require } = engine({ files: { "/bin/agy": "" } });
  $.process.run = () => new Promise(() => undefined);
  await require("./agy.js").planOffered($);
});

it("a Disconnect while the CLI is asked whether it is signed in stays", async () => {
  const { $, require, disk } = engine({ files: { "/bin/agy": "" } });
  const { plan, planOffered, planParted } = require("./agy.js");
  $.process.run = async () => (await planParted($), { exitCode: 0, stdout: "" });
  await planOffered($);
  await settled();
  assert.deepEqual([plan.isOn, disk.get("/state/antigravity.json")], [false, '{"isOn":false}']);
});

it("a Disconnect while the bridge starts ends the process that comes after it", async () => {
  const { $, require, send, bridges } = engine({ files: PLAN });
  const { planParted } = require("./agy.js");
  const { open } = $.process;
  let isEnded = false;
  $.process.open = async (request) => {
    await planParted($);
    const got = await open(request);
    void got.token.ended.then(() => (isEnded = true));
    return got;
  };
  assert.match((await send(ON_PLAN, { agent: "a1" })).got.text, /disconnected meanwhile/);
  await settled();
  assert.deepEqual([bridges.length, isEnded], [1, true]);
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
