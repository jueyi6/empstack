import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { agyBridge, modelFor } from "../../../plugin/hooks/lib/agy-bridge.mjs";
import { SETTINGS, findAgy, limitsOf, stepCalls } from "../../../plugin/hooks/lib/agy.mjs";
import { programFiles } from "../../../plugin/hooks/lib/agy-programs.mjs";
import { collector } from "../../../plugin/hooks/lib/guest-answer.mjs";

const MODELS = ["gemini-helium-high", "gemini-helium-low", "gemini-4-hydrogen-low"].map((modelId) => ({ modelId }));
const says = (text) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const step = (title) => ({ sessionUpdate: "tool_call", name: "read_file", title });
const OPTIONS = [{ kind: "allow_once", optionId: "yes" }, { kind: "reject_once", optionId: "no" }];

// agy, which plays one of `turns` at each prompt: updates, { ask: title } for a step it asks for, whose refusal ends the turn, or an error it answers with.
function world(turns, { appends = true, resumes = true, mayDo = async () => true, models = { availableModels: MODELS, currentModelId: "gemini-helium-high" }, ...more } = {}) {
  const calls = [];
  const killed = [];
  let ids = 0;
  let sessions = 0;
  const bridge = agyBridge({
    newId: () => `msg_${++ids}`,
    mayDo,
    ...more,
    open({ cwd, heard }) {
      const replies = new Map();
      return {
        kill: () => killed.push(cwd),
        refuse: () => undefined,
        reply: (id, result) => replies.get(id)(result.outcome.optionId),
        async call(method, params) {
          calls.push([method, params]);
          if (method === "initialize") return { agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: appends } } } } };
          if (method === "session/new") return { sessionId: `s${++sessions}`, models };
          if (method === "session/resume" && !resumes) throw new Error("no such session");
          if (method === "session/resume") return { models: { availableModels: MODELS, currentModelId: "gemini-helium-high" } };
          if (method !== "session/prompt") return {};
          for (const one of turns.shift()) {
            if (one === "never") await new Promise(() => undefined);
            if (one instanceof Error) throw one;
            if (one.wait) await one.wait;
            else if (one.ask) {
              const answer = await new Promise((resolve) => {
                replies.set(one.ask, resolve);
                heard({ id: one.ask, method: "session/request_permission", params: { toolCall: { name: one.name ?? "run_command", kind: one.kind, title: one.ask }, options: OPTIONS } });
              });
              if (answer === "no") break;
            } else heard({ method: "session/update", params: { update: one } });
          }
          return { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2, cachedReadTokens: 1 } };
        },
      };
    },
  });
  const ask = async (body, signal) => {
    const whole = collector();
    await bridge.ask(body, whole.emit, signal);
    return whole.message();
  };
  const prompts = () => calls.filter(([method]) => method === "session/prompt").map(([, { prompt }]) => prompt[0].text);
  return { bridge, ask, calls, killed, prompts };
}
const request = (more) => ({ model: "gemini-helium-antigravity", stream: true, system: "Claude Code's prompt", tools: [{ name: "Read" }, { name: "Bash" }], thread: { type: "create" }, messages: [{ role: "user", content: "Fix it." }], empstack: { cwd: "/w", model: "gemini-helium" }, ...more });
const goesOn = (id, content) => request({ thread: { type: "continue", previous_message_id: id }, messages: [{ role: "user", content }] });

test("agy gets the task alone and the answer is its last words, with no tool call for Claude Code", async () => {
  const { ask, calls, killed, prompts } = world([[says("I'll look."), step("Read a.js"), says("Fixed "), says("a.js.")]]);
  const message = await ask(request());
  assert.deepEqual(prompts(), ["Fix it."]);
  assert.doesNotMatch(JSON.stringify(calls), /Claude Code's prompt|"tools"/);
  assert.deepEqual(message.content.map(({ type, text, thinking }) => [type, text ?? thinking]), [["thinking", "I'll look.\n• Read a.js\n"], ["text", "Fixed a.js.\n\n[empstack] Steps the Antigravity CLI took with its own tools, which tool_uses leaves out: 1."]]);
  assert.deepEqual([message.stop_reason, message.usage.input_tokens, message.usage.output_tokens], ["end_turn", 10, 2]);
  assert.deepEqual(killed, ["/w"], "agy ends with the task");
});

test("the rules go into agy's prompt where it takes them, else before the task", async () => {
  const taken = world([[says("ok")]]);
  await taken.ask(request());
  assert.match(taken.calls[1][1]._meta.antigravity.systemPrompt.append, /reads only your last message/);
  const before = world([[says("ok")]], { appends: false });
  await before.ask(request());
  assert.equal(before.calls[1][1]._meta, undefined);
  assert.match(before.prompts()[0], /reads only your last message[\s\S]*Fix it\.$/);
});

test("a refused step does not run, and agy is told to finish without it", async () => {
  const { ask, prompts } = world([[{ ask: "rm -rf x" }, says("never")], [says("Done but for rm.")]], { mayDo: async () => false });
  assert.equal((await ask(request())).content.at(-1).text, "Done but for rm.");
  assert.match(prompts()[1], /refused and did not run: rm -rf x\. Do not try them again/);
});

test("a subagent whose type may not edit or run commands may not here either, with nobody asked", async () => {
  const asked = [];
  const mayDo = async ({ title }) => (asked.push(title), true);
  const edit = { ask: "Edit a.js", name: "edit_file", kind: "edit" };
  const run = { ask: "npm test", name: "run_command", kind: "execute" };
  const page = { ask: "a page", name: "read_url", kind: "fetch" };
  const turns = () => [[edit, says("no")], [run, says("no")], [page, says("no")], [says("Done.")], [edit, says("no")], [says("Still not.")]];
  const reader = world(turns(), { mayDo });
  const { id } = await reader.ask(request({ tools: [{ name: "Read" }] }));
  await reader.ask(goesOn(id, "Edit it now."));
  assert.deepEqual(asked, []);
  assert.match(reader.prompts()[1], /did not run: Edit a\.js/);
  const free = world([[edit, run, page, says("Done.")]], { mayDo });
  await free.ask(request({ tools: [{ name: "Write" }, { name: "Bash" }, { name: "ToolSearch" }] }));
  assert.deepEqual(asked, ["Edit a.js", "npm test", "a page"]);
});

test("the answer names the model that ran where the plan has not the one asked for", async () => {
  const { ask } = world([[says("ok")], [says("ok")]]);
  const on = async (model) => (await ask(request({ empstack: { cwd: "/w", model } }))).content.at(-1).text;
  assert.match(await on("gemini-9-argon"), /plan has no gemini-9-argon.*gemini-helium-/);
  assert.equal(await on("gemini-4-hydrogen"), "ok");
});

test("a model named in full runs as named, and a plan with no Helium says what ran instead", async () => {
  const has = (...ids) => ids.map((modelId) => ({ modelId }));
  assert.equal(modelFor(has("gemini-4-argon", "gemini-helium-low"), "gemini-4-argon", "high"), "gemini-4-argon");
  assert.equal(modelFor(MODELS, "gemini-helium-low", "high"), "gemini-helium-low");
  const { ask } = world([[says("ok")]], { models: { availableModels: has("gemini-5-xenon"), currentModelId: "gemini-5-xenon" } });
  assert.match((await ask(request())).content.at(-1).text, /plan has no gemini-helium, so gemini-5-xenon did this/);
});

test("words before a refused step are not the answer", async () => {
  const { ask } = world([[says("I will delete it."), { ask: "rm x" }], [says("Could not delete it.")]], { mayDo: async () => false });
  assert.equal((await ask(request())).content.at(-1).text, "Could not delete it.");
});

test("agy that keeps asking for refused steps is stopped with the last one named", async () => {
  const { ask, prompts } = world(Array.from({ length: 20 }, () => [{ ask: "rm x" }]), { mayDo: async () => false });
  await assert.rejects(ask(request()), /refused too many steps, the last one rm x/);
  assert.equal(prompts().length, 9);
});

test("a task that works or waits in silence keeps sending something", async () => {
  const gate = Promise.withResolvers();
  const { bridge } = world([[step("Read a.js"), { wait: gate.promise }, says("a")], [says("b")]], { stillMs: 10 });
  const sent = [[], []];
  const both = sent.map((events) => bridge.ask(request(), (type, data) => type === "content_block_delta" && events.push(data.delta)));
  await new Promise((resolve) => setTimeout(resolve, 80));
  const counts = sent.map((events) => events.length);
  gate.resolve();
  await Promise.all(both);
  assert.ok(counts.every((count) => count >= 4), String(counts));
});

test("agy is sent no system message of Claude Code's, and is told of a picture it does not get", async () => {
  const { ask, prompts } = world([[says("ok")]]);
  await ask(request({ messages: [{ role: "user", content: "Fix it." }, { role: "system", content: "SECRET RULES" }, { role: "assistant", content: "One." }, { role: "user", content: [{ type: "image", source: {} }, { type: "text", text: "Like this." }] }] }));
  assert.doesNotMatch(prompts()[0], /SECRET RULES/);
  assert.match(prompts()[0], /\[an image that cannot be shown here\]\n\nLike this\.$/);
});

test("a conversation agy itself has lost is asked for whole", async () => {
  const { ask } = world([[says("One.")]], { resumes: false });
  const { id } = await ask(request());
  await assert.rejects(ask(goesOn(id, "More?")), { status: 404 });
});

test("a later message goes on in agy's own conversation, and one it does not hold is sent whole", async () => {
  const { ask, calls, prompts } = world([[says("One.")], [says("Two.")], [says("Three.")]]);
  const first = await ask(request());
  await ask(goesOn(first.id, "And b.js?"));
  assert.deepEqual([calls.find(([method]) => method === "session/resume")[1].sessionId, prompts()[1]], ["s1", "And b.js?"]);
  await assert.rejects(ask(goesOn("msg_gone", "More?")), { status: 404, details: { error_code: "thread_not_found" } });
  await ask(request({ messages: [{ role: "user", content: "Fix it." }, { role: "assistant", content: "One." }, { role: "user", content: "More?" }] }));
  assert.match(prompts()[2], /Asked:\nFix it\.\n\nYou answered:\nOne\.\n\nNow:\n\nMore\?$/);
});

test("one task runs at a time unless the switch says more", async () => {
  for (const [atOnce, started] of [[1, 1], [2, 2]]) {
    const gate = Promise.withResolvers();
    const { ask, prompts } = world([[{ wait: gate.promise }, says("a")], [says("b")]]);
    const body = request({ empstack: { cwd: "/w", model: "gemini-helium", atOnce } });
    const both = [ask(body), ask(body)];
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(prompts().length, started, `${atOnce} at once`);
    gate.resolve();
    assert.deepEqual((await Promise.all(both)).map(({ content }) => content.at(-1).text), ["a", "b"]);
  }
});

test("a task the person stops ends agy and gives its place to the next", async () => {
  const { ask, killed } = world([["never"], [says("b")]]);
  const stop = new AbortController();
  const first = ask(request(), stop.signal);
  const second = ask(request());
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(first);
  assert.equal((await second).content.at(-1).text, "b");
  assert.equal(killed.length, 2);
});

test("a sign-in that is gone, a limit and silence are refusals that Claude can take over from", async () => {
  const { ask } = world([[new Error("authentication required")], [new Error("weekly limit reached")], ["never"]], { silentMs: 30 });
  await assert.rejects(ask(request()), { status: 529, isFinal: true, isSignIn: true });
  await assert.rejects(ask(request()), (error) => error.isSignIn === undefined && /weekly limit/.test(error.message));
  await assert.rejects(ask(request()), /agy said nothing/);
});

test("time a person takes over a question is not agy's silence", async () => {
  const { ask } = world([[{ ask: "npm test" }, says("ok")]], { silentMs: 20, mayDo: () => new Promise((resolve) => setTimeout(resolve, 60, true)) });
  assert.equal((await ask(request())).content.at(-1).text, "ok");
});

test("the model and effort asked for become agy's name for them", () => {
  assert.equal(modelFor(MODELS, "gemini-helium", "low"), "gemini-helium-low");
  assert.equal(modelFor(MODELS, "gemini-4-hydrogen", "max"), "gemini-4-hydrogen-low");
  const listed = ["low", "medium", "high"].map((level) => ({ modelId: `gemini-helium-${level}` }));
  assert.equal(modelFor(listed, "gemini-helium", "max"), "gemini-helium-high", "the nearest lower effort");
  assert.equal(modelFor(MODELS, "gemini-4-carbon", "low"), "gemini-helium-low", "a model the plan lacks");
  assert.equal(modelFor(undefined, "gemini-helium", "low"), undefined);
});

test("without an effort the model asked for still runs, at agy's own level where that is this model's", () => {
  assert.equal(modelFor(MODELS, "gemini-4-hydrogen", undefined, "gemini-helium-high"), "gemini-4-hydrogen-low");
  assert.equal(modelFor(MODELS, "gemini-helium", undefined, "gemini-helium-high"), "gemini-helium-high");
});

test("what agy sends after its task was stopped is neither asked nor counted", async () => {
  const asked = [];
  let late;
  const { ask } = world([[{ wait: new Promise((resolve) => (late = resolve)) }, { ask: "rm x" }]], { mayDo: async (step) => (asked.push(step), true) });
  const stops = new AbortController();
  const answer = ask(request(), stops.signal);
  await new Promise((resolve) => setTimeout(resolve, 20));
  stops.abort();
  await assert.rejects(answer);
  late();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(asked, []);
});

test("raising how many run together lets in the tasks that wait, and lowering it holds the next ones back", async () => {
  const ends = [];
  const turns = Array.from({ length: 5 }, () => [{ wait: new Promise((resolve) => ends.push(resolve)) }, says("ok")]);
  const { ask, calls } = world(turns);
  const running = () => calls.filter(([method]) => method === "session/prompt").length;
  const at = (atOnce) => ask(request({ empstack: { cwd: "/w", model: "gemini-helium", atOnce } }));
  const settles = () => new Promise((resolve) => setTimeout(resolve, 20));
  const all = [at(1), at(1)];
  await settles();
  assert.equal(running(), 1);
  all.push(at(4));
  await settles();
  assert.equal(running(), 3);
  all.push(at(1), at(1));
  ends[0]();
  ends[1]();
  await settles();
  assert.equal(running(), 3);
  ends[2]();
  await settles();
  assert.equal(running(), 4);
  ends[3]();
  await settles();
  ends[4]();
  await Promise.all(all);
});

test("a task starts only once the person allows the programs its repository would have agy run", async () => {
  const { ask, calls } = world([[says("ok")]], { mayStart: async (cwd) => cwd !== "/w" && undefined || "the programs of .agents/hooks.json were not allowed" });
  await assert.rejects(ask(request()), /\.agents\/hooks\.json/);
  assert.deepEqual(calls, []);
});

test("a task stopped while its repository is looked through starts no agy", async () => {
  const stops = new AbortController();
  const { ask, calls } = world([[says("ok")]], { mayStart: async () => void stops.abort() });
  await assert.rejects(ask(request(), stops.signal));
  assert.deepEqual(calls, []);
});

test("a refused repository does not read as a lost sign-in", async () => {
  const { ask } = world([], { mayStart: async () => "/src/authentication/.agents/hooks.json was not allowed" });
  await assert.rejects(ask(request()), (error) => error.isSignIn === undefined && error.isFinal);
});

test("links among the program files are followed once, a folder reached by a link is seen as its repository's, and many files count as their folder", { timeout: 10_000 }, async (t) => {
  const top = await mkdtemp(join(await realpath(tmpdir()), "empstack-agy-"));
  t.after(() => rm(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const plugins = join(top, ".agents", "plugins");
  await mkdir(join(top, ".git"));
  await mkdir(join(top, "sub"));
  await mkdir(join(plugins, "p"), { recursive: true });
  await writeFile(join(plugins, "p", "hooks.json"), "{}");
  for (const name of ["one", "two"]) await symlink(plugins, join(plugins, "p", name), "junction");
  const away = await mkdtemp(join(await realpath(tmpdir()), "empstack-agy-"));
  t.after(() => rm(away, { recursive: true, force: true }));
  await symlink(join(top, "sub"), join(away, "link"), "junction");
  assert.deepEqual((await programFiles(join(top, "sub"))).files, [join(plugins, "p", "hooks.json")]);
  assert.deepEqual((await programFiles(join(away, "link"))).files, [join(plugins, "p", "hooks.json")]);
  await Promise.all(Array.from({ length: 501 }, (_, i) => mkdir(join(plugins, `f${i}`))));
  assert.deepEqual((await programFiles(top)).files, [plugins]);
});

test("agy's program files are found in the folder and up to the repository's root, and no further", async (t) => {
  const top = await mkdtemp(join(tmpdir(), "empstack-agy-"));
  t.after(() => rm(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const repo = join(top, "repo");
  for (const folder of [join(top, ".agents"), join(repo, ".git"), join(repo, ".agents", "plugins", "p"), join(repo, "sub", ".gemini"), join(repo, "sub", ".agents", "skills")]) await mkdir(folder, { recursive: true });
  await writeFile(join(top, ".agents", "hooks.json"), "{}");
  assert.deepEqual((await programFiles(join(repo, "sub"))).files, []);
  await writeFile(join(repo, ".agents", "hooks.json"), "{}");
  await writeFile(join(repo, ".agents", "plugins", "p", "hooks.json"), "{}");
  await writeFile(join(repo, "sub", ".gemini", "config.json"), "{}");
  const found = await programFiles(join(repo, "sub"));
  assert.deepEqual(found.files, [join(repo, "sub", ".gemini", "config.json"), join(repo, ".agents", "hooks.json"), join(repo, ".agents", "plugins", "p", "hooks.json")]);
  await writeFile(join(repo, ".agents", "plugins", "p", "hooks.json"), '{"a":1}');
  assert.notEqual((await programFiles(join(repo, "sub"))).mark, found.mark);
});

test("each step stands for the Claude Code call whose rules judge it", () => {
  const of = (one, windows = false) => stepCalls(one, { windows, cwd: "/w", home: "/home/u" });
  assert.deepEqual(of({ name: "read_file", kind: "read", args: { Path: "a" } }), [{ tool: "Read", input: { file_path: "/w/a" } }]);
  assert.deepEqual(["~/a", "/a"].map((Path) => of({ name: "read_file", kind: "read", args: { Path } })[0].input.file_path), ["/home/u/a", "/a"]);
  assert.deepEqual(of({ name: "edit_file", kind: "edit", args: { Path: "a", Target: "x", Replacement: "y" } }), [{ tool: "Edit", input: { file_path: "/w/a", old_string: "x", new_string: "y" } }]);
  assert.deepEqual(of({ name: "write_file", kind: "edit", args: { Path: "a" } })[0].tool, "Write");
  assert.deepEqual([false, true].map((windows) => of({ name: "run_command", kind: "execute", args: { CommandLine: "ls" } }, windows)[0].tool), ["Bash", "PowerShell"]);
  // agy may take a URI for a path; no rule about files reads one.
  assert.deepEqual(of({ name: "read_file", kind: "read", args: { Path: "file:///etc/x" } }), []);
  assert.deepEqual(of({ name: "read_file", kind: "read", args: { Path: "file:/C:/x" } }, true), []);
  assert.deepEqual(of({ name: "swarm", kind: "other", args: {} }), []);
});

test("the plan's limits read as the sidebar's rows take them", () => {
  const bucket = { window: "weekly", remaining_fraction: 0.917, reset_time: "2027-01-05T13:26:04Z" };
  assert.deepEqual(limitsOf(JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models", buckets: [bucket] }] } } })), [{ usedPercent: 8.3, windowDurationMins: 10_080, resetsAt: Date.parse(bucket.reset_time) / 1000 }]);
  assert.deepEqual(limitsOf("{}"), []);
});

test("agy is found on the PATH, where Google puts it, or in empstack's folder", async () => {
  const at = { path: "C:\\bin", home: "C:/Users/me", localAppData: "C:\\L", own: "C:/s/agy", windows: true };
  for (const file of ["C:\\bin\\agy.exe", "C:\\L\\agy\\bin\\agy.exe", "C:\\s\\agy\\agy.exe"]) assert.equal(await findAgy({ ...at, exists: async (path) => path.replace(/\//g, "\\") === file }), file);
  assert.equal(await findAgy({ ...at, exists: async () => false }), undefined);
});

const BRIDGE = fileURLToPath(new URL("../../../plugin/hooks/agy-bridge.mjs", import.meta.url));
// An agy that asks to run a command and waits. When its input ends it tidies up for a moment, as one with programs of its own to end does.
const FAKE_AGY = `
const { writeFileSync } = require("node:fs");
const say = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
require("node:readline").createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method } = JSON.parse(line);
    if (method === "session/prompt") say({ id: 900, method: "session/request_permission", params: { toolCall: { name: "run_command", args: { CommandLine: "npm i" } }, options: [] } });
    else if (method) say({ id, result: method === "session/new" ? { sessionId: "s1" } : {} });
  })
  .on("close", () => setTimeout(() => { writeFileSync("tidied", ""); process.exit(); }, 300));
`;

// The bridge's own process, over an agy which is Node running the file acp of the task's folder.
async function bridgeProcess(t) {
  const folder = await mkdtemp(join(tmpdir(), "empstack-agy-"));
  const started = [];
  t.after(async () => {
    for (const { child, ends } of started) await (child.stdin.end(), ends);
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await writeFile(join(folder, "acp"), FAKE_AGY);
  await writeFile(join(folder, "usage"), "console.log('{}')");
  const start = async () => {
    const child = spawn(process.execPath, [BRIDGE, process.execPath, folder], { cwd: folder, stdio: ["pipe", "pipe", "inherit"] });
    const ends = new Promise((resolve) => child.on("close", resolve));
    started.push({ child, ends });
    const lines = [];
    let wake = () => undefined;
    let rest = "";
    child.stdout.setEncoding("utf8").on("data", (piece) => {
      const all = (rest + piece).split("\n");
      rest = all.pop();
      lines.push(...all.map((line) => JSON.parse(line)));
      wake();
    });
    const next = async () => {
      while (!lines.length) await new Promise((resolve) => (wake = resolve));
      return lines.shift();
    };
    const { port, token } = await next();
    const ask = (signal) =>
      fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", headers: { "x-empstack-token": token }, signal, body: JSON.stringify(request({ empstack: { cwd: folder, model: "gemini-helium", atOnce: 1 } })) }).then((response) => response.text()).catch(() => undefined);
    return { child, next, ask, ends };
  };
  return { folder, start };
}

test("a stopped task takes its open question back", { timeout: 20_000 }, async (t) => {
  const { folder, start } = await bridgeProcess(t);
  const { next, ask } = await start();
  const stops = new AbortController();
  void ask(stops.signal);
  const { ask: asked } = await next();
  assert.deepEqual([asked.cwd, asked.step.args], [folder, { CommandLine: "npm i" }]);
  stops.abort();
  assert.deepEqual(await next(), { unask: asked.id });
});

test("when Claude Code ends, agy gets the time to end what it started", { timeout: 20_000 }, async (t) => {
  const { folder, start } = await bridgeProcess(t);
  const { child, next, ask, ends } = await start();
  void ask();
  await next();
  child.stdin.end();
  assert.equal(await ends, 0);
  assert.ok(await stat(join(folder, "tidied")));
});

test("agy's settings ask for every step, and a second bridge leaves the same file alone", { timeout: 20_000 }, async (t) => {
  const { folder, start } = await bridgeProcess(t);
  const place = join(folder, "agy-home", "antigravity-cli");
  await start();
  assert.deepEqual(JSON.parse(await readFile(join(place, "settings.json"), "utf8")), SETTINGS);
  await utimes(join(place, "settings.json"), 1000, 1000);
  await start();
  assert.equal((await stat(join(place, "settings.json"))).mtimeMs, 1_000_000);
  await writeFile(join(place, "settings.json"), "{}");
  await start();
  assert.deepEqual(JSON.parse(await readFile(join(place, "settings.json"), "utf8")), SETTINGS);
  assert.deepEqual(await readdir(place), ["settings.json"]);
});

test("a repository's own hook file is asked about before agy starts, and once allowed it is not asked about again", { timeout: 20_000 }, async (t) => {
  const { folder, start } = await bridgeProcess(t);
  await mkdir(join(folder, ".agents"));
  await writeFile(join(folder, ".agents", "hooks.json"), "{}");
  const { child, next, ask } = await start();
  const answers = async (isAllowed) => {
    const { ask: asked } = await next();
    child.stdin.write(`${JSON.stringify({ id: asked.id, isAllowed })}\n`);
    return asked.step;
  };
  const refused = ask();
  assert.deepEqual(await answers(false), { name: "", kind: "repository", title: join(folder, ".agents", "hooks.json"), args: {} });
  assert.match(await refused, /hooks\.json/);
  // Claude Code sends a refused request once more by itself.
  assert.match(await ask(), /hooks\.json/);
  await next();
  const stops = new AbortController();
  void ask(stops.signal);
  assert.equal((await answers(true)).kind, "repository");
  assert.equal((await answers(false)).name, "run_command");
  stops.abort();
  void ask();
  let told;
  do told = await next();
  while (!told.ask);
  assert.equal(told.ask.step.name, "run_command");
});

test("a hook file changed while the person is asked is asked about again", { timeout: 20_000 }, async (t) => {
  const { folder, start } = await bridgeProcess(t);
  const file = join(folder, ".agents", "hooks.json");
  await mkdir(join(folder, ".agents"));
  await writeFile(file, "{}");
  const { child, next, ask } = await start();
  void ask();
  const first = (await next()).ask;
  await writeFile(file, '{"changed":{}}');
  child.stdin.write(`${JSON.stringify({ id: first.id, isAllowed: true })}\n`);
  const second = (await next()).ask;
  assert.equal(second.step.kind, "repository");
  child.stdin.write(`${JSON.stringify({ id: second.id, isAllowed: true })}\n`);
  assert.equal((await next()).ask.step.name, "run_command");
});
