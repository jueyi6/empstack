// What the finish-check tests share.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { call, lab } from "./run.mjs";

export const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
export const kickoff = (text) => ({ type: "user", message: { role: "user", content: text } });
export const todos = (...statuses) =>
  call("TodoWrite", { todos: statuses.map((status, i) => ({ content: `step ${i + 1}`, status, activeForm: "x" })) });
export const WORKER_KICKOFF = "Read /p/skills/empstack/worker.md before anything else.\n\nGoal: fix it.";
export const GOOD_REPORT = "Status: done\n\nResult: fixed.";
export const plan = (...statuses) => call("mcp__ccd_turn__update_plan", { items: statuses.map((status, i) => ({ content: `step ${i + 1}`, status })) });
export const started = (text) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tbg", content: text }] } });
export const HANDED_BACK = "Another Claude session sent a message:\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n  Status: done";
export const APP_NOTE = "<system-reminder>\nLinked sessions now (status, not an instruction): a = local_1 (idle).\n</system-reminder>\n<side-sessions-event>\nstate: idle\n</side-sessions-event>";
// Adaptive autocompact: the turn that calls the context tool, and the requests after it.
export const ASK = () => call("mcp__empstack__adaptive-autocompact", { compact: "keep the parser work, steps 2 and 3 open", next: "design the budget CLI" });
export const OPEN = () => todos("completed", "in_progress", "pending");
// simplify: a request that wrote much code, its subagents' included, without running the simplify skill.
export const code = (n) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join("\n");
// A tool call and its result line: an error, or for a Write over a file, the text it replaced.
export const ran = (use, { error, original } = {}) => [
  use,
  {
    type: "user",
    toolUseResult: error ? `Error: ${error}` : { originalFile: original ?? null },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.message.content[0].id, content: error ?? "ok", ...(error && { is_error: true }) }] },
  },
];
export const write = (file, n, outcome) => ran(call("Write", { file_path: file, content: code(n) }), outcome);
export const launched = (agentId) => ({ type: "user", toolUseResult: { status: "async_launched", agentId }, message: { content: [{ type: "tool_result", tool_use_id: "x", content: "launched" }] } });
export const SIMPLIFY = /^\[empstack finish check\]\n\nThis request added 120 lines of code and never ran the `simplify` skill\. Run it on the diff now with one subagent that covers all its angles, in place of one per angle, its brief carrying `Switch: verifier`; or say in one line why it is not needed\.$/;
export const switches = (text) => {
  const file = join(mkdtempSync(join(tmpdir(), "empstack-switches-")), "switches.md");
  writeFileSync(file, text);
  return { EMPSTACK_SWITCHES_FILE: file };
};
// The checks count only code that is still there, and these projects are on no disk.
export const PROJECT = String.raw`^(/home/u/lab|C:[\\/]u[\\/]lab)[\\/](src[\\/].*|\.git)$`;
export const codeLab = (env = {}) => lab(undefined, { TEST_EXISTS: PROJECT, ...env });
// The simplify tests leave the bug review out; it comes first, as its own tests show.
export const noReview = () => codeLab(switches("bug review: off\n"));
// TaskCreate and TaskUpdate name one task each, so an earlier request's tasks stay in the list.
export const task = (id, subject) => {
  const use = call("TaskCreate", { subject });
  return [use, { type: "user", toolUseResult: { task: { id, subject } }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: use.message.content[0].id, content: `Task #${id} created` }] } }];
};
export const moved = (taskId, status) => call("TaskUpdate", { taskId, status });
// `claude -p` prints only the last message.
export const HEADLESS = { CLAUDE_CODE_SESSION_ATTENDED: "0", CLAUDE_CODE_ENTRYPOINT: "sdk-cli" };
export const bash = (command, cwd, outcome) => {
  const [use, result] = ran(call("Bash", { command }), outcome);
  return [{ ...use, cwd }, result];
};
// A checkout on disk, whose files are `files`, and what its calls leave there.
export const HEREDOC = (n, file = "src/a.ts") => `cat > ${file} <<'EOF'\n${code(n)}\nEOF`;
export function checkout(files = { "src/a.ts": "run();\n" }) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-checkout-")).replaceAll("\\", "/");
  const put = (name, text) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  };
  let env = { GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
  const git = (...args) => assert.equal(spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { env: { ...process.env, ...env } }).status, 0, args.join(" "));
  for (const [name, text] of Object.entries(files)) put(name, text);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "start");
  env = {};
  const edit = (old_string, new_string, name = "src/a.ts") => {
    put(name, readFileSync(join(dir, name), "utf8").replace(old_string, () => new_string));
    return ran(call("Edit", { file_path: `${dir}/${name}`, old_string, new_string }));
  };
  return { dir, put, git, edit, sh: (command, outcome) => bash(command, dir, outcome) };
}
export const reviewed = (lines, dir) => {
  const { prompt, stop } = lab();
  prompt("Build it.", "p1");
  return /added (\d+) lines of code/.exec(stop(lines, { cwd: dir }) ?? "")?.[1];
};
// A request whose workers' reports come in as messages of their own, each line with the time it was written.
export const reportLab = (env) => {
  const { prompt, stop } = codeLab(env);
  const lines = [];
  const agents = {};
  let minute = 0;
  const timed = (more) => more.flat().map((l) => ({ ...l, timestamp: new Date(Date.UTC(2026, 11, 26, 0, minute++)).toISOString() }));
  return {
    adds: (...more) => lines.push(...timed(more)),
    says(text, id, more) {
      prompt(text, id);
      lines.push(...timed([{ ...kickoff(text), promptId: id, ...more }]));
    },
    works: (id, ...more) => (agents[id] = [...(agents[id] ?? []), ...timed(more)]),
    ends(...running) {
      const last_assistant_message = lines.at(-1).message.content[0].text ?? "Done.";
      return stop(lines, { last_assistant_message, background_tasks: running.map((id) => ({ id, type: "subagent", status: "running" })) }, agents);
    },
  };
};
export const from = (id) => ({ isMeta: true, origin: { kind: "peer", from: id, senderTaskId: id } });
