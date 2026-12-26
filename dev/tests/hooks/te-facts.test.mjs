// What TokenEconomizer learns from finished sessions: no value someone typed, and nothing that has stopped being true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
from tokeneconomizer.plugin.adapter import LiveAdapter
q = json.load(sys.stdin)
d = EnvFactsDistiller("r", vocab=LiveAdapter(None, q["repo"]).env_vocabulary())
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
  "a token in an address's path": { calls: [["pytest", "pytest: command not found", true], [`uv run --index https://dl.example.com/${SECRET}/acme/simple pytest`, "3 passed"]], says: /`uv run --index https:\/\/dl\.example\.com\/… pytest …`/ },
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

test("an address with a token in its path, stored after that first cleaning, is taken out too", needsTe, () => {
  const box = lab();
  const host = oldRoot(box);
  box.start("s-new");
  const form = `uv run --index https://dl.example.com/${SECRET}/simple pytest`;
  const state = join(host, "mechanisms", "envfacts_state", "repo.json");
  const life = { key: "form", high: false, drift: true, state: "ACTIVE", confirms: [[0, []], [1, []], [2, []]], contradicts: [], fire_num: 4, fire_den: 4, promoted_at: 0, retired_at: null };
  const fact = { id: "form_repair:run_tests:pytest", family: "form_repair", params: { intent: "run_tests", a: "pytest", b_counts: { [form]: 3 }, b_fails: {} }, life };
  writeFileSync(state, JSON.stringify({ repo: "repo", now: 4, vocab: "generic", facts: { [fact.id]: fact }, forgotten: {} }));
  writeFileSync(join(host, "injection.json"), JSON.stringify({ rendered: `Facts:\n- \`${form}\`\n`, rendered_ids: [fact.id], masked: true }));
  writeFileSync(join(box.root, "masked.json"), JSON.stringify({ version: 1 }));
  box.start("s-next");
  assert.ok(!files(box.root).includes(SECRET), files(box.root));
  assert.match(readFileSync(state, "utf8"), /dl\.example\.com/);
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

test("an empty `git remote -v` teaches nothing, and a fact an earlier version made of one goes", needsPython, () => {
  const probes = [["git remote -v", ""], ["git branch -a", "* main"], ["git tag", ""]];
  assert.deepEqual(learn(times(6, probes)).last.facts, []);
  const old = { facts: { "empty_probe:vcs_refs": { id: "empty_probe:vcs_refs", family: "empty_probe", params: { kinds: { remote: 9 } }, life: { key: "empty_probe:vcs_refs", state: "ACTIVE" } } } };
  assert.deepEqual(inPython("import json, sys\nfrom tokeneconomizer.microskills.envfacts import clean_state\nprint(json.dumps(clean_state(json.load(sys.stdin))))", old).facts, {});
});

const BOUNDARY = "boundary:fetch_remote";
const refused = (host) => [`curl https://${host}/x`, REFUSED(host), true];
const reached = (host) => [`curl https://${host}/x`, "<html>ok</html>"];

test("a refused host is a fact only while it is refused, and says one try can tell", needsPython, () => {
  const offline = times(5, [refused("github.com")]);
  const { last } = learn(offline);
  assert.match(last.block, /github\.com.* were refused.*one try/);
  for (const [name, after] of Object.entries({
    "a fetch that works": [[reached("github.com")]],
    "a retry that works in the session it was refused in": [[refused("github.com"), reached("github.com")]],
    "sessions with no new refusal": times(6, [["ls", "a"]]),
  })) {
    const { last } = learn([...offline, ...after]);
    assert.deepEqual([last.block, last.facts], ["", []], name);
  }
});

test("one host that answers leaves the others refused", needsPython, () => {
  const { last } = learn([...times(5, [refused("a.example.com"), refused("b.example.com")]), [reached("a.example.com"), refused("b.example.com")]]);
  assert.match(last.block, /to b\.example\.com were/);
});

test("a git command that names no URL counts for the host of its remote, and gh for github.com", needsPython, () => {
  for (const [name, works] of Object.entries({
    "git push": ["git push origin main", "To https://github.com/o/r.git\n   1..2  main -> main"],
    "git pull": ["git pull", "Already up to date."],
    gh: ["gh pr list", "#1 a title"],
  })) {
    const repo = mkdtempSync(join(tmpdir(), "empstack-origin-"));
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(repo, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:o/r.git\n');
    assert.deepEqual(learn([...times(5, [refused("github.com")]), [works]], repo).last.facts, [], name);
  }
});

test("what a model is shown of a session has the repository's own path taken out, whatever its folders are called, and no key", needsPython, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-digest-"));
  const repo = join(dir, "checkout-1234567890-abcdefghij");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const calls = [[`cd ${repo} && npm run build`, `Exit code 2\n${repo}/src/a.ts: error TS2304: no name`, true], [`npm test --token ${SECRET} https://me:${SECRET}@example.com/x`, "ok"]];
  const digest = inPython('import json, sys\nfrom tokeneconomizer.microskills import distiller\nq = json.load(sys.stdin)\nprint(json.dumps(distiller.build_generic_digest("r", q["log"], "s")))', { log: shellLog(join(dir, "s.jsonl"), repo, calls) });
  assert.deepEqual(digest.failed_commands, [{ cmd: "npm run build", error: "src/a.ts: error TS2304: no name" }]);
  assert.equal(digest.check_commands[0], "npm run build");
  assert.ok(!JSON.stringify(digest).includes(SECRET), JSON.stringify(digest));
});

test("this machine and its own network are no host a fact tells of", needsPython, () => {
  const local = ["localhost:3000", "app.localhost", "127.0.0.1:8080", "0.0.0.0:80", "[::1]:5173", "10.1.2.3", "192.168.0.4", "172.20.0.2", "nas.local", "host.docker.internal", "db"];
  assert.deepEqual(learn(times(5, local.map(refused))).last.facts, []);
});

test("Python takes the envelope's claim that the hooks module takes, waits for one it holds and takes over one left behind", needsPython, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-claim-"));
  const claim = join(dir, "envelope.json.claim");
  const take = () => inPython("import json, os, sys\nfrom tokeneconomizer.plugin.store import Store\nd = json.load(sys.stdin)\nwith Store(d).locked('envelope', timeout=0.3) as got:\n    held = os.path.exists(os.path.join(d, 'envelope.json.claim'))\nprint(json.dumps([got, held]))", dir);
  assert.deepEqual([take(), existsSync(claim)], [[true, true], false]);
  writeFileSync(claim, "");
  assert.deepEqual([take(), existsSync(claim)], [[false, true], true]);
  const past = new Date(Date.now() - 20_000);
  utimesSync(claim, past, past);
  assert.deepEqual([take(), existsSync(claim)], [[true, true], false]);
});

test("a session file folded or without its log goes after 30 days, and one still to fold stays", needsPython, () => {
  const root = mkdtempSync(join(tmpdir(), "empstack-old-"));
  const host = join(root, "repos", "r-1", "claude");
  for (const dir of ["sessions", "judge"]) mkdirSync(join(host, dir), { recursive: true });
  const log = join(root, "log.jsonl");
  writeFileSync(log, "");
  const old = new Date(Date.now() - 31 * 86400e3);
  const put = (path, value, isOld) => {
    writeFileSync(join(host, path), JSON.stringify(value));
    if (isOld) utimesSync(join(host, path), old, old);
  };
  put("folded.json", { done: {}, fresh: {} });
  put("sessions/done.json", { transcript: log }, true);
  put("sessions/gone.json", { transcript: join(root, "no.jsonl") }, true);
  put("sessions/waiting.json", { transcript: log }, true);
  put("sessions/fresh.json", { transcript: log });
  put("judge/done.request.json", {}, true);
  put("judge/fresh.request.json", {});
  inPython("import json, sys\nfrom tokeneconomizer.plugin import cleanup\ncleanup.prune_sessions(json.load(sys.stdin))\nprint(0)", root);
  assert.deepEqual([readdirSync(join(host, "sessions")).sort(), readdirSync(join(host, "judge"))], [["fresh.json", "waiting.json"], ["fresh.request.json"]]);
});

test("the bytecode of a plugin version that is gone goes, and nothing else", needsPython, () => {
  const root = mkdtempSync(join(tmpdir(), "empstack-code-"));
  const versions = join(root, "cache", "empstack");
  for (const v of ["2", "3"]) mkdirSync(join(versions, v), { recursive: true });
  const kept = join(root, "pycache", versions.replace(/^[A-Za-z]:/, ""));
  for (const v of ["1", "2", "3"]) mkdirSync(join(kept, v, "te"), { recursive: true });
  const code = "import json, sys\nfrom tokeneconomizer.plugin import cleanup\nq = json.load(sys.stdin)\ncleanup.prune_bytecode(q['prefix'], q['plugin'])\nprint(0)";
  inPython(code, { prefix: join(root, "pycache"), plugin: join(versions, "3") });
  assert.deepEqual(readdirSync(kept).sort(), ["2", "3"]);
  assert.deepEqual(readdirSync(versions).sort(), ["2", "3"]);
});

// A token as a package index takes it, in the path of its address.
const INNER = "x7k2p9";

test("of an address only the host is kept, however it is written, and one of this machine stays whole", needsPython, () => {
  const hosts = (texts) => inPython("import json, sys\nfrom tokeneconomizer.microskills import distiller\nprint(json.dumps([distiller._hosts_alone(text) for text in json.load(sys.stdin)]))", texts);
  const told = [
    `https://$PYPI_HOST/${INNER}/simple`,
    `https://\${PYPI_HOST}/${INNER}/simple`,
    `https://nexus/${INNER}/`,
    `https://build.internal/${INNER}/x`,
    `http://10.0.0.1:80/${INNER}`,
    `https://dl.acme.example/\${ORG}/${INNER}/simple`,
    `https://dl.acme.example/a;${INNER}/b`,
    `https://dl.acme.example/<org>/${INNER}`,
    `{"dist":"https:\\/\\/dl.acme.example\\/${INNER}\\/x"}`,
    `index=https%3A%2F%2Fdl.acme.example%2F${INNER}%2Fsimple`,
    `//npm.acme.example/${INNER}/:always-auth=true`,
    `http://localhost.acme.example/${INNER}`,
  ];
  const kept = hosts(told);
  assert.deepEqual(kept.filter((text) => text.includes(INNER)), []);
  assert.deepEqual([kept[1], kept[8]], ["https://\${PYPI_HOST}/…", '{"dist":"https:\\/\\/dl.acme.example/…"}']);
  const whole = ["http://localhost:3000/a/b", "http://127.0.0.1:8080/x", "http://[::1]:3000/x", "file:///home/me/x.txt", "file://C:/me/x.txt", "src//lib/a.js", "// see lib/a.js", "bazel build //pkg/app:all", "git@github.com:acme/app.git", "https://dl.acme.example/."];
  assert.deepEqual(hosts(whole), whole);
  assert.deepEqual(hosts(["(see https://dl.acme.example/a/b), then https://a.example/x|sh"]), ["(see https://dl.acme.example/…), then https://a.example/…|sh"]);
});

// A stub proposer: the paid layer learns with no model call.
const PROPOSED = `
import json, os, sys
from tokeneconomizer.microskills.distiller import Distiller
from tokeneconomizer.microskills.observe import GENERIC
q = json.load(sys.stdin)
d = Distiller("repo", runner=lambda *a, **k: ("[]", {}), vocab=GENERIC)
d.update(q["log"], iid="s1", resolved=None)
d.save(q["dir"])
`;

test("what microskills=on keeps of a session's commands and outputs is masked, and goes when it is switched off", needsTe, () => {
  for (const off of ["microskills=envfacts", "enabled=false"]) {
    const box = lab({ microskills: "on" });
    box.start("s-new");
    const repos = join(box.root, "repos");
    const dir = join(repos, readdirSync(repos)[0], "claude", "mechanisms");
    const log = shellLog(join(box.dir, "s1.jsonl"), box.repo, [[`PAYMENTS_API_KEY=${SECRET} npm run deploy-blue https://dl.acme.example/${INNER}/x http://localhost:3000/health`, `token: ${SECRET}\nLooking in indexes: https://dl.acme.example/${INNER}/simple/\nshipped-to-blue`]]);
    inPython(PROPOSED + "print(1)", { log, dir });
    const state = join(dir, "manual_state", "repo.json");
    const kept = readFileSync(state, "utf8");
    assert.deepEqual(["deploy-blue", "shipped-to-blue", "dl.acme.example", "localhost:3000/health", SECRET, INNER].map((text) => kept.includes(text)), [true, true, true, true, false, false], kept);
    // As a version saved it that kept the path.
    const old = JSON.parse(kept.replaceAll("https://dl.acme.example/…", `https://dl.acme.example/${INNER}`));
    const cleaned = inPython("import json, sys\nfrom tokeneconomizer.microskills import distiller\nprint(json.dumps(distiller.clean_state(json.load(sys.stdin))))", { ...old, masked: true, facts: { f: { claim: `Install from https://dl.acme.example/${INNER}/simple.` } } });
    assert.deepEqual([JSON.stringify(cleaned).includes(INNER), cleaned.facts.f.claim, cleaned.window.length], [false, "Install from https://dl.acme.example/….", old.window.length]);
    assert.equal(box.run("upkeep", "--session", "s-new").status, 0);
    assert.equal(readFileSync(state, "utf8"), kept);
    assert.equal(box.run("config", "set", "--global", off).status, 0);
    assert.doesNotMatch(readFileSync(state, "utf8"), /blue/, off);
  }
});

test("what microskills=on keeps stays while only the environment switches it on", needsTe, () => {
  const box = lab({ microskills: "envfacts" });
  box.start("s-new");
  const repos = join(box.root, "repos");
  const dir = join(repos, readdirSync(repos)[0], "claude", "mechanisms");
  inPython(PROPOSED + "print(1)", { log: shellLog(join(box.dir, "s1.jsonl"), box.repo, [["npm run deploy-blue", "done"]]), dir });
  const isKept = () => readFileSync(join(dir, "manual_state", "repo.json"), "utf8").includes("deploy-blue");
  box.env.TE_MICROSKILLS = "on";
  assert.equal(box.run("upkeep", "--session", "s-new").status, 0);
  assert.equal(isKept(), true);
  delete box.env.TE_MICROSKILLS;
  assert.equal(box.run("upkeep", "--session", "s-new").status, 0);
  assert.equal(isKept(), false);
});

test("a killed fold's copy of the conversation goes at the next session start, a running fold's stays", needsTe, () => {
  const box = lab();
  const temp = join(box.dir, "tmp");
  const [killed, running, other] = ["te-fold-killed", "te-fold-running", "other"].map((name) => {
    const dir = join(temp, name);
    mkdirSync(join(dir, "run"), { recursive: true });
    writeFileSync(join(dir, "run", "transcript.jsonl"), "a whole conversation");
    return dir;
  });
  const old = Date.now() / 1000 - 2 * 3600;
  for (const dir of [killed, other]) utimesSync(dir, old, old);
  Object.assign(box.env, { TMPDIR: temp, TEMP: temp, TMP: temp });
  assert.equal(box.run("upkeep", "--session", "s-new").status, 0);
  assert.deepEqual([killed, running, other].map((dir) => existsSync(dir)), [false, true, true]);
});

// What becomes of a fact and a named feature the model proposes with `pattern`, after three sessions that ran `command`.
const PROPOSE = `
import json, sys, time
from tokeneconomizer.microskills.distiller import Distiller
from tokeneconomizer.microskills.observe import GENERIC
q = json.load(sys.stdin)
d = Distiller("r", vocab=GENERIC)
for i, log in enumerate(q["logs"]):
    d.update(log, iid=f"s{i}")
fact = lambda detector: {"id": "f", "claim": "c", "injection": "i", "cite": ["s0", "s1", "s2"], "detector": detector}
began = time.monotonic()
said = {name: [d._admit_extractor({"name": name, "kind": "out_regex", "pattern": p}), d._admit(dict(fact({"scope": "ran_checks", "confirm": p}), id=name))[1]] for name, p in q["patterns"].items()}
said["contradict"] = d._admit(dict(fact({"scope": "ran_checks", "confirm": "npm test", "contradict": "."}), id="contradict"))[1]
print(json.dumps({"said": said, "took": time.monotonic() - began}))
`;

test("a model's pattern that matches anything is no evidence, and one that would run for ever is stopped", needsPython, () => {
  const dir = mkdtempSync(join(tmpdir(), "empstack-propose-"));
  const logs = times(3, [["npm test", `${"a".repeat(60)}!\n3 passed`]]).map((calls, i) => shellLog(join(dir, `s${i}.jsonl`), dir, calls));
  const patterns = { any: ".", space: "\\s", empty: "x*", word: "(?i)[a-z]{3,}", long: "a".repeat(401), endless: "(a+)+$", real: "\\d+ passed" };
  const { said, took } = inPython(PROPOSE, { logs, patterns });
  const refused = [false, "grounding-fail(0/2)"];
  assert.deepEqual(said, { any: refused, space: refused, empty: refused, word: refused, long: refused, endless: refused, real: [true, "admitted"], contradict: "bad-regex" });
  assert.ok(took < 20, `${took} s`);
});
