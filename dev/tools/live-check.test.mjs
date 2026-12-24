import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  added, baseEnv, checkFolder, expandEnv, followFile, joinPath, loadedBy, mainAgent, NOTE_BUDGET, noteVerdict, parseRegPath, parseStream, pickFollow, sessionNote, trace,
} from "./live-check.mjs";

test("the main session's agent is the last agent setting its transcript records, none when it records none", () => {
  const line = (agentSetting) => JSON.stringify({ type: "agent-setting", agentSetting, sessionId: "s" });
  assert.equal(mainAgent([line("empstack:slim"), '{"type":"user"}', line("other:agent")].join("\n")), "other:agent");
  assert.equal(mainAgent('{"type":"user"}\n{"type":"assistant"}'), undefined);
});

test("the registry Path value comes out of reg query output, either value type", () => {
  const machine = "\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment\r\n    Path    REG_SZ    C:\\WINDOWS\\system32;C:\\Program Files\\Git\\cmd\r\n\r\n";
  const user = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;C:\\Tools\r\n\r\n";
  assert.equal(parseRegPath(machine), "C:\\WINDOWS\\system32;C:\\Program Files\\Git\\cmd");
  assert.equal(parseRegPath(user), "%USERPROFILE%\\.local\\bin;C:\\Tools");
  assert.equal(parseRegPath("ERROR: The system was unable to find the specified registry key or value.\r\n"), "");
});

test("the session PATH is Machine then User, variables expanded without case, empty entries dropped", () => {
  const env = { UserProfile: "C:\\Users\\me" };
  assert.equal(expandEnv("%USERPROFILE%\\bin;%NOPE%\\x", env), "C:\\Users\\me\\bin;%NOPE%\\x");
  assert.equal(joinPath("C:\\A;;C:\\Git\\cmd;", "%userprofile%\\.local\\bin", env), "C:\\A;C:\\Git\\cmd;C:\\Users\\me\\.local\\bin");
});

test("the session-start note joins what every SessionStart hook gave the model and nothing else", () => {
  const attachment = (hookEvent, content, type = "hook_additional_context") => JSON.stringify({ type: "attachment", attachment: { type, hookEvent, content } });
  const transcript = [
    attachment("SessionStart", "", "hook_success"),
    attachment("SessionStart", ["guard note", "te note"]),
    attachment("SessionStart", ["after a compaction"]),
    attachment("UserPromptSubmit", ["not a start note"]),
    JSON.stringify({ type: "user", message: { content: "hi" } }),
    "not json",
  ];
  assert.equal(sessionNote(transcript.join("\n")), "guard note\nte note\nafter a compaction");
});

test("the note may grow 10% over the base's, and with no base stays within the budget", () => {
  assert.deepEqual(noteVerdict(1100, 1000), { ok: true, limit: 1100 });
  assert.deepEqual(noteVerdict(1101, 1000), { ok: false, limit: 1100 });
  assert.equal(noteVerdict(NOTE_BUDGET).ok, true);
  assert.equal(noteVerdict(NOTE_BUDGET + 1).ok, false);
  assert.equal(noteVerdict(0).ok, false, "no note at all");
});

test("the stream gives the calls, their results, the reply and the cost", () => {
  const run = parseStream(
    [
      JSON.stringify({ type: "system", subtype: "init", session_id: "s1", slash_commands: ["empstack:statechart"], mcp_servers: [] }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "C:\\p\\skills\\empstack\\playbooks\\eval.md" } }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "text", is_error: false }] } }),
      JSON.stringify({ type: "result", result: "done", total_cost_usd: 0.002 }),
    ].join("\n"),
  );
  assert.equal(run.sessionId, "s1");
  assert.equal(run.cost, 0.002);
  assert.deepEqual(run.results.map((r) => [r.id, r.isError]), [["t1", false]]);
  assert.equal(trace(run), "Read: C:/p/skills/empstack/playbooks/eval.md\ntext: done");
  assert.equal(loadedBy({ skill: "empstack/playbooks/eval", request: "x" }, run), "Read skills/empstack/playbooks/eval.md");
  assert.equal(loadedBy({ skill: "statechart", request: "/empstack:statechart how?" }, run), "/empstack:statechart");
  assert.equal(loadedBy({ skill: "statechart", request: "how?" }, run), undefined);
  assert.equal(loadedBy({ skill: "domain-modeling/ADR-FORMAT", request: "/empstack:domain-modeling x" }, run), undefined);
});

test("follow lines name a skill folder or a file under skills/, and --skill picks by any part", () => {
  assert.equal(followFile("no-prose"), "skills/no-prose/SKILL.md");
  assert.equal(followFile("empstack/playbooks/eval"), "skills/empstack/playbooks/eval.md");
  const lines = [{ skill: "no-prose" }, { skill: "empstack/playbooks/eval" }, { skill: "domain-modeling/ADR-FORMAT" }];
  assert.deepEqual(pickFollow(lines, ["eval", "domain-modeling"], false).map((l) => l.skill), ["empstack/playbooks/eval", "domain-modeling/ADR-FORMAT"]);
  assert.equal(pickFollow(lines, [], true).length, 3);
  assert.deepEqual(pickFollow(lines, ["prose"], false), []);
});

test("every follow.jsonl line parses, names a file that exists and has a valid regex", () => {
  const text = readFileSync(new URL("routing/follow.jsonl", import.meta.url), "utf8");
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const l = JSON.parse(line);
    assert.ok(l.skill && l.request && l.expect, line);
    readFileSync(new URL(`../../plugin/${followFile(l.skill)}`, import.meta.url));
    new RegExp(l.expect, "im");
  }
});

test("the folder check reports only the entries that appeared", () => {
  assert.deepEqual(added(["a/", "a/x 1 2"], ["a/", "a/x 1 2", "a/__pycache__/"]), ["a/__pycache__/"]);
});

test("a live session does not inherit the cloud session's id", () => {
  process.env.CLAUDE_CODE_REMOTE_SESSION_ID = "session_parent";
  try {
    assert.equal(baseEnv("bin").CLAUDE_CODE_REMOTE_SESSION_ID, undefined);
  } finally {
    delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
  }
});

test("a session of these tools starts no import of earlier sessions, which would hold its scratch folder open after it", () => {
  assert.equal(baseEnv("bin").TE_HISTORY_IMPORT, "0");
});

test("the plugin folder check fails on a file that is gone, as on one that is new", () => {
  const before = ["a/", "a/x 1 2"];
  assert.deepEqual([before, ["a/"], [...before, "a/y 1 2"]].map((after) => checkFolder(before, after)[0]), [true, false, false]);
  assert.match(checkFolder(before, ["a/"])[1], /gone: a\/x 1 2/);
});
