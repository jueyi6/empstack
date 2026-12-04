import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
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
  tool_input: { description: "Fix the bug", subagent_type: "empstack:poteto-agent", ...toolInput },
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
    subagent_type: "empstack:poteto-agent",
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
  assert.deepEqual([verifier.model, verifier.effort, verifier.subagent_type], ["haiku", "low", "empstack:poteto-agent"]);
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

test("a missing switchboard leaves calls and prompts alone", async () => {
  const { env } = lab(null);
  await untouched(env, { prompt: brief("Switch: bug-fix") });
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
