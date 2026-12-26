// Fixes in the JavaScript port of TokenEconomizer (plugin/hooks/lib/te/), each against the Python it ports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolCall } from "../../../plugin/hooks/lib/te/call.mjs";
import { config } from "../../../plugin/hooks/lib/te/config.mjs";
import { limits } from "../../../plugin/hooks/lib/te/envelope.mjs";
import { matchesGlob } from "../../../plugin/hooks/lib/te/py.mjs";
import { fold, openTurn } from "../../../plugin/hooks/lib/te/turn.mjs";
import { inPython, needsPython } from "./python.mjs";

// A judge job is two model calls in a row, the verdict and then the redirect, each up to sidecall.TIMEOUT_S = 180.
test("a judge job inside its two 180 s calls is waited for, since asking again pays for the same verdict twice", () => {
  for (const [age, asks] of [[350, 0], [450, 1]]) {
    const g = openTurn("k");
    g.st.turns = 30;
    g.st.repeated_fail_sigs = 4;
    g.st.error_outputs = 6;
    g.judge_pending = { id: "J", since: 1000, segment: 0 };
    let asked = 0;
    const judge = { poll: () => undefined, start: () => (asked++, "J2") };
    fold(g, toolCall({ tool_name: "Bash", tool_input: { command: "npm test" }, error: "Exit code 1\nFAIL" }, []), { limits: limits({}, "default", {}), judge, now: 1000 + age });
    assert.equal(asked, asks, `a verdict ${age} s old`);
  }
});

// Python's float() and int() read more than a digit run: a sign, `_` between digits, any script's digits, an exponent, inf and nan.
const NUMBERS = [
  "2", "2.0", "2.", ".5", "+3", "-3", " 4 ", "\t4\n", "1e1", "1E1", "1e+1", "1e-1", "1_0", "1__0", "_1", "1_", "1_0.5", "1.5_5", "1e1_0", "0x10", "0b1", "1,5", "1 0", "",
  "\u0661\u0660", "\u0663", "\uff11\uff10", "\u0967\u0968.\u0969", "\u00b2", "\u2155", "nan", "inf", "-inf", "Infinity", "1e999", "1e-999", "007", "0.0", "1.0e0", "1e", ".e1", "5\u00a0", "\u20035",
  2, 2.5, 0, 1e21, true, false, null, [3], { a: 1 },
];

test("a setting's number is read as TokenEconomizer's Python reads it", needsPython, () => {
  const cases = NUMBERS.flatMap((v) => [{ loopguard_nudges: v }, { loopguard_thresholds: { min_turns: v, stagnation: v, envelope_margin: v, judge_confidence: v } }, { "loopguard.edit_churn": v, "spiral.backstop_mult": v }]);
  const found = inPython(
    `import json, sys, tempfile, os
from tokeneconomizer.plugin.config import load_config
out = []
with tempfile.TemporaryDirectory() as d:
    for doc in json.load(sys.stdin):
        with open(os.path.join(d, "config.json"), "w") as fh: json.dump(doc, fh)
        c = load_config(d, d, {})
        out.append({"loopguard_nudges": c.loopguard_nudges, "loopguard_thresholds": c.loopguard_thresholds})
print(json.dumps(out))`,
    cases,
  );
  cases.forEach((c, i) => {
    const { loopguard_nudges, loopguard_thresholds } = config(c, undefined, {});
    assert.deepEqual({ loopguard_nudges, loopguard_thresholds }, found[i], JSON.stringify(c));
  });
});

test("a glob of many stars that cannot match answers at once, as Python's fnmatch does", () => {
  const start = performance.now();
  assert.equal(matchesGlob("a".repeat(30), "*a".repeat(10) + "*b"), false);
  assert.equal(matchesGlob("a".repeat(30) + "b", "*a".repeat(10) + "*b"), true);
  assert.equal(matchesGlob("ab".repeat(20), "*a*a*a*a*a*a*a*a*a*a*a*a*c"), false);
  const took = performance.now() - start;
  assert.ok(took < 500, `${Math.round(took)} ms`);
});

test("a cache read counts at the model's own share of input", needsPython, () => {
  const models = ["claude-opus-5-6", "claude-sonnet-5-6", "anthropic/claude-sonnet-5.6", "claude-opus-5-5", "claude-fable-5-2", "claude-opus-5"];
  const found = inPython(`import json, sys
from tokeneconomizer.pricing import weights_for
print(json.dumps([weights_for({"model": m})["cache_read"] for m in json.load(sys.stdin)]))`, models);
  assert.deepEqual(found, [0.05, 0.05, 0.05, 0.05, 0.025, 0.1]);
});

// One turn of calls against a repository whose turns usually take 4 calls, its backstop at 10. No judge, so the rule alone decides.
const USUAL = limits({ resolved_turns: Array(12).fill(4), resolved_snaps: Array(12).fill({ turns: 4, edit_churn: 1, distinct_edit_files: 1, error_outputs: 1, stagnation: 0 }) }, "default", {});
function decisions(calls) {
  const g = openTurn("k");
  const judge = { poll: () => undefined, start: () => undefined };
  return { g, found: calls.map((c) => fold(g, toolCall(c, []), { limits: USUAL, judge })).filter(Boolean) };
}
const ran = (command, stdout) => ({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout, stderr: "" } });
const failed = (command, text) => ({ tool_name: "Bash", tool_input: { command }, error: `Exit code 1\n${text}` });
const edit = (file) => ({ tool_name: "Edit", tool_input: { file_path: file }, tool_response: { structuredPatch: [] } });
const nodeFailure = (name) => `✔ says an Error by name (0.4ms)\n✖ ${name} (1.2ms)\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:\n  + actual - expected\nℹ pass 1\nℹ fail 1`;

const BUGS = ["reads an empty file", "keeps the last line", "names the owner", "drops a stale lock", "sorts by date", "asks once", "closes the pipe", "rounds half up", "skips a link", "trims the title", "waits its turn", "finds the root"];
test("a turn that fixes one bug after another, each by a failing test first, is not stuck", () => {
  for (const [how, red] of [["seen whole", failed], ["behind a filter", (command, text) => ran(`${command} 2>&1 | tail -20`, text)]]) {
    const calls = BUGS.flatMap((bug, i) => [
      edit("a.test.mjs"), red(`node --test a.test.mjs`, nodeFailure(bug)), edit("a.mjs"), ran("node --test a.test.mjs 2>&1 | tail -5", "ℹ pass 9\nℹ fail 0"),
      ran("sed -n 1,20p a.mjs; node show.mjs | head", 'assert.equal(a, b);\nthrow new Error("failed");'), ran(`git commit -qm "fix: ${i}"; node log.mjs | tail -2`, "1a2b3c4 fix: an assert that FAILED\n1227 pass, 0 fail"),
    ]);
    const { g, found } = decisions(calls);
    assert.deepEqual(found, [], how);
    assert.equal(g.st.repeated_fail_sigs, 0, how);
  }
});

test("one failure that keeps coming back is still caught, whatever passes in between", () => {
  for (const [how, fail] of [["seen whole", (i) => failed("node --test b.test.mjs", nodeFailure("keeps the order").replace("1.2ms", `${i}.7ms`))], ["behind a filter", () => ran("python repro.py 2>&1 | tail -5", "Traceback (most recent call last):\n  File \"/tmp/a.py\", line 3, in <module>\nValueError: bad value 12")]]) {
    const calls = Array.from({ length: 9 }, (_, i) => [edit("b.mjs"), fail(i), ran("node --test a.test.mjs", "ℹ pass 9\nℹ fail 0")]).flat();
    assert.equal(decisions(calls).found[0]?.action, "nudge", how);
  }
});

// What each tool prints of a failure, on lines that name no error the way Python and Node do.
const TOOLS = {
  "docker build .": "#9 ERROR: process \"/bin/sh -c pythn setup.py\" did not complete successfully: exit code: 127\n------\nERROR: failed to solve: process \"/bin/sh -c pythn setup.py\" did not complete",
  "npm run build": "✗ Build failed in 201ms\nerror during build:\n[vite]: Rollup failed to resolve import \"./b\"",
  "npx webpack": "ERROR in ./src/a.js 3:0-25\nModule not found: Error: Can't resolve './b'",
  "npx eslint src": "/x/src/a.js\n  3:5  error  'x' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem (1 error, 0 warnings)",
  "mvn compile": "[ERROR] COMPILATION ERROR : \n[ERROR] /x/src/A.java:[3,9] cannot find symbol",
  "./gradlew assemble": "FAILURE: Build failed with an exception.\n\nBUILD FAILED in 2s",
  "cmake -B build": "CMake Error at CMakeLists.txt:7 (find_package):\n  Could not find a package",
  "psql -f a.sql": "psql:a.sql:3: ERROR:  relation \"users\" does not exist",
  "pip install -r r.txt": "ERROR: No matching distribution found for foo==9",
  "npm install": "npm error code ERESOLVE\nnpm error ERESOLVE unable to resolve dependency tree",
  "java -jar a.jar": "Exception in thread \"main\" java.lang.NullPointerException: x\n\tat A.main(A.java:3)",
  "php a.php": "PHP Fatal error:  Uncaught Error: Call to undefined function foo()",
  "ruby a.rb": "a.rb:3:in 'foo': undefined method 'bar' for nil (NoMethodError)",
  "make all": "make[1]: *** [Makefile:3: all] Error 1",
  "docker run x": "docker: Error response from daemon: Conflict. The container name \"/x\" is already in use.",
  "docker ps": "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
  "npx eslint lib": "\n✖ 3 problems (3 errors, 0 warnings)",
  "mvn package": "[INFO] BUILD FAILURE\n[INFO] ------\n[INFO] Total time:  2.1 s",
  "cmake -S .": "-- Configuring incomplete, errors occurred!",
  "npx webpack --mode production": "webpack 5.90.0 compiled with 1 error in 300 ms",
  "ruby 'my dir/b.rb'": "/my dir/b.rb:1:in `<main>': boom (ActiveRecord::RecordNotFound)\r\n",
  "curl -sS localhost:3000": "curl: (7) Failed to connect to localhost port 3000",
};
test("one failure that keeps coming back is caught behind a filter, whatever tool it is of", () => {
  for (const [command, text] of Object.entries(TOOLS)) {
    const calls = Array.from({ length: 9 }, () => [edit("a.x"), ran(`${command} 2>&1 | tail -20`, text)]).flat();
    assert.equal(decisions(calls).found[0]?.action, "nudge", command);
  }
  const healthy = ["npm warn deprecated error-ex@1.3.2\n✓ built in 2s", "✖ 3 problems (0 errors, 3 warnings)", "warning: Error handling is deprecated", "BUILD SUCCESSFUL in 1s", "ERROR: pip's dependency resolver does not currently take into account all the packages that are installed.\nSuccessfully installed foo-1.0", "✔ ERROR: shows the message (3ms)\nℹ fail 0", "12:30 ERROR: retry 1 ok\nstarted", "webpack 5.9 compiled with 1 warning"];
  for (const text of healthy) assert.equal(decisions([ran("npm run build | tail", text)]).g.st.error_outputs, 0, text);
});

test("tests that pass in one folder say nothing of those that fail in another", () => {
  const turn = (red, green) => decisions(Array.from({ length: 9 }, () => [edit("b.js"), failed(red, "ValueError: bad value 12"), ran(green, "1 passed in 0.1s")]).flat()).found[0]?.action;
  assert.equal(turn("cd packages/b && npm test", "cd packages/a && npm test"), "nudge");
  assert.equal(turn("cd /repo/packages && cd b && npm test", "cd '/repo/packages/a/' && npm test"), "nudge");
  assert.equal(turn("cd packages/b && npm test", "cd 'packages/b/' && npm test | tail -5"), undefined);
  for (const [red, green] of [["packages/b", "/repo/packages/b"], ["/repo/packages/b", "./packages/b"], ["/c/repo/b", "C:/repo/b"], ["C:\\repo\\b", "c:/repo/b"], ["b 2>/dev/null", "-- b"], ["b/../c", "c"]]) assert.equal(turn(`cd ${red} && npm test`, `cd ${green} && npm test`), undefined, `${red}, ${green}`);
  assert.equal(turn("cd /repo/b && npm test", "cd /other/b && npm test"), "nudge");
  // The shell may still stand in the folder of the last `cd`.
  assert.equal(turn("cd packages/b && npm test", "npm test"), undefined);
});

// A new test runs alone while it is red, behind a filter that cuts its name off, and the whole suite once it is green.
const RED = "Test Suites: 1 failed, 1 total\nTests:       1 failed, 19 passed, 20 total";
const alternate = (red, green, between = [edit("b.js")]) => decisions(Array.from({ length: 9 }, () => [edit("b.test.js"), ran(`${red} 2>&1 | tail -4`, RED), ...between, ran(green, "Tests:       20 passed, 20 total")]).flat()).found[0]?.action;
test("a whole suite that passes ends the failures of the part of it that ran alone", () => {
  for (const [red, green] of [
    ["npx jest src/b.test.js", "npx jest"], ["npx vitest run src/b.test.ts -t 'reads a file'", "npx vitest run | tail -5"], ["npm test -- src/b.test.js", "npm test"], ["pytest tests/unit/test_b.py::test_x -xvs", "pytest -q tests/"],
    ["pytest tests/a/test_b.py tests/a/test_c.py", "pytest tests/a"], ["go test ./b -run TestX -v", "go test ./..."], ["go test ./b -run TestX", "go test ./b"], ["go test ./b/c", "go test ./b/..."], ["cargo test reads_a_file -- --nocapture", "cargo test"],
    ["./gradlew test --tests 'a.B.reads a file'", "./gradlew test"], ["mvn -q test -Dtest=ATest", "mvn test"], ["dotnet test --filter Name=A", "dotnet test"], ["bundle exec rspec spec/b_spec.rb:4", "bundle exec rspec"],
    ["cd packages/b && npx jest src/b.test.js", "cd /repo/packages/b && npx jest"], ["node --test b.test.mjs", "node --test"],
    ["npx mocha --reporter dot test/b.js", "npx mocha"], ["pytest tests/test_b.py --tb short --maxfail 1 -n 4", "pytest -n auto"], ["go test ./b -run TestX -timeout 30s", "go test ./..."], ["npx vitest run src/b.test.ts --bail 1", "npx vitest --run"],
  ]) assert.equal(alternate(red, green), undefined, `${red}, ${green}`);
});

test("a pass says nothing of tests that it did not run, or ran in another way", () => {
  for (const [red, green] of [
    ["npx jest b", "npx jest a"], ["npx jest a b", "npx jest a"], ["npx jest b", "npx jest -t reads"], ["npx jest --config e2e.js", "npx jest"], ["npx vitest run --coverage", "npx vitest run"], ["pytest --cov", "pytest"], ["go test -race ./...", "go test ./..."], ["go test ./b", "go test"], ["go test ./b/c", "go test ./b"],
    ["pytest -m slow", "pytest"], ["ruby -Itest test/b_test.rb", "ruby -Itest test/b_test.rb -n test_reads"], ["pytest tests/ab", "pytest tests/a"], ["npm run test:e2e", "npm run test"], ["yarn workspace web test", "yarn test"], ["pnpm --filter web test", "pnpm test"], ["npx playwright test", "npm test"],
    ["cd packages/b && npx jest b", "cd packages/a && npx jest"],
  ]) assert.equal(alternate(red, green), "nudge", `${red}, ${green}`);
  // Red alone and green in the suite with no edit in between: the test leans on the others.
  assert.equal(alternate("npx jest src/b.test.js", "npx jest", []), "nudge");
  const install = Array.from({ length: 9 }, () => [edit("package.json"), failed("npm install foo", "npm error code E404"), ran("npm install", "up to date")]).flat();
  assert.equal(decisions(install).found[0]?.action, "nudge");
});

test("tests that are green again because the change was taken back do not end its failure", () => {
  for (const undo of ["git checkout -- b.js", "git restore b.js", "git checkout b.js", "git checkout HEAD~1 b.js", "git checkout .", "git checkout -- .", "git restore .", "git restore src/", "git reset --hard", "git -C . reset -q --hard HEAD"]) {
    assert.equal(alternate("npm test", "npm test", [edit("b.js"), ran("npm test | tail -4", RED), ran(undo, "")]), "nudge", undo);
    assert.equal(alternate("npm test", `${undo} && npm test`, [edit("b.js"), ran("npm test | tail -4", RED)]), "nudge", undo);
    assert.equal(alternate("npm test", "npm test", [edit("b.js"), ran(`npm test 2>&1 | tail -4; ${undo}`, RED)]), "nudge", `in one call, ${undo}`);
    assert.equal(alternate("npm test", "npm test", [edit("b.js"), ran(undo, "")]), undefined, `an edit, then ${undo}`);
  }
  for (const other of ["git checkout main", "git checkout -b src", "git reset HEAD~1"]) assert.equal(alternate("npm test", "npm test", [ran(other, "")]), undefined, other);
});

test("an output of blank lines is read in one go", () => {
  const start = process.cpuUsage();
  decisions([ran("npm run build | tail -99999", `a${"\n".repeat(60_000)}b`)]);
  const { user, system } = process.cpuUsage(start);
  assert.ok(user + system < 200_000, `${Math.round((user + system) / 1000)} ms`);
});

test("a run with fewer failures left than ever is no loop, though what is left reads the same", () => {
  const left = (n) => `E   assert 1 == 2\n${n} failed, ${20 - n} passed in 0.02s`;
  const errors = (n) => Array.from({ length: n }, (_, i) => `src/f${i}.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.`).join("\n");
  // The count stands above what the filter leaves: only the number of the last failure tells.
  const numbered = (n) => `  ${n}) a\n       moves the cursor:\n\n      AssertionError: expected 1 to equal 2`;
  for (const [command, print] of [["pytest | tail -5", left], ["npx tsc --noEmit", errors], ["npx mocha | tail -5", numbered]]) {
    const turn = (count) => decisions(Array.from({ length: 9 }, (_, i) => [edit("a.py"), failed(command, print(count(i)))]).flat()).found[0]?.action;
    assert.equal(turn((i) => 19 - i), undefined, command);
    assert.equal(turn(() => 3), "nudge", command);
    assert.equal(turn((i) => 3 + (i % 2)), "nudge", `${command}, back and forth`);
  }
});

// What each runner prints of one failing test, the time it took included.
const RUNNERS = {
  "npx jest": (name, ms) => `FAIL src/a.test.js\n  ✓ is there (1 ms)\n  ✕ ${name}${ms ? ` (${ms} ms)` : ""}\n\n  ● ${name}\n\n    expect(received).toBe(expected) // Object.is equality\n\n    Expected: ${ms}\n\nTest Suites: 1 failed, 1 total\nTests:       1 failed, 1 passed, 2 total`,
  "npx vitest run": (name, ms) => ` ❯ src/a.test.ts (2 tests | 1 failed) ${ms}ms\n   × ${name} ${ms}ms\n\n⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯\n\n FAIL  src/a.test.ts > ${name}\nAssertionError: expected 1 to be 2 // Object.is equality\n Tests  1 failed | 1 passed (2)`,
  "npx mocha": (name, ms) => `  a\n    ✔ is there\n    1) ${name}\n\n  1 passing (${ms}ms)\n  1 failing\n\n  1) a\n       ${name}:\n\n      AssertionError: expected 1 to equal 2`,
  "vendor/bin/phpunit": (name, ms) => `F.   2 / 2 (100%)\n\nTime: 00:00.0${ms}\n\nThere was 1 failure:\n\n1) ATest::${name}\nFailed asserting that 1 matches expected 2.\n\nFAILURES!\nTests: 2, Assertions: 2, Failures: 1.`,
};
test("a suite whose failing tests are fixed one by one is not stuck, and one test that goes on failing is", needsPython, () => {
  const read = "import json, sys\nfrom tokeneconomizer.loopguard.state import _failure_sig\nprint(json.dumps([len({_failure_sig(t) for t in texts}) for texts in json.load(sys.stdin)]))";
  for (const [command, print] of Object.entries(RUNNERS)) {
    const [moving, same] = [BUGS.map((bug, i) => print(bug, i)), BUGS.map((_, i) => print(BUGS[0], i))];
    const turn = (texts) => decisions(texts.flatMap((text) => [edit("a.mjs"), failed(command, text)])).found[0]?.action;
    assert.deepEqual([turn(moving), turn(same)], [undefined, "nudge"], command);
    assert.deepEqual(inPython(read, [moving, same]), [BUGS.length, 1], command);
  }
});

test("a test run sent to the background has not passed yet, so the failures before it still count", needsPython, () => {
  const run = { ...ran("npm test", ""), tool_response: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b1" } };
  const calls = Array.from({ length: 9 }, () => [edit("b.mjs"), failed("npm test", "ValueError: bad value 12"), run]).flat();
  assert.equal(decisions(calls).found[0]?.action, "nudge");
  const read = "import json, sys\nfrom tokeneconomizer.plugin.hosts import ClaudeCode\nprint(json.dumps(ClaudeCode().tool_call(json.load(sys.stdin))[3]))";
  assert.deepEqual([toolCall(run, []).code, inPython(read, run)], [undefined, null]);
});

test("a judge call that failed redirects no turn, one that could not tell does under aggressive", () => {
  const usual = limits({ resolved_turns: Array(12).fill(4) }, "aggressive", { backstop_mult: 100 });
  const after = (verdict) => {
    const g = openTurn("k");
    const judge = { poll: (pending) => pending && { verdict }, start: () => "J" };
    return Array.from({ length: 30 }, () => fold(g, toolCall(failed("npm test", "ValueError: bad value 12"), []), { limits: usual, judge })).find(Boolean)?.reason;
  };
  assert.equal(after({ stuck: null, confidence: 0, reason: "runner-error:timeout" }), undefined);
  assert.equal(after(undefined), undefined);
  assert.equal(after({ stuck: true, confidence: 0.4 }), "ambiguous-past-envelope");
});

test("a session file holds no command it can be read from", () => {
  const { g } = decisions([failed("deploy --user me 'my words'", "Error: refused")]);
  assert.doesNotMatch(JSON.stringify(g.st.fail_runs), /deploy|words/);
});

test("a key searched for is left out of the action log, in Python too", needsPython, () => {
  const key = "ghp" + "_FAKEFAKEFAKE";
  const { g } = decisions([{ tool_name: "Grep", tool_input: { pattern: `x|${key}` }, tool_response: "" }]);
  const read = "import json, sys\nfrom tokeneconomizer.loopguard.state import SpiralState\ns = SpiralState()\ns.update('Grep', {'pattern': json.load(sys.stdin)}, '')\nprint(json.dumps(s.recent))";
  assert.deepEqual([g.st.recent, inPython(read, `x|${key}`)], [["  1: grep x|…"], ["  1: grep x|…"]]);
});

// Said by cmd, PowerShell 5.1 and the Microsoft Store's python on a Korean Windows, but for the compilers' two and the Store's English one.
const LOCALIZED = [
  "'nosuchprog'은(는) 내부 또는 외부 명령, 실행할 수 있는 프로그램, 또는\n배치 파일이 아닙니다.", "지정된 파일을 찾을 수 없습니다.", "지정된 경로를 찾을 수 없습니다.",
  "nosuchprog : 'nosuchprog' 용어가 cmdlet, 함수, 스크립트 파일 또는 실행할 수 있는 프로그램 이름으로 인식되지 않습니다.",
  "A.java:3: 오류: 기호를 찾을 수 없습니다.", "a.cs(3,1): 오류 CS0103: 이름이 없습니다.", "Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings.",
];
test("a Korean error message, and the Store's python that is none, count as failures", () => {
  for (const text of LOCALIZED) assert.equal(decisions([failed("build", text), failed("build", text)]).g.st.repeated_fail_sigs, 1, text);
  assert.equal(decisions([failed("build", "오류 0개")]).g.st.error_outputs, 0);
});

test("a command that Windows says is missing is learned as missing, in Korean and for the Store's python", needsPython, () => {
  const found = inPython(
    `import json, sys
from tokeneconomizer.microskills import observe
print(json.dumps([[observe.error_class(t), observe._not_found_name(observe._error_line(t, "command_missing"))] for t in json.load(sys.stdin)]))`,
    [LOCALIZED[0], LOCALIZED[3], LOCALIZED.at(-1), LOCALIZED[1]],
  );
  assert.deepEqual(found, [["command_missing", "nosuchprog"], ["command_missing", "nosuchprog"], ["command_missing", "Python"], [null, ""]]);
});

test("rspec's summary says that a run failed where its exit status is unknown", () => {
  const errors = (text) => {
    const g = openTurn("k");
    fold(g, { tool: "bash", args: {}, command: "make test", text, code: undefined }, { limits: USUAL, judge: { poll: () => undefined, start: () => undefined } });
    return g.whole.error_outputs;
  };
  assert.deepEqual([errors("5 examples, 2 failures"), errors("1 example, 1 failure"), errors("5 examples, 0 failures")], [1, 1, 0]);
});
