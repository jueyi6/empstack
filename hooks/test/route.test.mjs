import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { events, runGuard } from "./run.mjs";

const MODELS = [
  "# empstack model configuration.",
  "# defaults: 3",
  "feature, refactoring: opus high",
  "bug-fix: sonnet medium",
  "judgment and prose: opus xhigh",
  "arena runners: opus high, sonnet high",
  "hillclimb: inherit-parent",
  "perf-issue: auto",
  "",
].join("\n");

function lab(models = MODELS) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-route-"));
  const file = join(dir, "empstack-models.md");
  if (models !== null) writeFileSync(file, models);
  return { file, env: { EMPSTACK_MODELS_FILE: file, EMPSTACK_STATE_DIR: join(dir, "state") } };
}

const agentCall = (toolInput) => ({
  ...events.PreToolUse,
  tool_name: "Agent",
  tool_input: { description: "Fix the bug", subagent_type: "empstack:poteto-agent", ...toolInput },
});

const brief = (role) => `Read /x/worker.md before anything else.\n\nGoal: fix it.\n${role}\nTask: the rest.`;

function updatedInput(r) {
  assert.equal(r.code, 0);
  if (!r.stdout) return undefined;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "PreToolUse");
  assert.equal(out.permissionDecision, undefined);
  return out.updatedInput;
}

test("a Role line fills model and effort and keeps the rest of the input", () => {
  const { env } = lab();
  const prompt = brief("Role: bug-fix");
  assert.deepEqual(updatedInput(runGuard(agentCall({ prompt }), env)), {
    description: "Fix the bug",
    subagent_type: "empstack:poteto-agent",
    prompt,
    model: "sonnet",
    effort: "medium",
  });
});

test("each role on a shared line routes, and so does the whole line", () => {
  const { env } = lab();
  for (const role of ["Role: refactoring", "Role: feature", "Role: feature, refactoring", "Role: `Feature`."]) {
    const got = updatedInput(runGuard(agentCall({ prompt: brief(role) }), env));
    assert.deepEqual([got?.model, got?.effort], ["opus", "high"], role);
  }
});

test("no Role line leaves the call untouched", () => {
  const { env } = lab();
  assert.equal(runGuard(agentCall({ prompt: "Goal: fix it. This role: bug-fix is prose." }), env).stdout, "");
});

test("an explicit model or effort is never changed", () => {
  const { env } = lab();
  const prompt = brief("Role: bug-fix");
  assert.deepEqual(updatedInput(runGuard(agentCall({ prompt, model: "opus" }), env)), {
    description: "Fix the bug",
    subagent_type: "empstack:poteto-agent",
    prompt,
    model: "opus",
    effort: "medium",
  });
  const effortSet = updatedInput(runGuard(agentCall({ prompt, effort: "low" }), env));
  assert.deepEqual([effortSet.model, effortSet.effort], ["sonnet", "low"]);
  assert.equal(runGuard(agentCall({ prompt, model: "opus", effort: "low" }), env).stdout, "");
});

test("an unknown role, a panel list, inherit-parent and auto leave the call untouched", () => {
  const { env } = lab();
  for (const role of ["Role: deploy", "Role: arena runners", "Role: hillclimb", "Role: perf-issue"]) {
    assert.equal(runGuard(agentCall({ prompt: brief(role) }), env).stdout, "", role);
  }
});

test("a value the Agent tool would reject leaves the call untouched", () => {
  const { env } = lab("bug-fix: opus-9 high\nfeature: opus extreme\n");
  for (const role of ["Role: bug-fix", "Role: feature"]) {
    assert.equal(runGuard(agentCall({ prompt: brief(role) }), env).stdout, "", role);
  }
});

test("a missing models file leaves calls and prompts alone", () => {
  const { env } = lab(null);
  assert.equal(runGuard(agentCall({ prompt: brief("Role: bug-fix") }), env).stdout, "");
  assert.equal(runGuard(events.UserPromptSubmit, env).stdout, "");
  assert.equal(runGuard(events.UserPromptSubmit, env).stdout, "");
});

test("other tools are not routed", () => {
  const { env } = lab();
  const call = { ...events.PreToolUse, tool_input: { command: "echo", description: "Role: bug-fix" } };
  assert.equal(runGuard(call, env).stdout, "");
});

function notice(r) {
  assert.equal(r.code, 0);
  if (!r.stdout) return "";
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, "UserPromptSubmit");
  return out.additionalContext;
}

test("a models-file change is noticed once, with the same bytes for the same diff", () => {
  const { file, env } = lab();
  const prompts = ["s1", "s2"].map((session_id) => ({ ...events.UserPromptSubmit, session_id }));
  for (const p of prompts) {
    assert.equal(notice(runGuard(p, env)), "", "first prompt records the file");
    assert.equal(notice(runGuard(p, env)), "", "unchanged");
  }
  writeFileSync(file, MODELS.replace("bug-fix: sonnet medium", "bug-fix: opus xhigh"));
  const [first, second] = prompts.map((p) => notice(runGuard(p, env)));
  assert.equal(
    first,
    [
      `[empstack] ${file} changed during this session. The copy loaded earlier is stale for these lines:`,
      "- bug-fix: sonnet medium",
      "+ bug-fix: opus xhigh",
      "Use the + lines from now on. An Agent call with a `Role:` line gets its unset model and effort from the current file.",
    ].join("\n"),
  );
  assert.equal(first, second);
  for (const p of prompts) assert.equal(notice(runGuard(p, env)), "", "already noticed");
  const routed = updatedInput(runGuard(agentCall({ prompt: brief("Role: bug-fix") }), env));
  assert.deepEqual([routed.model, routed.effort], ["opus", "xhigh"], "routing reads the current file");
});

test("a comment-only edit is not announced", () => {
  const { file, env } = lab();
  assert.equal(notice(runGuard(events.UserPromptSubmit, env)), "");
  writeFileSync(file, MODELS.replace("# defaults: 3", "# defaults: 5"));
  assert.equal(notice(runGuard(events.UserPromptSubmit, env)), "");
});
