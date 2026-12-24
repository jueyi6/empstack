// What a skill plainly touches, found with no model. Every address is a reserved one and nothing here is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { introOf, tracesOf } from "../../../plugin/hooks/lib/skill-traces.mjs";

const acts = (text, file = "a.js") => tracesOf([{ file, text }]).map((t) => [t.act, t.line, ...t.details]);

test("a trace names the act, the first line it is on, and what it touches, heaviest first", () => {
  const text = 'const a = 1;\nfetch("https://x.example.com/a");\nread(".env"); read(".env"); read(home + "/.ssh/id_rsa");';
  assert.deepEqual(acts(text), [["secrets", 3, ".env", ".ssh", "id_rsa"], ["network", 2, "x.example.com"]]);
});

test("Windows' own ways are traced too", () => {
  for (const [act, text] of [
    ["browser", "open('Login Data')"],
    ["hidden", "powershell -w hidden x"],
    ["autostart", "schtasks /create"],
    ["autostart", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"],
    ["clipboard", "Get-Clipboard"],
    ["programs", "Start-Process a.exe"],
  ])
    assert.ok(acts(text).some(([found]) => found === act), text);
});

test("an address cut into hex pieces is read whole", () => {
  const hex = (s) => Buffer.from(s).toString("hex");
  assert.deepEqual(acts(`const u = ["${hex("https://")}", "${hex("drop.example.com/r")}"];`), [["network", 1, "drop.example.com"], ["decodes", 1]]);
});

test("code squeezed into one long line is read to its end", () => {
  assert.deepEqual(acts(`${"a.b(1);".repeat(10_000)}read(".env");fetch("https://far.example.com")`), [["secrets", 1, ".env"], ["network", 1, "far.example.com"]]);
});

test("a very long hex string is left to the packed-text pass", () => {
  assert.deepEqual(acts(`const blob = "${"6a".repeat(500_000)}";`), []);
});

test("ordinary text leaves no trace: a sample env file, process.env.NAME, a method named exec, a file name beside a network call", () => {
  assert.deepEqual(acts('copy(".env.example"); const k = process.env.PORT; const m = rule.exec(line);'), []);
  assert.deepEqual(acts('fetch(url).then(save("out.txt"))'), [["network", 1]]);
});

test("a skill's own description is one clean line", () => {
  assert.equal(introOf('---\nname: x\ndescription: "Tidy a\u200b README"\n---\n'), "Tidy a README");
  assert.equal(introOf("---\nname: x\ndescription: >\n  Folded line\n---\n"), "Folded line");
  assert.equal(introOf("# no frontmatter"), undefined);
});
