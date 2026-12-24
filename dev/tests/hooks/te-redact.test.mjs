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
];
const KEPT = [
  ["python -m pytest -q tests/test_a.py", "python -m pytest -q tests/test_a.py"], ["cd web && npm run test:unit", "cd web && npm run test:unit"], ["git diff --stat src/a.ts | head", "git diff --stat src/a.ts | head"],
  ["BLORP=1 npm test", "BLORP=… npm test"], ["C:\\repo\\.venv\\Scripts\\python.exe -m pytest", "C:\\repo\\.venv\\Scripts\\python.exe -m pytest"], ["cat > src/new.py", "cat > src/new.py"], ["cp a.py b.py; ls", "cp a.py b.py; ls"],
];

test("no value typed into a command is left in it", () => {
  for (const command of LEAKS) assert.ok(!/hunter|FAKE/.test(redact(command)), `${command} -> ${redact(command)}`);
});

test("what a command runs stays readable", () => {
  for (const [command, shown] of KEPT) assert.equal(redact(command), shown);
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
  for (const unit of ["a=", "a:", "\"", "\\", "-x ", "a.", "https://a:", "a1_"]) {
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
