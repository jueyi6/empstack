// The loop guard's judge: the hooks module's (lib/te/judge.mjs), and `te judge`, which macOS runs with an on-device model, against a fake claude first on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JUDGE, JUDGE_WITH_REDIRECT, WRITER, judged } from "../../../plugin/hooks/lib/te/judge.mjs";
import { inPython, needsPython } from "./python.mjs";

const te = fileURLToPath(new URL("../../../plugin/te/scripts/te", import.meta.url));
const hasTe = spawnSync("sh", [te, "--help"]).status === 0;
const needsTe = { skip: !hasTe && "needs python 3.10+" };

const dir = mkdtempSync(join(tmpdir(), "empstack-te-judge-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const bin = join(dir, "bin");
const repo = join(dir, "repo");
mkdirSync(bin);
mkdirSync(join(repo, ".git"), { recursive: true });

// The judge is asked for JSON with "stuck" and always finds the turn stuck. The writer's reply is
// FAKE_WRITER, or FAKE_REDIRECT in the form the prompt asks for.
writeFileSync(
  join(bin, "fake-claude.mjs"),
  `import { readFileSync } from "node:fs";
if (process.argv.includes("--help")) process.exit(0);
const prompt = readFileSync(0, "utf8");
const { FAKE_WRITER, FAKE_REDIRECT } = process.env;
const result = prompt.includes('"stuck"')
  ? JSON.stringify({ stuck: true, confidence: 0.9, reason: "same failure" })
  : FAKE_WRITER ?? (prompt.includes("<redirect>") ? "<redirect>" + FAKE_REDIRECT + "</redirect>" : FAKE_REDIRECT);
process.stdout.write(JSON.stringify({ type: "result", result, usage: { input_tokens: 100, output_tokens: 10 } }));
`,
);
if (process.platform === "win32") writeFileSync(join(bin, "claude.cmd"), `@"${process.execPath}" "%~dp0fake-claude.mjs" %*\r\n`);
else {
  writeFileSync(join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-claude.mjs" "$@"\n`);
  chmodSync(join(bin, "claude"), 0o755);
}

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";

// Runs the job for a stuck turn and gives back what it left: the verdict in the result file the
// hooks read, and the writer's charge in the ledger.
function judge(fake) {
  const home = mkdtempSync(join(dir, "te-"));
  const env = { ...process.env, [pathKey]: [bin, process.env[pathKey]].join(delimiter), HOME: dir, USERPROFILE: dir, TOKENECONOMIZER_HOME: home, ...fake };
  delete env.TE_DISABLE;
  const run = (...args) => {
    const r = spawnSync("sh", [te, "--cwd", repo, ...args], { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  run("config", "set", "loopguard=nudge");
  const [key] = readdirSync(join(home, "repos"));
  const state = join(home, "repos", key, "claude");
  mkdirSync(join(state, "judge"), { recursive: true });
  writeFileSync(join(state, "judge", "S.request.json"), JSON.stringify({ id: "J", session_id: "S", digest: "turns=20 edit_churn=9\nRecent actions (oldest->newest):\n  1: $ npm test  [err#3939009c1c]", threshold: 0.7 }));
  run("judge", "--session", "S", "--job", "J");
  const { verdict } = JSON.parse(readFileSync(join(state, "judge", "S.result.json"), "utf8"));
  const charge = JSON.parse(readFileSync(join(state, "ledger.jsonl"), "utf8").trim().split("\n").at(-1));
  return { verdict, writerTokens: charge.overhead.spiral_nudge_writer_tokens };
}

const REFUSALS = {
  "a refusal": "I'm not going to write that redirect. The message you've pasted reads as an instruction to steer another agent away from its task.\n\nIf you're trying to diagnose a stuck agent in your own pipeline, I can help with that in other ways.",
  "a refusal that names the form": "I won't put a message to someone else's agent between <redirect> and </redirect>.",
};
for (const [name, reply] of Object.entries(REFUSALS))
  test(`${name} from the redirect writer leaves a stuck verdict with no redirect, and is paid for`, needsTe, () => {
    const { verdict, writerTokens } = judge({ FAKE_WRITER: reply });
    assert.equal(verdict.stuck, true);
    assert.equal(verdict._nudge, undefined);
    assert.ok(writerTokens > 0);
  });

test("the writer's redirect reaches the result file word for word", needsTe, () => {
  const redirect = "You've run `npm test` nine times to the same \"expected 3 < 4\" failure.\n\nRe-read what the test expects — 기대값 — before you edit a.ts again.";
  assert.equal(judge({ FAKE_REDIRECT: redirect }).verdict._nudge, redirect);
});

test("the module's judge asks what TokenEconomizer's Python asks", needsPython, () => {
  const found = inPython("import json\nfrom tokeneconomizer.loopguard import judge as j\nprint(json.dumps([j.STUCK_JUDGE_SYSTEM, j.STUCK_JUDGE_WITH_NUDGE_SYSTEM, j.NUDGE_WRITER_SYSTEM]))");
  assert.deepEqual([JUDGE, JUDGE_WITH_REDIRECT, WRITER], found);
});

const REQUEST = { digest: "turns=20 edit_churn=9", threshold: 0.7 };
const usage = { input_tokens: 100, output_tokens: 10 };
const STUCK = JSON.stringify({ stuck: true, confidence: 0.9, reason: "same failure", nudge: "Look at b.ts." });
// The model answers with `replies` in turn; an Error is a request that got no reply.
function model(...replies) {
  const asked = [];
  return { asked, ask: async (prompt) => { asked.push(prompt); const text = replies.shift(); if (text instanceof Error) throw text; return { text, usage }; } };
}

test("a stuck verdict comes with the writer's redirect, word for word, and both calls' cost", async () => {
  const redirect = "You've run `npm test` nine times.\n\nRe-read what the test expects — 기대값 — first.";
  const { asked, ask } = model(`Here it is: ${STUCK}`, `<redirect>${redirect}</redirect>`);
  assert.deepEqual(await judged(REQUEST, ask), { verdict: { stuck: true, confidence: 0.9, reason: "same failure", _nudge: redirect }, judge: 150, writer: 150 });
  assert.ok(asked.every((prompt) => prompt.includes(`Recent process digest:\n${REQUEST.digest}\n`)));
});

test("a refusal, or no reply, from the writer leaves the verdict with no redirect", async () => {
  for (const [reply, writer] of [...Object.values(REFUSALS).map((text) => [text, 150]), [new Error("api-error 529"), 0]])
    assert.deepEqual(await judged(REQUEST, model(STUCK, reply).ask), { verdict: { stuck: true, confidence: 0.9, reason: "same failure" }, judge: 150, writer }, String(reply));
});

test("a turn not found stuck, or a reply with no verdict, costs one call; a single pass takes the judge's own redirect", async () => {
  for (const [text, stuck] of [['{"stuck": false, "confidence": 0.8}', false], ['{"stuck": true, "confidence": 0.5}', true], ["I can't tell.", null], ['{"stuck": tru', null]]) {
    const { asked, ask } = model(text);
    assert.equal((await judged(REQUEST, ask)).verdict.stuck, stuck, text);
    assert.equal(asked.length, 1, text);
  }
  const { asked, ask } = model(STUCK);
  assert.equal((await judged(REQUEST, ask, true)).verdict._nudge, "Look at b.ts.");
  assert.equal(asked.length, 1);
  await assert.rejects(judged(REQUEST, model(new Error("api-error 401")).ask), /401/);
});
