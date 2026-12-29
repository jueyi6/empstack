import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runGuard, runPreToolUse } from "./run.mjs";

const BOARD = [
  "# empstack switches.",
  "mode: focused",
  "bug-fix: sonnet medium",
  "feature: opus",
  "hillclimb: inherit",
  "perf-issue: auto",
  "",
].join("\n");

function lab(board = BOARD) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-route-"));
  const file = join(dir, "switches.md");
  if (board !== null) writeFileSync(file, board);
  return { file, env: { EMPSTACK_SWITCHES_FILE: file, EMPSTACK_STATE_DIR: join(dir, "state") } };
}

const agentCall = (toolInput) => ({
  ...events.PreToolUse,
  tool_name: "Agent",
  tool_input: { description: "Fix the bug", subagent_type: "empstack:worker", ...toolInput },
});

const brief = (line) => `Read /x/worker.md before anything else.\n\nGoal: fix it.\n${line}\nTask: the rest.`;

function updatedInput(r) {
  assert.equal(r.code, 0);
  if (!r.stdout) return undefined;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "PreToolUse");
  assert.equal(out.permissionDecision, undefined);
  return out.updatedInput;
}

const route = async (env, toolInput) => updatedInput(await runPreToolUse(agentCall(toolInput), env));
const untouched = async (env, toolInput) => assert.equal((await runPreToolUse(agentCall(toolInput), env)).stdout, "", toolInput.prompt);

test("a pinned switch replaces the call's model and effort and keeps the rest of the input", async () => {
  const { env } = lab();
  const prompt = brief("Switch: bug-fix");
  assert.deepEqual(await route(env, { prompt, model: "opus", effort: "xhigh" }), {
    description: "Fix the bug",
    subagent_type: "empstack:worker",
    prompt,
    model: "sonnet",
    effort: "medium",
  });
  await untouched(env, { prompt, model: "sonnet", effort: "medium" });
});

test("a switch pinned to a model alone keeps the call's effort", async () => {
  const { env } = lab();
  const got = await route(env, { prompt: brief("Switch: feature"), model: "sonnet", effort: "low" });
  assert.deepEqual([got.model, got.effort], ["opus", "low"]);
  const bare = await route(env, { prompt: brief("Switch: feature") });
  assert.deepEqual([bare.model, "effort" in bare], ["opus", false]);
});

test("a Korean brief longer than 64 KB comes back unchanged", async () => {
  const { env } = lab();
  const prompt = `${brief("Switch: bug-fix")}\n${"한글".repeat(40000)}`;
  assert.equal((await route(env, { prompt })).prompt, prompt, "the brief changed on its way through the checks");
});

test("inherit drops the call's model and effort", async () => {
  const { env } = lab();
  const got = await route(env, { prompt: brief("Switch: hillclimb"), model: "opus", effort: "high" });
  assert.deepEqual(["model" in got, "effort" in got], [false, false]);
  await untouched(env, { prompt: brief("Switch: hillclimb") });
});

test("auto, an unknown switch and no Switch line leave the call as the lead wrote it", async () => {
  const { env } = lab();
  for (const prompt of [brief("Switch: perf-issue"), brief("Switch: deploy"), "Goal: fix it."]) {
    await untouched(env, { prompt, model: "haiku", effort: "low" });
  }
});

test("a seat's window leaves routing as it was: the model and effort still route, and auto with a window leaves the call alone", async () => {
  const { env } = lab("verifier: haiku 150k\nbug-fix: sonnet high 200k\nfeature: auto 150k\nhillclimb: inherit 150k\n");
  const verifier = await route(env, { prompt: brief("Switch: verifier"), model: "opus", effort: "low" });
  assert.deepEqual([verifier.model, verifier.effort, verifier.subagent_type], ["haiku", "low", "empstack:worker"]);
  const fix = await route(env, { prompt: brief("Switch: bug-fix") });
  assert.deepEqual([fix.model, fix.effort], ["sonnet", "high"]);
  await untouched(env, { prompt: brief("Switch: feature"), model: "opus", effort: "high" });
  const inherit = await route(env, { prompt: brief("Switch: hillclimb"), model: "opus" });
  assert.equal("model" in inherit, false);
});

test("a pinned default covers a spawn that names no switch", async () => {
  const { env } = lab("default: opus medium\n");
  const got = await route(env, { prompt: "Goal: look around.", model: "haiku" });
  assert.deepEqual([got.model, got.effort], ["opus", "medium"]);
});

test("a missing switchboard rewrites no call that names its model, and leaves prompts alone", async () => {
  const { env } = lab(null);
  await untouched(env, { prompt: brief("Switch: bug-fix"), model: "sonnet", effort: "medium" });
  assert.equal(runGuard(events.UserPromptSubmit, env).stdout, "");
  assert.equal(runGuard(events.UserPromptSubmit, env).stdout, "");
});

test("other tools are not routed", async () => {
  const { env } = lab();
  const call = { ...events.PreToolUse, tool_input: { command: "echo", description: "Switch: bug-fix" } };
  assert.equal((await runPreToolUse(call, env)).stdout, "");
});

function notice(r) {
  assert.equal(r.code, 0);
  if (!r.stdout) return "";
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "UserPromptSubmit");
  return out.additionalContext;
}

test("a switchboard change is noticed once, with the same bytes for the same diff", async () => {
  const { file, env } = lab();
  const prompts = ["s1", "s2"].map((session_id) => ({ ...events.UserPromptSubmit, session_id }));
  for (const p of prompts) {
    assert.equal(notice(runGuard(p, env)), "", "first prompt records the file");
    assert.equal(notice(runGuard(p, env)), "", "unchanged");
  }
  writeFileSync(file, BOARD.replace("bug-fix: sonnet medium", "bug-fix: opus xhigh"));
  const [first, second] = prompts.map((p) => notice(runGuard(p, env)));
  assert.equal(
    first,
    [
      `[empstack] ${file} changed during this session. These lines changed:`,
      "- bug-fix: sonnet medium",
      "+ bug-fix: opus xhigh",
      "Use the + lines from now on. An Agent call's `Switch:` line reads the current file.",
    ].join("\n"),
  );
  assert.equal(first, second);
  for (const p of prompts) assert.equal(notice(runGuard(p, env)), "", "already noticed");
  const routed = await route(env, { prompt: brief("Switch: bug-fix") });
  assert.deepEqual([routed.model, routed.effort], ["opus", "xhigh"], "routing reads the current file");
});

test("a comment-only edit is not announced", async () => {
  const { file, env } = lab();
  assert.equal(notice(runGuard(events.UserPromptSubmit, env)), "");
  writeFileSync(file, BOARD.replace("# empstack switches.", "# empstack switches, edited.").replace("mode: focused", "mode: focused  # the default"));
  assert.equal(notice(runGuard(events.UserPromptSubmit, env)), "");
});

// A home and a project, each with agent files, so a lookup never reads the real ~/.claude.
function agentsLab(board = BOARD) {
  const { env } = lab(board);
  const home = mkdtempSync(join(tmpdir(), "empstack-route-home-"));
  const project = mkdtempSync(join(tmpdir(), "empstack-route-project-"));
  const agents = (dir, files) => {
    mkdirSync(join(dir, "agents"), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, "agents", file), text);
  };
  agents(home, {
    "cheap.md": "---\nname: cheap\ndescription: Reads.\nmodel: haiku\n---\nRead.\n",
    "heavy.md": "---\nname: heavy\ndescription: Thinks.\nmodel: inherit\n---\nThink.\n",
    "plain.md": "---\nname: plain\ndescription: Works.\n---\nWork.\n",
  });
  agents(join(project, ".claude"), { "local-reader.md": "---\nname: local-reader\ndescription: Reads here.\nmodel: sonnet\n---\nRead.\n" });
  return { env: { ...env, CLAUDE_CONFIG_DIR: home }, cwd: project };
}

const spawnIn = (cwd, toolInput, extra) => ({ ...agentCall(toolInput), cwd, ...extra });
const denial = async (env, cwd, toolInput, extra) => {
  const r = await runPreToolUse(spawnIn(cwd, toolInput, extra), env);
  assert.equal(r.code, 0);
  const out = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : {};
  return out.permissionDecision === "deny" ? out.permissionDecisionReason : undefined;
};

test("under auto, a spawn that names no model and would run on the lead's model is denied with facts, not advice", async () => {
  const { env, cwd } = agentsLab();
  const auto = brief("Switch: perf-issue");
  for (const subagent_type of ["general-purpose", "Explore", "Plan", "claude", "empstack:worker", "heavy", "plain", undefined]) {
    const reason = await denial(env, cwd, { prompt: auto, subagent_type });
    assert.match(reason ?? "", /would run on your own model and effort/, String(subagent_type));
    assert.match(reason, /`model` and `effort`/);
    assert.doesNotMatch(reason, /haiku|sonnet|opus|fable/i, "the hook never suggests a model");
  }
  assert.ok(await denial(env, cwd, { prompt: "Goal: look around.", subagent_type: "general-purpose" }), "no Switch line reads as auto");
});

test("under auto, a named model, fork, a type with its own model, and an agent the hook cannot find pass", async () => {
  const { env, cwd } = agentsLab();
  const auto = brief("Switch: perf-issue");
  for (const toolInput of [
    { subagent_type: "general-purpose", model: "sonnet", effort: "medium" },
    { subagent_type: "fork" },
    { subagent_type: "cheap" },
    { subagent_type: "local-reader" },
    { subagent_type: "statusline-setup" },
    { subagent_type: "other-plugin:reader" },
  ])
    assert.equal(await denial(env, cwd, { prompt: auto, ...toolInput }), undefined, JSON.stringify(toolInput));
});

// Measured on 2.1.346: a spawn with `model` and no `effort` takes the caller's effort on the caller's model and the model's default on another.
test("under auto, a spawn that names its model but no effort is denied with facts, not advice", async () => {
  const { env, cwd } = agentsLab();
  const reason = await denial(env, cwd, { prompt: brief("Switch: perf-issue"), subagent_type: "Explore", model: "haiku" });
  assert.match(reason ?? "", /names `model` but no `effort`/);
  assert.doesNotMatch(reason, /\b(low|medium|high|xhigh|max)\b/, "the hook never suggests an effort");
  assert.equal(await denial(env, cwd, { prompt: brief("Switch: perf-issue"), subagent_type: "Explore", model: "haiku", effort: "low" }), undefined);
});

test("a subagent bound for GPT or Gemini is denied where neither the call nor its switch names an effort", async () => {
  const { env, cwd } = agentsLab("feature: gpt high\nrefactor: gemini\nhillclimb: inherit\n");
  const said = (line, more) => denial(env, cwd, { prompt: brief(line), subagent_type: "general-purpose", model: "opus", ...more });
  const [gpt, gemini] = [{ subagent_type: "empstack:gpt", model: undefined }, { subagent_type: "empstack:gemini" }];
  for (const [line, more] of [["Switch: refactor"], ["Switch: perf-issue", gpt], ["Switch: perf-issue", gemini]]) {
    assert.match((await said(line, more)) ?? "", /names no `effort`/, line);
    assert.equal(await said(line, { ...more, effort: "low" }), undefined, line);
  }
  for (const [line, more] of [["Switch: feature"], ["Switch: feature", gpt], ["Switch: hillclimb", gpt], ["Switch: refactor", { subagent_type: "fork" }]]) assert.equal(await said(line, more), undefined, line);
});

test("under auto, a subagent that checks work is denied a model weaker than the main one", async () => {
  const { env, cwd } = agentsLab();
  const reviewer = (line, model, lead) => denial(env, cwd, { prompt: brief(line), subagent_type: "general-purpose", model, effort: "high" }, lead && { model: lead });
  for (const [line, model, lead] of [
    ["Switch: verifier", "sonnet", "claude-opus-5-5[1m]"],
    ["Switch: bug reviewer", "sonnet", "claude-opus-5-5"],
    ["Switch: interrogate reviewers 2", "haiku", "opus"],
    ["Switch: arena cross-judge", "claude-opus-5-5", "claude-fable-5-2"],
    ["Switch: trail reviewer", "sonnet", "Opus 5.5"],
  ]) {
    const reason = await reviewer(line, model, lead);
    assert.match(reason ?? "", /checks work/, line);
    assert.match(reason, new RegExp(`${model.replace(/[[\]]/g, "\\$&")}.*${lead.replace(/[[\]]/g, "\\$&")}`), line);
  }
  for (const [line, model, lead] of [
    ["Switch: verifier", "opus", "claude-opus-5-5"],
    ["Switch: verifier", "fable", "claude-opus-5-5"],
    ["Switch: verifier", "sonnet", "claude-sonnet-5-5"],
    ["Switch: verifier", "sonnet", undefined],
    ["Switch: perf-issue", "haiku", "claude-opus-5-5"],
  ])
    assert.equal(await reviewer(line, model, lead), undefined, `${line} ${model} under ${lead}`);
  const pinned = agentsLab(`${BOARD}verifier: sonnet\n`);
  assert.equal(await denial(pinned.env, pinned.cwd, { prompt: brief("Switch: verifier"), subagent_type: "general-purpose", model: "opus", effort: "high" }, { model: "opus" }), undefined, "a pin is the person's choice");
});

test("with no switchboard every switch reads as auto, so an unnamed-model spawn is denied there too", async () => {
  const none = agentsLab(null);
  assert.match((await denial(none.env, none.cwd, { prompt: brief("Switch: perf-issue"), subagent_type: "general-purpose" })) ?? "", /would run on your own model and effort/);
  assert.equal(await denial(none.env, none.cwd, { prompt: brief("Switch: perf-issue"), subagent_type: "cheap" }), undefined);
});

test("a GPT seat sets the effort, keeps the call's Claude model for when GPT cannot answer, and tells the lead who runs", async () => {
  const { env, cwd } = agentsLab("feature: gpt high\n");
  const prompt = brief("Switch: feature");
  const { stdout } = await runPreToolUse(agentCall({ prompt, model: "opus", effort: "low" }), env);
  const { updatedInput: input, additionalContext } = JSON.parse(stdout).hookSpecificOutput;
  assert.deepEqual([input.model, input.effort, input.prompt], ["opus", "high", prompt]);
  assert.match(additionalContext, /switchboard runs this subagent on gpt, not on the model the call names/);
  assert.equal(await denial(env, cwd, { prompt, subagent_type: "general-purpose" }), undefined, "a call that names no model runs on GPT all the same");
});

test("a fork keeps its own model under a GPT switch, and is not said to run on GPT", async () => {
  const { env } = agentsLab("default: gpt\n");
  const { stdout } = await runPreToolUse(agentCall({ prompt: "Go.", subagent_type: "fork" }), env);
  assert.doesNotMatch(stdout ?? "", /runs this subagent on gpt/);
});

test("a switch at inherit leaves empstack's own GPT and Gemini subagents on their company, and any other on the main model", async () => {
  const { env } = agentsLab("default: inherit\nfeature: inherit\n");
  for (const subagent_type of ["empstack:gpt", "empstack:gemini"])
    for (const prompt of ["Look.", brief("Switch: feature")]) await untouched(env, { prompt, subagent_type, model: "opus", effort: "high" });
  assert.equal("model" in (await route(env, { prompt: "Look.", model: "opus", effort: "high" })), false);
});

test("empstack's own GPT subagent needs no model named, unless its switch pins a Claude one", async () => {
  const { env, cwd } = agentsLab("feature: opus high\n");
  assert.equal(await denial(env, cwd, { prompt: "Look.", subagent_type: "empstack:gpt", effort: "low" }), undefined);
  assert.equal(await denial(env, cwd, { prompt: "Look.", subagent_type: "empstack:gemini", effort: "low" }), undefined);
  assert.equal((await route(env, { prompt: brief("Switch: feature"), subagent_type: "empstack:gpt" })).model, "opus");
  const { stdout } = await runPreToolUse(agentCall({ prompt: brief("Switch: feature"), subagent_type: "empstack:gpt" }), env);
  assert.match(JSON.parse(stdout).hookSpecificOutput.additionalContext, /switchboard runs this subagent on opus, not on GPT/);
});
