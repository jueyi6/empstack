// The loop guard in plugin/hooks/lib/te against TokenEconomizer's Python on the same made-up calls: what both say of each command and
// output, and whole turns with their envelope, thresholds, judge and redirects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { toolCall } from "../../../plugin/hooks/lib/te/call.mjs";
import { limits, withTurn } from "../../../plugin/hooks/lib/te/envelope.mjs";
import * as patterns from "../../../plugin/hooks/lib/te/patterns.mjs";
import { matchesGlob, shellTokens, shellWords } from "../../../plugin/hooks/lib/te/py.mjs";
import { shellEditTargets, shellRevertTargets } from "../../../plugin/hooks/lib/te/shell-edits.mjs";
import { exitStatusCovers, fold, nudge, openTurn, runnerVerdict, statusOfTests, summary, workOf } from "../../../plugin/hooks/lib/te/turn.mjs";
import { inPython, needsPython, runPython } from "./python.mjs";

const path = (rel) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const tool = path("dev/tools/te-patterns.py");
const loopguard = (code, input) => inPython(`import json, sys\nfrom tokeneconomizer.loopguard import shell_edits, turn\n${code}`, input);

// Seeded, so a failure names the same case again.
function random(seed) {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
const pick = (r, from) => from[r(from.length)];

const RUNS = [
  "pytest -q", "python -m pytest tests/", "python3.12 -W error -m unittest", ".venv/bin/pytest", "C:\\repo\\.venv\\Scripts\\python.exe -m pytest", "py -3.12 -m pytest", "npm test", "npm -w web run test", "npm run test -- --watch=false",
  "pnpm --filter web test", "yarn workspace web test", "npx vitest run", "npx --yes jest", "go test ./...", "cargo nextest run", "mvn -q test -DskipTests", "mvn test", "./gradlew clean test", "./gradlew build -x test", "./gradlew :app:test",
  "make -j$(nproc) check", "make -C build test", "rake test", "ruby -Itest test/user_test.rb", "ruby -wc x.rb", "dotnet test --filter A=b", "hatch test -ps", "hatch test -- -s", "node --test", "uv run --extra test pytest", "sudo -u bob pytest",
  "FOO=1 timeout 60 npm test", "env -u X pytest", "rtk proxy pytest", "pytest --collect-only", "pytest --version", "coverage run --source=a -m pytest", "conda run -n ml pytest", "pixi run -n pytest", "bundle exec rspec", "ctest", "deno test", "PYTEST -q", "dotenv -e .env -- npx vitest",
  "uvx pytest -q", "uvx --from pytest==8 pytest tests", "uvx --with=x pytest@8.1", "uvx --from pytest ruff check", "pipx run pytest", "pipx run --spec pytest-cov pytest", "./gradlew testDebugUnitTest", "./gradlew :app:connectedDebugAndroidTest -m",
  "bazel test //...", "bazelisk test //a:b --nocache_test_results", "pytest --co -q", "pytest --setup-plan", "npx jest --listTests", "npx vitest list", "go test -list . ./...", "cargo test -- --list", "cargo nextest list", "cargo test --no-run", "dotnet test -t", "make -n test", "make --dry-run check",
  "npx playwright test --list", "ctest -N", "mvn test -Dmaven.test.skip=true", "npx mocha --dry-run", "bin/rails test", "vendor/bin/phpunit --list-tests", "rspec --dry-run", "deno test --no-run", "pytest -k list", "PYTEST --CO",
];
const WORK = [
  "python repro.py", "git status", "git diff --stat", "git checkout -- src/a.py", "git restore src/b.ts", "git -C sub restore c.py", "git checkout src/a.py", "git checkout main", "git checkout .", "git restore src/", "git checkout -- ./", "git reset --hard HEAD~1", "git reset", "git checkout", "git apply fix.patch", "sed -i 's/a/b/' src/a.py", "sed -i.bak -e s/a/b/ x.js y.js", "sed -n 1,5p a.py", "gsed -i s/a/b/ src/g.py", "gsed -n 1,5p a.py", "gsed -i.bak -e s/a/b/ g.js h.js", "perl -pi -e 's/a/b/' lib/m.rb",
  "perl -i.bak -pe 1 z.go", "cat > src/new.py", "echo hi >> notes.md", "echo hi > src/b.ts", "echo 2>&1 > out.rs", "tee src/c.py", "sudo tee -a conf.json", "cat a.py", "find . -name '*.py' -delete", "find . -name x", "grep -rn Error src", "cd web", "cd ../api/", "cd 'C:\\a b'", "pushd /srv/app", "cd -- ./web 2>/dev/null", "cd /mnt/C/r/../q", "cd ~/x", "cd -", "cd \"$ROOT/api\"", "ls -la", "true", "echo \"exit=$?\"",
  "printf 'a\\nb'", "exit 0", "python -c \"open('gen.py','w').write('x')\"", "python -c \"import pathlib; p = pathlib.Path('k.py'); p.write_text('1')\"", "python - <<'PY'\nfor f in ['a.py', 'b.py']:\n  open(f, 'a')\nPY", "cat > src/d.py <<EOF\nprint(1)\nEOF", "apply_patch <<'P'\n*** Begin Patch\n*** Update File: src/e.py\n*** End Patch\nP",
  "patch -p1 < x.diff", "rm -rf build", "set -o pipefail", "npm run build", "echo 'unclosed", "echo a#b", "echo a # b", "echo \"a 'b' \\\" c\"", "echo $(cat f)", "mkdir -p x\\ y", "docker compose up -d", "  ", "echo 한글 > 파일.py", "cp a.py /tmp/b.py; echo x > /tmp/c.py",
];
// Each with the files it writes.
const WRITES = [
  ["Set-Content -Path src\\a.py -Value 'x'", "a.py"],
  ["(Get-Content a.py) -replace 'a','b' | Set-Content -Encoding utf8 -NoNewline a.py", "a.py"],
  ["$p = 'src/b.ts'; (Get-Content $p -Raw).Replace('a', 'b') | Set-Content $p", "b.ts"],
  ["@'\nimport os  # don't run pytest\nprint(\"x\")\n'@ | Out-File -FilePath \"C:\\repo\\c.py\" -Encoding utf8", "c.py"],
  ["add-content -literalpath d.md 'more'", "d.md"],
  ["[System.IO.File]::WriteAllText(\"e.cs\", $text)", "e.cs"],
  ["$f = \"$PWD\\g.js\"; [IO.File]::WriteAllLines($f, $lines)", "g.js"],
  ["py -3 -c \"open('h.py', 'w').write('x')\"", "h.py"],
  ["& 'C:\\Python312\\python.exe' -c \"open('i.py', mode='w').write('x')\"", "i.py"],
  ["@'\nopen('j.py', 'a').write('x')\n'@ | python -", "j.py"],
  ["node -e \"require('fs').writeFileSync('k.js', 'x')\"", "k.js"],
  ["node - <<'JS'\nconst p = 'l.ts';\nfs.appendFileSync(p, 'x');\nfor (const f of ['m.js', 'n.js']) fs.writeFileSync(f, s)\nJS", "l.ts", "m.js", "n.js"],
  ["find src -name '*.py' -exec sed -i 's/a/b/' {} +", "(script)"],
  ["$p = 'src/a.py'\n$c = Get-Content $p -Raw\n$c = $c.Replace('a', 'b')\nSet-Content $p $c -NoNewline", "a.py"],
  ["f=$(git ls-files a.py)\nsed -i 's/a/b/' src/a.py", "a.py"],
  ["(cd x && ls); sed -i 's/a/b/' src/a.py", "a.py"],
  ["grep -rl foo src | xargs -0 perl -pi -e 's/a/b/'", "(script)"],
  ["Get-Content a.py | Out-File out.log"],
  ["Set-Content $env:TEMP\\x.py 'x'"],
  ["Set-Content 'C:\\Users\\u\\AppData\\Local\\Temp\\x.py' 'x'"],
  ["Set-Content $unknown 'x'"],
  ["Select-String -Path a.py -Pattern Set-Content"],
  ["node -e \"console.log(require('fs').readFileSync('a.js', 'utf8'))\""],
  ["py -3 -c \"print(open('a.py').read())\""],
  ["find . -name '*.py' -exec sed -n 1p {} +"],
  ["grep -rl foo src | xargs grep -i bar"],
];
WORK.push(...WRITES.map(([text]) => text));
// Test runs that pick files, folders or tests by name.
const PARTS = [
  "npx jest src/a.test.js -t 'reads a file'", "npx vitest run ./src/ --reporter=dot", "pytest tests/a/test_b.py::T::test_x -xvs", "pytest tests/a/x.py tests/a/y.py -k \"a or b\"", "pytest -m slow tests", "go test ./...", "go test ./a/b -run TestX -count=1", "go test -race ./a/...", "go test .", "bazel test //a/b:c",
  "bazel test //a/...", "cargo nextest run a_b -- --nocapture", "./gradlew test --tests=a.B", "mvn -q test -Dtest=ATest", "dotnet test --filter A=b x.csproj", "npm run test:unit -- src//a/ /", "npx mocha -g x --bail", "pytest a && npx jest b", "npx vitest --run --bail 1 src", "npx mocha --reporter dot test/a.js", "pytest -n auto --tb short -n 4 a", "ruby -Itest test/user_test.rb -n test_a", "go test -timeout 30s ./a", "npx mocha --bail test/1.js",
];
const JOINS = [" && ", " | ", " || ", "; ", "\n", " |& ", " & ", " 2>&1 | "];
const TAILS = ["", "", "", " 2>&1 | tail -20", " | head", " || true", "; echo $?", " > out.txt", " && git diff", "\n"];

function command(r) {
  let text = pick(r, r(2) ? RUNS : WORK);
  for (let n = r(3); n > 0; n--) text += pick(r, JOINS) + pick(r, r(3) ? WORK : RUNS);
  text += pick(r, TAILS);
  return r(12) ? text : `bash -lc '${text.replaceAll("'", "\"")}'`;
}

const LINES = [
  "Traceback (most recent call last):", "ValueError: bad value 12 at /tmp/x1", "ValueError: bad value 99 at /tmp/y2", "ſomeerror happened", "E   assert 1 == 2", "FAILED tests/test_a.py::test_x - assert 1 == 2", "AssertionError", "myError", "TypeError: x is not a function", "3 failing", "  2 passing (12ms)",
  "=== 3 failed, 2 passed in 1.20s ===", "=== 5 passed in 0.31s ===", "FAILED (failures=2)", "OK", "OK (skipped=1)", "# fail 2", "# fail 0", "not ok 3 - thing", "Tests:       1 failed, 3 passed, 4 total", "Tests:       4 passed, 4 total", " Tests  2 failed | 5 passed (7)", " Tests  7 passed (7)", "FAIL", "FAIL\tpkg/a\t0.01s", "--- FAIL: TestX (0.00s)",
  "ok  \tpkg/b\t0.02s", "ok  \tpkg/c\t(cached)", "test result: FAILED. 1 passed; 1 failed", "test result: ok. 4 passed", "Failed!  - Failed:     1, Passed:     2, Skipped:     0, Total:     3", "Passed!  - Failed:     0, Passed:     0, Skipped:     0, Total:     0", "Passed!  - Failed:     0, Passed:     5, Skipped:     0, Total:     5", "No test matches the given testcase filter `x`",
  "5 examples, 1 failure", "5 examples, 0 failures", "FAILURES!", "67% tests passed, 1 tests failed out of 3", "100% tests passed, 0 tests failed out of 3", "8 runs, 9 assertions, 1 failures, 0 errors, 0 skips", "8 tests, 9 assertions, 0 failures, 0 errors, 0 skips", "Tests run: 3, Failures: 1, Errors: 0", "BUILD FAILURE", "BUILD SUCCESS", "BUILD FAILED in 3s",
  "ERROR: failed to solve: exit code: 127", "psql:a.sql:3: ERROR:  relation \"users\" does not exist", "ERROR in ./src/a.js 3:0-25", "error during build:", "docker: Error response from daemon: Conflict.", "Cannot connect to the Docker daemon at unix:///x", "ERROR: pip's dependency resolver does not", "[INFO] BUILD FAILURE", "-- Configuring incomplete, errors occurred!", "webpack 5.90.0 compiled with 2 errors in 3 ms", "/my dir/b.rb:1:in `<main>': boom (A::B)\r", "[ERROR] COMPILATION ERROR : ", "FAILURE: Build failed with an exception.", "CMake Error at CMakeLists.txt:7 (find_package):", "npm error code ERESOLVE", "npm ERR! code E404",
  "curl: (7) Failed to connect to localhost port 3000", "  3:5  error  'x' is not defined  no-undef", "✖ 20 problems (20 errors, 0 warnings)", "✖ 3 problems (0 errors, 3 warnings)", "Exception in thread \"main\" java.lang.NullPointerException", "PHP Fatal error:  Uncaught Error: x", "a.rb:3:in 'foo': undefined method 'bar' for nil (NoMethodError)", "Found 19 errors in 19 files (checked 30 source files)", "20 tests completed, 19 failed", "Failed:     12, Passed:     2",
  "Exit code 2", "Process exited with code 1", "errors during collection", "0 failures", "12 errors in 3.2s", "1 error in 0.10s", "compiling…", "hello world", "", "\n\n", "  \n\t\r\n\n ", "\tindented", "warning: unused\r", "١٢ failures", "line separator Exception", "Uncaught Exception", "assertion", "1 FAILED", "3 failed",
  "Test run summary: Passed!\n  total: 5\n  failed: 0\n  succeeded: 5\n  skipped: 0", "Test run summary: Failed! - bin/a.dll\n  total: 5\n  failed: 1\n  succeeded: 4\n  skipped: 0", "Test run summary: Zero tests ran",
  "Executed 2 out of 2 tests: 2 tests pass.", "Executed 3 out of 3 tests: 1 fails locally.", "Executed 1 out of 4 tests: 2 tests pass, 1 fails to build and 1 was skipped.", "Executed 0 out of 2 tests: 2 tests pass.", "Executed 3 out of 3 tests: 2 tests pass and 1 fails remotely.",
];
const output = (r) => Array.from({ length: r(6) }, () => pick(r, LINES)).join(r(8) ? "\n" : "\r\n");

const cases = (n, make) => Array.from({ length: n }, (_, i) => make(random(i + 1)));

test("patterns.mjs is what te-patterns.py writes", needsPython, () => {
  const r = runPython([tool, "--check"]);
  assert.equal(r.status, 0, r.stderr);
});

test("each pattern matches what Python's matches, at the same place", needsPython, () => {
  const texts = [...RUNS, ...WORK, ...LINES, ...cases(1500, command), ...cases(1500, output)];
  const found = loopguard(
    `import importlib.util
spec = importlib.util.spec_from_file_location("tool", ${JSON.stringify(tool)})
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)
texts = json.load(sys.stdin)
def span(m, t):
    return [len(t[:m.start()].encode("utf-16-le")) // 2, m.group(0), *m.groups()] if m else None
print(json.dumps({name: [span((p.match if use == "match" else p.search)(t), t) for t in texts] for name, (p, use) in tool.PATTERNS.items()}))`,
    texts,
  );
  for (const [name, spans] of Object.entries(found))
    texts.forEach((text, i) => {
      const m = new RegExp(patterns[name]().source, "u").exec(text);
      assert.deepEqual(m && [m.index, ...Array.from(m, (g) => g ?? null)], spans[i], `${name} on ${JSON.stringify(text)}`);
    });
});

test("both read the same words, tokens, edits and test results out of a command and its output", needsPython, () => {
  const commands = [...RUNS, ...PARTS, ...WORK, ...cases(4000, command)];
  const outputs = [...LINES, ...cases(1500, output)];
  const found = loopguard(
    `import shlex
def words(c, split):
    try:
        return split(c)
    except ValueError:
        return None
d = json.load(sys.stdin)
print(json.dumps({"commands": [[words(c, shlex.split), words(c, shell_edits._tokens), shell_edits.shell_edit_targets(c), shell_edits.shell_revert_targets(c), turn.status_of_tests(c), turn.exit_status_covers(c), turn.work_of(c)] for c in d["commands"]],
  "outputs": [turn.runner_verdict(t) for t in d["outputs"]]}))`,
    { commands, outputs },
  );
  const attempt = (read) => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  commands.forEach((c, i) =>
    assert.deepEqual([attempt(() => [...shellWords(c)]), attempt(() => shellTokens(c)), shellEditTargets(c), shellRevertTargets(c), statusOfTests(c) ?? null, exitStatusCovers(c), Object.values(workOf(c))], found.commands[i], JSON.stringify(c)),
  );
  outputs.forEach((t, i) => assert.equal(runnerVerdict(t) ?? null, found.outputs[i], JSON.stringify(t)));
});

test("the files that PowerShell, py, node, find and xargs write count as edits", () => {
  assert.deepEqual(WRITES.map(([text]) => [text, ...shellEditTargets(text)]), WRITES);
});

test("a tool_roles glob matches the names Python's fnmatch matches", needsPython, () => {
  const text = (chars) => (r) => Array.from({ length: r(7) }, () => pick(r, chars)).join("");
  const pairs = [["a", "[z-a]"], ["]", "[]]"], ["a", "[!]a]"], ["[!]", "[!]"], ["mcp__serena__edit", "mcp__*__[a-f]*"], ...cases(6000, (r) => [text("abz]-!^")(r), text("abz*?[]]--!^\\")(r)])];
  const found = inPython("import fnmatch, json, sys\nprint(json.dumps([fnmatch.fnmatchcase(t, p) for t, p in json.load(sys.stdin)]))", pairs);
  pairs.forEach(([name, pattern], i) => assert.equal(matchesGlob(name, pattern), found[i], JSON.stringify([name, pattern])));
});

test("a long run of blank lines costs no more than its length", () => {
  const start = performance.now();
  assert.equal(runnerVerdict(`${" \n".repeat(100_000)}3 failing`), true);
  const ms = performance.now() - start;
  assert.ok(ms < 2000, `${ms} ms`);
});

// A session of one repository: turns of calls that mostly fail the same way, so nudges, judges and the envelope come into play.
const FILES = ["src/a.py", "C:\\repo\\src\\b.ts", "constructor", "__proto__", "lib/123", "src/d.py"];
function call(r, stuck) {
  const kind = r(10);
  if (kind < (stuck ? 4 : 2)) return { tool_name: pick(r, ["Edit", "Write", "MultiEdit", "mcp__serena__replace"]), tool_input: { file_path: pick(r, stuck ? FILES.slice(0, 3) : FILES) }, tool_response: r(2) ? { structuredPatch: [], output: "Error" } : "done" };
  if (kind === 4) return { tool_name: pick(r, ["Read", "Grep", "Glob", "Task", ""]), tool_input: { pattern: "Error x", file_path: "src/a.py" }, tool_response: r(2) ? { content: [{ type: "text", text: "ValueError here" }] } : [{ text: "x" }, "y"] };
  const input = { command: stuck && r(3) ? "python -m pytest -q" : command(r) };
  if (stuck ? r(4) : !r(3)) return { tool_name: "Bash", hook_event_name: "PostToolUseFailure", tool_input: input, error: `Exit code ${1 + r(2)}\n${stuck ? pick(r, ["ValueError: bad 1", "ValueError: bad 2", "E  assert a == b"]) : output(r)}` };
  return { tool_name: pick(r, ["Bash", "PowerShell"]), tool_input: input, tool_response: { stdout: output(r), stderr: pick(r, ["", "warn"]), interrupted: !r(9) } };
}
function session(r) {
  const stuck = r(3) > 0;
  return {
    level: pick(r, ["default", "aggressive", "conservative"]),
    pinned: pick(r, [{}, {}, { min_turns: 6, error_outputs: 2 }, { backstop_mult: 1.2, envelope_min_samples: 2 }, { judge_confidence: 0.5, gate_min_turns: 5, min_turns: 4, envelope_margin: 1.1 }]),
    samples: pick(r, [[], [4, 5, 6, 7, 20], Array.from({ length: 12 }, () => 1 + r(40))]),
    judge: pick(r, ["none", "never", "ask"]),
    verdicts: Array.from({ length: 12 }, () => pick(r, [null, { stuck: true, confidence: 0.9, reason: "same test", _nudge: " Try another file. " }, { stuck: true, confidence: 0.6, reason: "r" }, { stuck: false, confidence: 0.8, reason: "ok" }, { stuck: null, confidence: 0 }, "late"])),
    nudges: 1 + r(2),
    calls: Array.from({ length: 30 + r(40) }, () => call(r, stuck)),
  };
}

const ROLES = [["mcp__serena__*", "edit"]];
function play({ level, pinned, samples, judge: kind, verdicts, nudges, calls }) {
  const snaps = samples.map((n) => ({ turns: n, edit_churn: n % 5, distinct_edit_files: n % 4, error_outputs: n % 7, stagnation: (n % 5) / 9 }));
  const before = { resolved_turns: samples, resolved_snaps: snaps };
  const g = openTurn("k");
  const asked = [];
  let at = 0;
  const judge = kind === "none" ? undefined : {
    poll: (pending) => (kind === "ask" && pending && verdicts[Number(pending.id) % verdicts.length] !== "late" ? { verdict: verdicts[Number(pending.id) % verdicts.length] ?? undefined } : undefined),
    start: (_, digest) => (kind === "ask" ? `${asked.push(digest)}` : undefined),
  };
  const seen = calls.map((c) => {
    at += 40;
    const decided = fold(g, toolCall(c, ROLES), { limits: limits(before, level, pinned), judge, nudges, now: at });
    if (!decided) return null;
    return [decided.action, decided.reason, decided.action === "nudge" ? nudge(g) : null];
  });
  const closed = summary(g, true);
  const doc = closed.resolved_proxy ? withTurn(before, level, g) : { level, ...before };
  return { seen, g, closed, asked, doc, limits: limits(doc, level, pinned) };
}

const IN_PYTHON = `
from tokeneconomizer.loopguard import TurnGuard, load_envelope, record_turn, thresholds
from tokeneconomizer.plugin.hosts import ClaudeCode
from tokeneconomizer.trace import set_tool_roles
import time
set_tool_roles(["mcp__serena__*=edit"])
class Store:
    def __init__(self, doc): self.doc = doc
    def read(self, name): return self.doc
    def write(self, name, doc): self.doc = doc
    def locked(self, name):
        import contextlib
        return contextlib.nullcontext(True)
class Judge:
    def __init__(self, kind, verdicts): self.kind, self.verdicts, self.asked = kind, verdicts, []
    def poll(self, g):
        p = g.judge_pending
        if self.kind != "ask" or not p: return False, None
        v = self.verdicts[int(p["id"]) % len(self.verdicts)]
        return (False, None) if v == "late" else (True, v)
    def start(self, g, digest):
        if self.kind != "ask": return None
        self.asked.append(digest)
        return str(len(self.asked))
def play(s):
    snaps = [dict(turns=n, edit_churn=n % 5, distinct_edit_files=n % 4, error_outputs=n % 7, stagnation=(n % 5) / 9) for n in s["samples"]]
    store = Store({"resolved_turns": s["samples"], "resolved_snaps": snaps})
    g, judge, clock, seen = TurnGuard("k"), Judge(s["judge"], s["verdicts"]), [0], []
    turn.time = type("T", (), {"time": staticmethod(lambda: clock[0])})
    for c in s["calls"]:
        clock[0] += 40
        g = TurnGuard(data=json.loads(json.dumps(g.to_dict())))
        tracker = load_envelope(store, level=s["level"], overrides=s["pinned"])
        thr = thresholds(tracker, s["pinned"])
        thr = dict(thr, gate_over_envelope=False, gate_min_turns=max(thr["gate_min_turns"], thr["min_turns"]))
        d = g.fold(*ClaudeCode().tool_call(c), envelope=tracker.envelope, thr=thr, judge=None if s["judge"] == "none" else judge, nudge_budget=s["nudges"])
        text = None
        if d and d[0] == "nudge":
            text = g.nudge_body(tracker.envelope)
            g.after_nudge()
        seen.append([*d, text] if d else None)
    closed = g.summary(True)
    record_turn(store, g, level=s["level"], overrides=s["pinned"])
    tracker = load_envelope(store, level=s["level"], overrides=s["pinned"])
    thr = thresholds(tracker, s["pinned"])
    return {"seen": seen, "g": g.to_dict(), "closed": closed, "asked": judge.asked, "doc": store.doc, "envelope": tracker.envelope,
            "thr": dict(thr, gate_min_turns=max(thr["gate_min_turns"], thr["min_turns"]))}
print(json.dumps([play(s) for s in json.load(sys.stdin)]))`;

// Both name a failure by a short hash, each its own: what must agree is which failures share one.
function named(value) {
  const names = new Map();
  const text = JSON.stringify(value).replace(/(?<=err#|"|\/)[0-9a-f]{10}(?=\]|"|\/)/g, (name) => names.get(name) ?? names.set(name, `sig${names.size}`).get(name));
  return JSON.parse(text);
}

test("whole turns decide, redirect, ask the judge and learn as the Python does", needsPython, () => {
  const sessions = cases(400, session);
  const found = loopguard(IN_PYTHON, sessions);
  const reached = { nudge: 0, abort: 0, asked: 0, green: 0 };
  sessions.forEach((s, i) => {
    const mine = play(s);
    const { held, ...g } = found[i].g;
    assert.equal(held, null);
    const ours = { seen: mine.seen, g: mine.g, closed: mine.closed, asked: mine.asked, doc: mine.doc, envelope: mine.limits.envelope ?? null, thr: mine.limits.thr };
    assert.deepEqual(named(ours), named({ ...found[i], g }), `session ${i}`);
    for (const d of mine.seen) if (d) reached[d[0]]++;
    reached.asked += mine.asked.length;
    reached.green += Number(mine.closed.resolved_proxy);
  });
  for (const [what, n] of Object.entries(reached)) assert.ok(n > 20, `${what}: only ${n} of them came up`);
});
