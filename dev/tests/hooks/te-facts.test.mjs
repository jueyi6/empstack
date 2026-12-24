// What TokenEconomizer learns from finished sessions: no value someone typed, and nothing that has stopped being true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inPython, needsPython, needsTe, te } from "./python.mjs";
import { events, runGuard, writeTranscript } from "./run.mjs";

const SECRET = ["zq", "Kx81", "vault"].join("");
const REFUSED = (host) => `fatal: unable to access 'https://${host}/a/b.git/': Failed to connect to ${host} port 443: Connection refused`;

function lab(config) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-facts-"));
  const env = { EMPSTACK_STATE_DIR: join(dir, "state"), TOKENECONOMIZER_HOME: join(dir, "te"), CLAUDE_CONFIG_DIR: join(dir, "claude"), TE_FOLD_SYNC: "1" };
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(env.TOKENECONOMIZER_HOME);
  writeFileSync(join(env.TOKENECONOMIZER_HOME, "config.json"), JSON.stringify({ microskills: "envfacts", history_import: false, ...config }));
  const run = (...args) => {
    const all = { ...process.env, ...env };
    delete all.TE_DISABLE;
    const r = spawnSync("sh", [te, "--cwd", repo, "--host", "claude", ...args], { env: all, encoding: "utf8" });
    return { ...r, out: r.stdout + r.stderr };
  };
  const start = (id, extra) => {
    const r = runGuard({ ...events.SessionStart, source: "startup", session_id: id, cwd: repo, transcript_path: "", ...extra }, env);
    assert.equal(r.code, 0);
    return r.stdout;
  };
  return { dir, env, repo, root: env.TOKENECONOMIZER_HOME, run, start };
}

// A transcript of shell calls, each `[command, output, failed]`.
function shellLog(file, repo, calls) {
  const timestamp = new Date().toISOString();
  return writeTranscript(file, [
    { type: "user", promptId: "p1", uuid: "u1", cwd: repo, timestamp, message: { role: "user", content: "go" } },
    ...calls.flatMap(([command, output, failed], i) => [
      { type: "assistant", uuid: `a${i}`, cwd: repo, timestamp, message: { id: `m${i}`, role: "assistant", model: "claude-test", content: [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command } }], usage: { input_tokens: 10, output_tokens: 2 } } },
      { type: "user", uuid: `r${i}`, cwd: repo, timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: output, ...(failed && { is_error: true }) }] } },
    ]),
  ]);
}

const LEARN = `
import json, sys
from tokeneconomizer.microskills.envfacts import EnvFactsDistiller
from tokeneconomizer.microskills.observe import GENERIC
q = json.load(sys.stdin)
d = EnvFactsDistiller("r", vocab=GENERIC)
seen = []
for log in q["logs"]:
    d.render()
    d.update(log, root=q["repo"])
    seen.append({"block": d.render(), "facts": sorted(d.facts), "states": {k: f.state for k, f in d.facts.items()}})
d.save(q["dir"])
print(json.dumps(seen))
`;

// What the fact learner holds after each of `sessions`, and all it saved.
function learn(sessions, repo) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-learn-"));
  repo ??= join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  const logs = sessions.map((calls, i) => shellLog(join(dir, `s${i}.jsonl`), repo, calls));
  const seen = inPython(LEARN, { logs, repo, dir });
  return { seen, last: seen.at(-1), saved: files(join(dir, "envfacts_state")) };
}

const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => readFileSync(join(e.parentPath, e.name), "utf8")).join("\n");
const times = (n, value) => Array.from({ length: n }, () => value);

const ASKED = "RuntimeError: set the environment variable PAYMENTS_API_KEY";
const LEAKS = {
  "a variable set inline": { calls: [["python app.py", ASKED, true], [`PAYMENTS_API_KEY=${SECRET} python app.py`, "3 passed"]], says: /`PAYMENTS_API_KEY`/ },
  "a variable exported": { calls: [["npm test", ASKED, true], [`export PAYMENTS_API_KEY='${SECRET}' && npm test`, "3 passed"]], says: /`PAYMENTS_API_KEY`/ },
  "a login in a URL": { calls: [[`curl https://me:${SECRET}@api.example.com/x`, "curl: (7) Failed to connect to api.example.com port 443: Connection refused", true]] },
  "a launcher's option": { calls: [["pytest", "pytest: command not found", true], [`uv run --index=https://me:${SECRET}@pypi.example.com/simple pytest`, "3 passed"]] },
  "a launcher's option and its next word": { calls: [["pytest", "pytest: command not found", true], [`uv run --index https://me:${SECRET}@pypi.example.com/simple pytest`, "3 passed"]] },
};
for (const [name, { calls, says }] of Object.entries(LEAKS)) {
  test(`${name} is not kept in a learned fact`, needsPython, () => {
    const { last, saved } = learn(times(5, calls));
    assert.ok(!(saved + last.block).includes(SECRET), saved);
    if (says) assert.match(last.block, says);
  });
}

// A state root an earlier version wrote, with a value in every file that could hold one.
function oldRoot(box) {
  box.start("s-old");
  rmSync(join(box.root, "masked.json"), { force: true });
  const repos = join(box.root, "repos");
  const host = join(repos, readdirSync(repos)[0], "claude");
  const life = { key: "env_value:PAYMENTS_API_KEY", high: false, drift: true, state: "ACTIVE", confirms: [[0, []], [1, []], [2, []]], contradicts: [], fire_num: 4, fire_den: 4, promoted_at: 0, retired_at: null };
  const fact = { id: "env_value:PAYMENTS_API_KEY", family: "env_value", params: { var: "PAYMENTS_API_KEY", good: { [SECRET]: 3 }, bad: {} }, life };
  const write = (path, value) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  };
  const facts = { repo: "repo", now: 4, vocab: "generic", facts: { [fact.id]: fact }, forgotten: {} };
  const rendered = `Facts:\n- Set PAYMENTS_API_KEY=${SECRET}.\n`;
  write(join(host, "mechanisms", "envfacts_state", "repo.json"), facts);
  write(join(host, "premerge-1", "mechanisms", "envfacts_state", "repo.json"), facts);
  write(join(box.root, "merged", "old.1", "claude", "injection.json"), { rendered, rendered_ids: [fact.id] });
  write(join(host, "injection.json"), { rendered, rendered_ids: [fact.id], facts: { [fact.id]: { claim: rendered } } });
  write(join(host, "sessions", "s-past.json"), { session_id: "s-past", folded: true, injected_text: rendered, turn: { st: { recent: [`  1: $ curl -H "X-Key: ${SECRET}" x`] } } });
  write(join(host, "judge", "s-past.json"), { log: `$ PAYMENTS_API_KEY=${SECRET} npm test` });
  return host;
}

test("values an earlier version stored are taken out of every state file once, also with TokenEconomizer switched off", needsTe, () => {
  for (const config of [{}, { enabled: false }]) {
    const box = lab();
    oldRoot(box);
    writeFileSync(join(box.root, "config.json"), JSON.stringify({ history_import: false, ...config }));
    assert.ok(files(box.root).includes(SECRET));
    box.start("s-new");
    assert.ok(!files(box.root).includes(SECRET), files(box.root));
    const cleaned = files(join(box.root, "repos"));
    assert.equal(box.run("upkeep", "--session", "s-new").status, 0);
    if (config.enabled === false) assert.equal(files(join(box.root, "repos")), cleaned);
  }
});

test("a block an earlier version rendered is given to no session", needsTe, () => {
  const box = lab();
  const host = oldRoot(box);
  assert.ok(!box.start("s-new").includes(SECRET));
  assert.ok(!files(join(host, "sessions")).split("\n").some((text) => text.includes('"s-new"') && text.includes(SECRET)));
});

test("a session an earlier version began loses its values when it goes on", needsTe, () => {
  const box = lab();
  const host = oldRoot(box);
  box.start("s-past", { source: "resume" });
  assert.ok(!readFileSync(join(host, "sessions", "s-past.json"), "utf8").includes(SECRET));
});

test("forgetting a fact leaves none of it but its id", needsTe, () => {
  const box = lab();
  const host = oldRoot(box);
  const r = box.run("microskills", "forget", "env_value:PAYMENTS_API_KEY");
  assert.equal(r.status, 0, r.out);
  const state = readFileSync(join(host, "mechanisms", "envfacts_state", "repo.json"), "utf8");
  assert.deepEqual([state.includes(SECRET), Object.keys(JSON.parse(state).facts), Object.keys(JSON.parse(state).forgotten)], [false, [], ["env_value:PAYMENTS_API_KEY"]]);
  assert.ok(!readFileSync(join(host, "injection.json"), "utf8").includes(SECRET));
});
