// `te judge`, the loop guard's background job, against a fake claude first on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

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
