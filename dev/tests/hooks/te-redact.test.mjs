// lib/te/redact.mjs and TokenEconomizer's redact.py: a command is kept without the values typed into it, and both keep the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commandLine, redact, redactTurn } from "../../../plugin/hooks/lib/te/redact.mjs";
import { inPython, needsPython } from "./python.mjs";

const V = "hunter" + "2pw";
const KEY = "ghp" + "_FAKEFAKEFAKE";
// Each carries V or KEY where a person would type a password or a key, most under no telling name.
const LEAKS = [
  `BLORP=${V} python app.py`, `BLORP="${V} b" python app.py`, `export BLORP='${V}' && gh api user`, `env -u X BLORP=${V} node a.js`, `docker run -e BLORP=${V} img`, `docker build --build-arg BLORP="${V}" .`,
  `$env:BLORP = "${V}"; npm test`, `$env:BLORP="${V}"`, `set BLORP=${V}`, `setx BLORP ${V}`, `make BLORP=${V} test`,
  `tool --blorp ${V} run`, `tool --blorp=${V} run`, `tool --blorp "${V} x"`, `tool --blorp \\\n  ${V}`, `tool --blorp\\\n ${V}`, `tool -Blorp ${V}`, `mysql -p${V} db`, `mysql -u root -p ${V}`, `curl -u me:${V} https://x.dev`, `sshpass -p'${V}' ssh h`,
  `curl -H "Authorization: Bearer ${V}" https://x.dev`, `curl -H 'X-Blorp: ${V}' https://x.dev`, `http x.dev X-Auth-Token:${V}`, `curl https://me:${V}@x.dev/a`, `git clone https://${V}@x.dev/a.git`, `curl "https://x.dev/a?blorp=${V}&b=1"`, `curl https://x.dev/a?b=1&blorp=${V}`,
  `curl -d '{"blorp":"${V}"}' https://x.dev`, `echo ${V} | sudo -S ls`, `echo -n "${V}" | base64`, `printf '%s' ${V} | gh auth login --with-token`, `cat <<< ${V}`, `cat > .env <<EOF\nBLORP=${V}\nEOF`, `psql "host=x password=${V}"`, `python -c "login('${V}')"`, `npm config set //r/:_authToken=${V}`,
  `redis-cli AUTH ${V}`, `git config user.password ${V}`, `gh secret set BLORP_KEY ${V}`, `openssl enc -pass pass:${V}`, `gh api ${KEY}`, `tool "${KEY}"`, `bash -lc 'BLORP=${V} npm test'`, `BLORP=${V}`, `BLORP="${V}`, `(BLORP=${V} x)`, `a && BLORP=${V} b`, `a\nBLORP=${V} b`, `config set a.b=${V}`,
  `if true; then echo ${V}; fi`, `{ echo ${V}; } > f`, `sudo echo ${V}`, `Connect-Blorp -Password '${V}'`, `$p = ConvertTo-SecureString '${V}' -AsPlainText -Force`, `ConvertTo-SecureString "${V}" -AsPlainText`, `psql postgres://me:a@${V}@x.dev/a`,
];
const KEPT = [
  ["python -m pytest -q tests/test_a.py", "python -m pytest -q tests/test_a.py"], ["cd web && npm run test:unit", "cd web && npm run test:unit"], ["git diff --stat src/a.ts | head", "git diff --stat src/a.ts | head"],
  ["BLORP=1 npm test", "BLORP=… npm test"], ["C:\\repo\\.venv\\Scripts\\python.exe -m pytest", "C:\\repo\\.venv\\Scripts\\python.exe -m pytest"], ["cat > src/new.py", "cat > src/new.py"], ["cp a.py b.py; ls", "cp a.py b.py; ls"],
  ["go test ./pkg/parse_config_v2_nested_keys", "go test ./pkg/parse_config_v2_nested_keys"], ["git switch fix/issue-412-long-branch-name", "git switch fix/issue-412-long-branch-name"], [`cat /x/${"a1b2-".repeat(5)}`, "cat /x/…"],
];

test("no value typed into a command is left in it", () => {
  for (const command of LEAKS) assert.ok(!/hunter|FAKE/.test(redact(command)), `${command} -> ${redact(command)}`);
});

test("what a command runs stays readable", () => {
  for (const [command, shown] of KEPT) assert.equal(redact(command), shown);
});

// What tools print and files hold: [text, what is left of it].
const PRINTED = [
  [`{"password": "${V}", "a": 1}`, '{"password": …, "a": 1}'], [`{"token":"${V} \\" b","a":1}`, '{"token":…,"a":1}'], [`{\\"password\\": \\"${V}\\"}`, '{\\"password\\": …}'], [`password: '${V} b'`, "password: …"], [`{"password": "${V}`, '{"password": …'],
  [`secretKey: ${V}`, "secretKey: …"], [`"SecretAccessKey": "ab/${V}/cd"`, '"SecretAccessKey": …'], [`aws_secret_access_key = ab/${V}`, "aws_secret_access_key = …"], [`password = ${V}`, "password = …"],
  [`> Authorization: Bearer ${V}`, "> Authorization: …"], [`authorization: Basic ${V}`, "authorization: …"], [`postgres://me:a@${V}@x.dev/a`, "postgres://…@x.dev/a"], [`dial me:${V}@tcp(db:3306)/x`, "dial …@tcp(db:3306)/x"],
  [`HOME       C:\\Users\\me\nBLORP_TOKEN                    ${V}`, "HOME       C:\\Users\\me\nBLORP_TOKEN                    …"],
  [`a\n-----BEGIN RSA ${"PRIVATE"} KEY-----\nab/${V}/cd\n-----END RSA ${"PRIVATE"} KEY-----\nb`, "a\n…\nb"], [`-----BEGIN ${"PRIVATE"} KEY-----\nab/${V}/cd`, "…"],
  ["FAILED tests/test_parse_config_v2_nested.py::TestLoad::test_round_trip_of_utf8_names", "FAILED tests/test_parse_config_v2_nested.py::TestLoad::test_round_trip_of_utf8_names"], ["exit=1", "exit=1"], ["5 passed: 3 skipped", "5 passed: 3 skipped"], ["python:3.12@sha256:ab", "python:3.12@sha256:ab"], ["npm:react@18", "npm:react@18"], ["a.py:12: error: expected ')'", "a.py:12: error: expected ')'"],
];

test("no secret a tool printed is left in its output, and the rest stays", needsPython, () => {
  const found = inPython("import json, sys\nfrom tokeneconomizer import redact\nprint(json.dumps([redact.text(t) for t in json.load(sys.stdin)]))", PRINTED.map(([text]) => text));
  assert.deepEqual(found, PRINTED.map(([, left]) => left));
});

const PIECES = [...LEAKS, ...KEPT.map(([c]) => c), "\\", "\"", "'", " ", "\n", "=", "==", "-p", "--x", "<<", "<<<", "<", "$(", ")", "ſecret:x", "한글=값", "𝄞", "\u00a0", "\x85", "\t", "\r\n", "echo", "a1".repeat(12), "https://", "@", ":", "/", "{"];
function samples(n) {
  let seed = 7;
  const next = (max) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % max;
  return Array.from({ length: n }, () => Array.from({ length: 1 + next(5) }, () => PIECES[next(PIECES.length)]).join(next(2) ? " " : ""));
}

test("Python keeps the same text of a command", needsPython, () => {
  const commands = [...PIECES, ...samples(6000), `x ${"𝄞".repeat(1995)} --blorp ${V}`];
  const found = inPython("import json, sys\nfrom tokeneconomizer import redact\nprint(json.dumps([[redact.command(c), redact.command_line(c)] for c in json.load(sys.stdin)]))", commands);
  commands.forEach((c, i) => assert.deepEqual([redact(c), commandLine(c)], found[i], JSON.stringify(c)));
});

test("a long command costs no more than its length", () => {
  for (const unit of ["a=", "a:", "\"", "\\", "-x ", "a.", "https://a:", "a1_", "-"]) {
    const start = performance.now();
    redact(unit.repeat(200_000 / unit.length));
    const ms = performance.now() - start;
    assert.ok(ms < 10_000, `${JSON.stringify(unit)}: ${Math.round(ms)} ms`);
  }
});

test("a turn an earlier version stored loses its values, whole or cut short", () => {
  const turn = { st: { recent: [`  1: $ export BLORP=${V} && gh api user  [err#0123456789]`, "  2: edit a.py", `  3: $ curl -H "Authorization: Bearer ${V}`] }, whole: { recent: [`  4: $ BLORP=${V} make  [edits a.py, b.py]`] } };
  redactTurn(turn);
  assert.deepEqual(turn, { st: { recent: ["  1: $ export BLORP=… && gh api user  [err#0123456789]", "  2: edit a.py", "  3: $ curl -H …"] }, whole: { recent: ["  4: $ BLORP=… make  [edits a.py, b.py]"] } });
});
