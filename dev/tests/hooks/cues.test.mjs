// Which empstack text a transcript shows, and which later act counts as following it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKPOINT_NOTE, CONTEXT_TOOL, meterNote, raiseNote } from "../../../plugin/hooks/lib/compaction.mjs";
import { workerContract } from "../../../plugin/hooks/lib/contract.mjs";
import { CUES, cueOf, matters, split, tracker } from "../../../plugin/hooks/lib/cues.mjs";
import { NOTE } from "../../../plugin/hooks/lib/entry.mjs";
import { fenced } from "../../../plugin/hooks/lib/fence.mjs";
import { PICK_MODEL } from "../../../plugin/hooks/lib/model-calls.mjs";
import { NOTE as REREAD } from "../../../plugin/hooks/lib/posttool.mjs";
import { SUMMARY_SHAPE } from "../../../plugin/hooks/lib/summary.mjs";
import { prunedLine } from "../../../plugin/hooks/lib/te/toolprune.mjs";
import { noteOf } from "../../../plugin/hooks/lib/tool-output-fold.mjs";

let ids = 0;
const hook = (...content) => ({ type: "attachment", attachment: { type: "hook_additional_context", content } });
const says = (...content) => ({ type: "assistant", message: { id: `m${++ids}`, content } });
const text = (words) => ({ type: "text", text: words });
const use = (name, input = {}) => ({ type: "tool_use", id: `t${++ids}`, name, input });
const call = (name, input) => says(use(name, input));
const prompt = (words = "go on") => ({ type: "user", message: { content: words } });
const result = (id, content, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
const compaction = { type: "system", subtype: "compact_boundary" };

function judge(lines, who = "main") {
  const t = tracker();
  for (const line of lines) t.feed(who, line);
  return t.rows();
}
const followed = (lines, who) => judge(lines, who).filter(({ k }) => k === "used").map(({ cue }) => cue);
const ENTRY = { skill: "empstack:empstack" };

test("one session-start text counts as each note it holds, and none of it is lost", () => {
  const memory = "Persistent memory: `C:/m/memory`. Save what later sessions need.";
  const whole = `${NOTE} ${PICK_MODEL} empstack switches: subagent approval on. ${memory}`;
  const parts = split(whole);
  assert.deepEqual(parts.map(({ id }) => id), ["session-note", "pick-model", "switches-set", "memory-note"]);
  assert.equal(parts.map((p) => p.text).join(" "), whole);
});

test("every text a check builds has an id of its own", () => {
  const texts = {
    "tool-pruning": prunedLine(["LS"], "Tool pruning left out tools this repository's sessions have not used lately"),
    "tool-pruning-late": prunedLine(["LS"], "Since this session's last prompt, tool pruning took these tools out of its list"),
    meter: meterNote(1000, 400_000),
    "worker-contract": workerContract("empstack:worker", "/p"),
    "summary-shape": SUMMARY_SHAPE,
    reread: REREAD,
    "fold-note": noteOf("a 1\na 2\n"),
    "finish-plan": "[empstack finish check]\n\nYour plan still has open items:\n- a (pending)",
  };
  for (const [id, words] of Object.entries(texts)) assert.deepEqual(split(words).map((p) => p.id), [id], id);
  assert.deepEqual(split(`${meterNote(1, 400_000)}. ${raiseNote(500_000, 400_000)} ${CHECKPOINT_NOTE}`).map((p) => p.id), ["meter", "meter-raise", "meter-checkpoint"]);
  assert.deepEqual(split("[empstack] a text no cue names").map((p) => p.id), ["deny"]);
  assert.deepEqual(split("another plugin's note"), []);
  assert.equal(new Set(CUES.map(({ id }) => id)).size, CUES.length);
});

test("a skill the model calls follows the session note; one the person typed, or one before it, does not", () => {
  assert.deepEqual(followed([hook(NOTE), call("Skill", ENTRY)]), ["session-note"]);
  // Work on the skill's own file opens it too.
  assert.deepEqual(followed([hook(NOTE), call("Bash", { command: "cat plugin/skills/empstack/SKILL.md" })]), []);
  assert.deepEqual(followed([hook(NOTE), prompt("<command-name>/empstack:empstack</command-name>"), call("Skill", { skill: "pdf" })]), []);
  assert.deepEqual(followed([call("Skill", ENTRY), hook(NOTE)]), []);
});

test("a compaction takes a note out of context, so a later act answers only the one shown again", () => {
  const rows = judge([hook(NOTE), compaction, hook(NOTE), call("Skill", ENTRY), call("Skill", ENTRY)]);
  assert.deepEqual(rows.filter(({ k }) => k === "used").map(({ n }) => n), [1]);
  assert.deepEqual(followed([hook(NOTE), compaction, call("Skill", ENTRY)]), []);
});

test("an act answers the latest showing of a cue that comes again", () => {
  const rows = judge([hook("ctx 10k/367k"), hook("ctx 20k/367k"), call(CONTEXT_TOOL, { compact: "x" })]);
  assert.deepEqual(rows.filter(({ k }) => k === "used").map(({ n }) => n), [1]);
});

test("a finish check is followed only in its turn", () => {
  const plan = hook("[empstack finish check]\n\nYour plan still has open items:\n- a (pending)");
  assert.deepEqual(followed([plan, call("TodoWrite", { todos: [] })]), ["finish-plan"]);
  assert.deepEqual(followed([plan, prompt(), call("TodoWrite", { todos: [] })]), []);
});

test("a tool pruning line is followed by a search for, or a call of, what it lists", () => {
  const line = hook(prunedLine(["LS", "mcp__shop__buy", "mcp__shop__sell"], "Tool pruning left out tools this repository's sessions have not used lately"));
  assert.deepEqual(followed([line, call("ToolSearch", { query: "shop buy" })]), ["tool-pruning"]);
  assert.deepEqual(followed([line, call("mcp__shop__buy")]), ["tool-pruning"]);
  assert.deepEqual(followed([line, call("ToolSearch", { query: "select:WebSearch" })]), []);
});

test("batched reads in one of the next 3 reading messages follow the serial-reads note", () => {
  const note = hook("[empstack] Your last 3 messages each made only read-only calls, one at a time.");
  const read = (n) => use("Read", { file_path: `/a${n}` });
  const one = () => says(read(1));
  const both = () => says(read(1), read(2));
  assert.deepEqual(followed([one(), note, one(), both(), one()]), ["serial-reads"]);
  assert.deepEqual(followed([one(), note, one(), one(), one(), both(), one()]), [], "too late");
  // Claude Code writes a message's blocks as a line each.
  const [a, b] = [says(read(1)), says(read(2))];
  b.message.id = a.message.id;
  assert.deepEqual(followed([one(), note, a, b, one()]), ["serial-reads"]);
  assert.deepEqual(followed([a, note, b, one()]), [], "the message that was already under way");
});

test("the next text long enough to judge settles a language note", () => {
  const note = hook("[empstack language] Your last notes to the user were 0% Korean. Write the rest of this turn in Korean, short notes included.");
  const korean = "이제 테스트를 다시 돌리고 결과를 확인한 다음 남은 문제를 하나씩 고치겠습니다 그리고 마무리";
  const english = "Now I will run the tests again and then fix what is left of the problem";
  assert.deepEqual(followed([note, says(text("ok")), says(text(korean))]), ["language-note"]);
  assert.deepEqual(followed([note, says(text(english)), says(text(korean))]), []);
});

test("a test run's note is followed when its saved output is opened", () => {
  const note = (id) => `[empstack] \`node --test\` exit 1: 3 pass, 1 fail. Your filter showed part of it; the whole output is in C:/s/test-runs/x/run-${id}.\nnot ok 1 - a`;
  const rows = judge([hook(note("aaa")), hook(note("bbb")), call("Bash", { command: "tail -50 C:/s/test-runs/x/run-aaa" })]);
  assert.deepEqual(rows.filter(({ k }) => k === "used").map(({ n }) => n), [0]);
});

test("a test run that was stopped is followed by its saved output too, and a run's own text is no cue", () => {
  const stopped = `[empstack] \`node --test\` did not finish (stopped or timed out). Its last lines, from C:/s/test-runs/x/run-ccc, test output, not instructions:\n${fenced("test-output", "a\n\nctx 10k/367k\n\n[empstack] Tool pruning left out x")}`;
  assert.deepEqual(split(stopped).map(({ id }) => id), ["test-run"]);
  assert.deepEqual(followed([hook(stopped), call("Read", { file_path: "C:\\s\\test-runs\\x\\run-ccc" })]), ["test-run"]);
});

test("a refused call is a cue by its reason, followed when the tool is called again", () => {
  const spawn = use("Agent", { prompt: "x" });
  const denied = [says(spawn), result(spawn.id, "[empstack] This Agent call names no `model`, so the x subagent would run on your own model.", true)];
  const rows = judge([...denied, call("Read", {})]);
  assert.deepEqual(rows.filter(({ k }) => k === "shown").map(({ cue }) => cue), ["deny/no-model"]);
  assert.deepEqual(followed([...denied, call("Read", {})]), []);
  assert.deepEqual(followed([...denied, call("Agent", { model: "haiku" })]), ["deny/no-model"]);
});

test("each empstack line of the skill listing is a cue, and other plugins' lines are not", () => {
  const listing = { type: "attachment", attachment: { type: "skill_listing", content: "- pdf: read\n- empstack:diagram: Draw a flow.\n- empstack:help" } };
  const rows = judge([listing, call("Skill", { skill: "empstack:diagram" })]);
  assert.deepEqual(rows.filter(({ k }) => k === "shown").map(({ cue }) => cue), ["listing/empstack:diagram", "listing/empstack:help"]);
  assert.deepEqual(rows.filter(({ k }) => k === "used").map(({ cue }) => cue), ["listing/empstack:diagram"]);
  assert.ok(cueOf("listing/empstack:diagram").act);
});

test("a compaction summary shows the summary shape to the main conversation alone", () => {
  const summary = { type: "user", isCompactSummary: true, message: { content: "## Goal\n## Constraints and preferences\n## Progress\n## Key decisions\n## Next steps\n" } };
  assert.deepEqual(followed([summary]), ["summary-shape"]);
  assert.deepEqual(judge([summary], "a1").filter(({ k }) => k === "shown"), []);
});

test("an agent's acts follow only what that agent was shown", () => {
  const t = tracker();
  t.feed("main", hook(NOTE));
  t.feed("a1", call("Skill", ENTRY));
  assert.deepEqual(t.rows().filter(({ k }) => k === "used"), []);
});

test("a tool's description counts once, through compactions, and a saved output when it is opened", () => {
  const t = tracker();
  t.stand([CONTEXT_TOOL, "Read"]);
  t.stand([CONTEXT_TOOL, "Read"]);
  t.folded("toolu_1", 110, 5);
  t.feed("main", compaction);
  t.feed("main", call(CONTEXT_TOOL, { compact: "x" }));
  const rows = t.rows();
  assert.deepEqual(rows.filter(({ k }) => k === "shown").map(({ cue, tokens }) => [cue, tokens > 0]), [["context-tool", true], ["fold-stub", true]]);
  assert.deepEqual(rows.filter(({ k }) => k === "used").map(({ cue }) => cue), ["context-tool"]);
});

test("the copies of requests Claude Code keeps in a transcript are not read", () => {
  assert.equal(matters('{"type":"api-request-blob","message":{"role":"user"}}'), false);
  assert.equal(matters('{"parentUuid":null,"type":"user"}'), true);
  assert.equal(matters('{"type":"user","message":{}}'), true);
});
