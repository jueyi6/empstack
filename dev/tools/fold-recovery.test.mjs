import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bucketOf, filesOf, howRead, recoveries, sessionsOf, summarize } from "./fold-recovery.mjs";

const call = (id, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const copy = (id) => `C:/x/tool-results/empstack-fold-${id}.txt`;

test("a recovery is a later call whose input names a folded result's saved copy", () => {
  const folded = new Map([["t1", 5000], ["t2", 20000], ["t3", 2500]]);
  const lines = [
    call("t1", "Bash", { command: "npm test" }),
    call("t2", "Grep", { pattern: "x" }),
    call("t3", "mcp__a__b", {}),
    call("r1", "Bash", { command: `rg -n FAIL "${copy("t1")}"` }),
    call("r2", "Read", { file_path: copy("t2") }),
    call("r3", "Read", { file_path: copy("t2"), offset: 40, limit: 20 }),
    call("r4", "Bash", { command: 'rg -c "empstack-fold-" notes.txt' }),
  ];
  assert.deepEqual(recoveries(folded, lines), [
    { id: "t1", chars: 5000, tool: "Bash", calls: [{ id: "t1", by: "Bash", how: "partial" }] },
    { id: "t2", chars: 20000, tool: "Grep", calls: [{ id: "t2", by: "Read", how: "whole" }, { id: "t2", by: "Read", how: "partial" }] },
    { id: "t3", chars: 2500, tool: "mcp__a__b", calls: [] },
  ]);
});

test("only a bare cat or an unranged Read takes the whole copy", () => {
  assert.equal(howRead("Bash", { command: `cat "${copy("a")}"` }), "whole");
  assert.equal(howRead("Bash", { command: `cat "${copy("a")}" | head` }), "partial");
  assert.equal(howRead("Bash", { command: `sed -n 1,40p ${copy("a")}` }), "partial");
  assert.equal(howRead("Read", { file_path: copy("a") }), "whole");
  assert.equal(howRead("Read", { file_path: copy("a"), limit: 10 }), "partial");
});

test("sizes fall in the bucket at or below them", () => {
  assert.deepEqual([1999, 2000, 3999, 4000, 15999, 16000, 90000].map(bucketOf), ["<2k", "2-4k", "2-4k", "4-8k", "8-16k", "16k+", "16k+"]);
});

test("a subagent's transcript belongs to the session folder above its subagents folder", () => {
  const found = [
    { file: "/p/proj/s1.jsonl", project: "proj" },
    { file: "/p/proj/s1/subagents/agent-a.jsonl", project: "proj" },
    { file: "/p/proj/s2.jsonl", project: "proj" },
  ];
  assert.deepEqual(sessionsOf(found).map((s) => s.dir), ["/p/proj/s1", "/p/proj/s2"]);
});

test("the summary counts recovered folds once and every call by how it read", () => {
  const folds = [
    { chars: 3000, tool: "Bash", calls: [{ how: "partial" }, { how: "whole" }] },
    { chars: 3000, tool: "Bash", calls: [] },
    { chars: 30000, tool: "Grep", calls: [] },
  ];
  const s = summarize(folds);
  assert.deepEqual(s.all, { folds: 3, recovered: 1, partial: 1, whole: 1 });
  assert.deepEqual(s.bySize.get("2-4k"), { folds: 2, recovered: 1, partial: 1, whole: 1 });
  assert.deepEqual(s.byTool.get("Grep"), { folds: 1, recovered: 0, partial: 0, whole: 0 });
});

test("a copy's id is matched whole, so naming t10's copy is no recovery of t1", () => {
  const folded = new Map([["t1", 3000], ["t10", 3000]]);
  const [t1, t10] = recoveries(folded, [call("r", "Read", { file_path: copy("t10") })]);
  assert.deepEqual([t1.calls.length, t10.calls.length], [0, 1]);
});

test("a whole read may quote a path with spaces or carry flags that keep it whole", () => {
  const spaced = "C:/Users/John Smith/.claude/projects/p/s/tool-results/empstack-fold-a.txt";
  assert.equal(howRead("Bash", { command: `cat "${spaced}"` }), "whole");
  assert.equal(howRead("Bash", { command: `cat -n '${spaced}'` }), "whole");
  assert.equal(howRead("PowerShell", { command: `Get-Content -Raw "${spaced}"` }), "whole");
  assert.equal(howRead("Bash", { command: `cat "${spaced}" "${spaced}"` }), "partial");
});

test("a workflow subagent's transcript belongs to the session, not to its workflows folder", () => {
  const found = [{ file: "/p/proj/s1/subagents/workflows/wf1/agent-x.jsonl", project: "proj" }];
  assert.deepEqual(sessionsOf(found).map((s) => s.dir), ["/p/proj/s1"]);
});

test("a session is read whole, whatever part of it fell in the date window", () => {
  const base = mkdtempSync(join(tmpdir(), "fold-recovery-"));
  const put = (file) => (mkdirSync(join(base, file, ".."), { recursive: true }), writeFileSync(join(base, file), "{}\n"));
  put("s1.jsonl");
  put("s1/subagents/agent-a.jsonl");
  put("s1/subagents/workflows/wf/agent-b.jsonl");
  put("s1/tool-results/empstack-fold-x.txt");
  utimesSync(join(base, "s1.jsonl"), 0, 0);
  const files = filesOf(join(base, "s1")).map((f) => f.slice(base.length + 1).replace(/\\/g, "/")).sort();
  assert.deepEqual(files, ["s1.jsonl", "s1/subagents/agent-a.jsonl", "s1/subagents/workflows/wf/agent-b.jsonl"]);
  rmSync(base, { recursive: true, force: true });
});

test("a tool call written twice in a transcript is one recovery", () => {
  const read = call("r", "Read", { file_path: copy("t1") });
  assert.equal(recoveries(new Map([["t1", 3000]]), [read, read])[0].calls.length, 1);
});

test("a config folder named subagents does not merge every session into one", () => {
  const found = [
    { file: "/x/subagents/.claude/projects/proj/s1.jsonl", project: "proj" },
    { file: "/x/subagents/.claude/projects/proj/s1/subagents/agent-a.jsonl", project: "proj" },
    { file: "/x/subagents/.claude/projects/proj/s2.jsonl", project: "proj" },
  ];
  assert.deepEqual(sessionsOf(found).map((s) => s.dir), ["/x/subagents/.claude/projects/proj/s1", "/x/subagents/.claude/projects/proj/s2"]);
});
