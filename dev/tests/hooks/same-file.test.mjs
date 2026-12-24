import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testIo } from "./run.mjs";
import { postToolUse } from "../../../plugin/hooks/lib/posttool.mjs";
import { preToolUse } from "../../../plugin/hooks/lib/pretool.mjs";

const TO_SUBAGENT = /Leave this file from now on, and say in your report what you changed in it\./;
const TO_LEAD = /Wait for it to finish before you edit this file again, or tell it with SendMessage that you are taking the file back\./;
const TO_LEAD_MANY = /Wait for them to finish before you edit this file again, or tell them with SendMessage that you are taking the file back\./;

const INPUTS = {
  Edit: (file) => ({ file_path: file, old_string: "a", new_string: "b" }),
  Write: (file) => ({ file_path: file, content: "b" }),
  MultiEdit: (file) => ({ file_path: file, edits: [{ old_string: "a", new_string: "b" }] }),
  NotebookEdit: (file) => ({ notebook_path: file, new_source: "b" }),
};

// Each lab gets its own folder, so the edits one test records never meet another's.
function lab(switches) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-same-file-"));
  const vars = {
    EMPSTACK_STATE_DIR: join(dir, "state"),
    EMPSTACK_SWITCHES_FILE: join(dir, "switches.md"),
    EMPSTACK_LANGUAGE_FILE: join(dir, "language.json"),
    TOKENECONOMIZER_HOME: join(dir, "te"),
  };
  if (switches !== undefined) writeFileSync(vars.EMPSTACK_SWITCHES_FILE, switches);
  const transcript_path = join(dir, "t.jsonl");
  writeFileSync(transcript_path, "");
  const agents = new Map();
  let listed = 0;
  const io = { ...testIo(vars), agents: async () => (listed++, [...agents.values()]) };
  const start = (id, description) => agents.set(id, { id, status: "running", type: "general-purpose", description });
  const stop = (id, status = "completed") => (agents.get(id).status = status);
  let n = 0;
  const base = (agent_id) => ({ session_id: "s-1", cwd: dir, transcript_path, ...(agent_id && { agent_id, agent_type: "general-purpose" }) });
  // An edit as the hooks module sees it: PreToolUse, the tool, then PostToolUse or PostToolUseFailure. Returns PreToolUse's context.
  const edit = async (agent_id, file, { tool = "Edit", fails = false } = {}) => {
    const call = { ...base(agent_id), tool_name: tool, tool_input: INPUTS[tool](file), tool_use_id: `t${n++}` };
    const pre = await preToolUse({ ...call, hook_event_name: "PreToolUse" }, io);
    await postToolUse(fails ? { ...call, hook_event_name: "PostToolUseFailure", error: "File has been modified since read" } : { ...call, hook_event_name: "PostToolUse", tool_response: {} }, io);
    return pre.context;
  };
  return { dir, file: (name) => join(dir, "src", name), start, stop, edit, listed: () => listed };
}

test("a subagent that edits a file another running subagent edited is told to leave it, naming that worker", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  assert.equal(await edit("a1", file("shared.ts")), undefined);
  const note = await edit("a2", file("shared.ts"));
  assert.match(note, /^\[empstack\] /);
  assert.ok(note.includes(file("shared.ts")), note);
  assert.match(note, /general-purpose subagent "Write the parser"/);
  assert.match(note, TO_SUBAGENT);
  assert.doesNotMatch(note, TO_LEAD);
  assert.ok(note.length < 500, `${note.length} chars`);
});

test("the lead is told to wait for a running subagent that edited the file, or take it back", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  await edit("a1", file("shared.ts"));
  const note = await edit(undefined, file("shared.ts"));
  assert.match(note, /general-purpose subagent "Write the parser"/);
  assert.match(note, TO_LEAD);
  assert.doesNotMatch(note, TO_SUBAGENT);
});

test("an agent that edits one file again and again gets no warning", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  for (let i = 0; i < 3; i++) assert.equal(await edit("a1", file("shared.ts")), undefined);
});

test("a subagent that has stopped no longer counts, and one woken again counts again", async () => {
  const { file, start, stop, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  await edit("a1", file("shared.ts"));
  for (const status of ["completed", "failed", "killed", "idle"]) {
    stop("a1", status);
    assert.equal(await edit("a2", file("shared.ts")), undefined, status);
  }
  start("a1", "Write the parser");
  assert.match(await edit("a2", file("shared.ts")), TO_SUBAGENT);
});

test("a subagent that waits on its own work still holds the files it edited", async () => {
  for (const status of ["pending", "waiting"]) {
    const { file, start, stop, edit } = lab();
    start("a1", "Write the parser");
    start("a2", "Write the lexer");
    await edit("a1", file("shared.ts"));
    stop("a1", status);
    assert.match((await edit("a2", file("shared.ts"))) ?? "", TO_SUBAGENT, status);
  }
});

test("edits of different files get no warning", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  await edit("a1", file("parser.ts"));
  assert.equal(await edit("a2", file("lexer.ts")), undefined);
  assert.equal(await edit(undefined, file("main.ts")), undefined);
});

test("the same file in two worktrees is two files", async () => {
  const { dir, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  await edit("a1", join(dir, ".claude", "worktrees", "one", "src", "shared.ts"));
  assert.equal(await edit("a2", join(dir, ".claude", "worktrees", "two", "src", "shared.ts")), undefined);
});

test("one warning per file and pair of agents", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  start("a3", "Write the docs");
  await edit("a1", file("shared.ts"));
  assert.match(await edit("a2", file("shared.ts")), TO_SUBAGENT);
  assert.equal(await edit("a2", file("shared.ts")), undefined);
  assert.match(await edit("a3", file("shared.ts")), /"Write the parser", the general-purpose subagent "Write the lexer", still running/);
  assert.match(await edit(undefined, file("shared.ts")), TO_LEAD_MANY);
  assert.equal(await edit(undefined, file("shared.ts")), undefined);
  assert.equal(await edit("a1", file("other.ts")), undefined);
  assert.match(await edit("a2", file("other.ts")), TO_SUBAGENT);
});

test("Write, MultiEdit and NotebookEdit count as edits, and one path spelled two ways is one file", async () => {
  const { dir, file, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  await edit("a1", file("a.ts"), { tool: "Write" });
  assert.match(await edit("a2", file("a.ts"), { tool: "MultiEdit" }), TO_SUBAGENT);
  await edit("a1", file("b.ipynb"), { tool: "NotebookEdit" });
  assert.match(await edit("a2", file("b.ipynb"), { tool: "NotebookEdit" }), TO_SUBAGENT);
  await edit("a1", join(dir, "src", "c.ts"));
  assert.match(await edit("a2", `${dir}/src/./lib/../c.ts`.replace(/\\/g, "/")), TO_SUBAGENT);
});

test("an edit that failed does not count", async () => {
  const { file, start, edit } = lab();
  start("a1", "Write the parser");
  start("a2", "Write the lexer");
  await edit("a1", file("shared.ts"), { fails: true });
  assert.equal(await edit("a2", file("shared.ts")), undefined);
});

test("an edit no other agent made reads no agent list", async () => {
  const { file, start, edit, listed } = lab();
  start("a1", "Write the parser");
  await edit("a1", file("a.ts"));
  await edit("a1", file("a.ts"));
  await edit(undefined, file("b.ts"));
  assert.equal(listed(), 0);
});

test("file collisions: off in the switchboard turns it off; on, or no line, leaves it on", async () => {
  for (const [switches, warns] of [["file collisions: off\n", false], ["file collisions: on\n", true], [undefined, true]]) {
    const { file, start, edit } = lab(switches);
    start("a1", "Write the parser");
    start("a2", "Write the lexer");
    await edit("a1", file("shared.ts"));
    assert.equal(TO_SUBAGENT.test((await edit("a2", file("shared.ts"))) ?? ""), warns, String(switches));
  }
});

test("a Windows file spelled C:\\x, c:/X, /c/x, /mnt/c/x or by a UNC path in other case is one file", async () => {
  const { start, edit } = lab();
  start("a1", "Write the parser");
  await edit("a1", "C:\\Users\\Me\\proj\\src\\Shared.ts");
  await edit("a1", "\\\\Server\\Share\\proj\\Shared.ts");
  const others = ["c:/users/me/proj/src/shared.ts", "/c/Users/Me/proj/src/Shared.ts", "/mnt/c/Users/Me/proj/src/shared.ts", "/cygdrive/c/Users/Me/proj/src/Shared.ts", "//server/share/PROJ/shared.ts"];
  for (const [i, spelling] of others.entries()) {
    start(`b${i}`, "Write the lexer");
    assert.match(await edit(`b${i}`, spelling), TO_SUBAGENT, spelling);
  }
});
