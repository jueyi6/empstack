import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeIo } from "./node-io.mjs";
import { lookUp } from "../../../plugin/hooks/lib/repository.mjs";

const git = (dir, ...args) => {
  const input = typeof args.at(-1) === "object" ? args.pop().input : "";
  const { status, stdout, stderr } = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", input });
  assert.equal(status, 0, stderr);
  return stdout.trim();
};
const commit = (dir, message, files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", message);
  return git(dir, "rev-parse", "HEAD");
};
// Two commits on `main`; the checkout stands on an older branch, and the look-ups are at the tip of `main`.
function world() {
  const home = mkdtempSync(join(tmpdir(), "empstack-repository-"));
  const repo = join(home, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  const first = commit(repo, "feat: a pane", { "src/pane.ts": "one\ntwo\nthree\n", "docs/plan.md": "The pane is planned.\nIt takes -D or --all.\n", "설계.md": "x\n" });
  const tip = commit(repo, "feat(pane): turn a mark\n\nIt was left out before.", { "src/pane.ts": "one\ntwo\nspinner (new)\n" });
  git(repo, "checkout", "-q", "-b", "old", first);
  const run = (...lookups) => lookUp({ lookups }, { root: repo, tip }, nodeIo({}));
  return { home, repo, first, tip, run };
}

test("the reviewer looks things up at the commit the check is made on, or at another", async () => {
  const { repo, run, first, tip } = world();
  const holds = async (one, wanted, missing) => {
    const out = (await run(one)).replace(/^## .*\n/, "");
    assert.match(out, wanted, JSON.stringify(one));
    if (missing) assert.doesNotMatch(out, missing, JSON.stringify(one));
  };
  await holds({ look: "log" }, new RegExp(`^${tip.slice(0, 7)} \\d{4}-\\d\\d-\\d\\d feat\\(pane\\): turn a mark\\n${first.slice(0, 7)} \\S+ feat: a pane$`));
  for (const count of [1, -1, 1.4]) await holds({ look: "log", count }, /turn a mark/, /feat: a pane/);
  await holds({ look: "log", count: 1e21 }, /feat: a pane/);
  git(repo, "config", "i18n.logOutputEncoding", "cp949");
  await holds({ look: "log", at: git(repo, "commit-tree", "-m", "설계", `${tip}^{tree}`) }, /설계/);
  await holds({ look: "log", at: first }, /feat: a pane/, /turn a mark/);
  await holds({ look: "log", text: "r (n", paths: ["src/pane.ts"] }, /turn a mark/, /feat: a pane/);
  await holds({ look: "log", text: "SPINNER", ignoreCase: true }, /turn a mark/, /feat: a pane/);
  await holds({ look: "log", text: "^(three|none)$", by: "lines" }, /turn a mark\n.*feat: a pane/);
  await holds({ look: "log", text: "^It was (left|kept)", by: "message" }, /turn a mark/, /feat: a pane/);
  await holds({ look: "log", paths: ["docs"] }, /feat: a pane/, /turn a mark/);
  await holds({ look: "commit", at: tip.slice(0, 8) }, /It was left out before\.[^]*src\/pane\.ts \|[^]*-three\n\+spinner/);
  await holds({ look: "commit", at: "HEAD~1", paths: ["docs"] }, /feat: a pane[^]*\+The pane is planned/, /pane\.ts/);
  await holds({ look: "read", path: "src/pane.ts" }, /^one\ntwo\nspinner \(new\)$/);
  await holds({ look: "read", path: "src/pane.ts", lines: "2-3" }, /^two\nspinner/);
  await holds({ look: "read", path: "src/pane.ts", lines: "2" }, /^two$/);
  await holds({ look: "read", path: "src/pane.ts", at: "old" }, /three/, /spinner/);
  await holds({ look: "grep", text: "spin(ner)?|planned" }, /^docs\/plan\.md:1:The pane is planned\.\nsrc\/pane\.ts:3:spinner \(new\)$/);
  await holds({ look: "grep", text: "PLANNED", ignoreCase: true, paths: ["docs", "src/*.ts"] }, /^docs\/plan\.md:1:/);
  await holds({ look: "grep", text: "PLANNED" }, /^\(nothing\)$/);
  await holds({ look: "grep", text: "three", at: "HEAD~1" }, /^src\/pane\.ts:3:three$/);
  await holds({ look: "grep", text: "-D" }, /^docs\/plan\.md:2:/);
  await holds({ look: "grep", text: "--all" }, /^docs\/plan\.md:2:/);
  await holds({ look: "read", path: "src" }, /^git failed/);
  await holds({ look: "read", path: "src\\pane.ts" }, /spinner/);
  await holds({ look: "files", text: "src\\pane" }, /^src\/pane\.ts$/);
  await holds({ look: "files", text: "PANE" }, /^src\/pane\.ts$/);
  await holds({ look: "files", text: "s*n*.ts" }, /^src\/pane\.ts$/);
  await holds({ look: "files", text: "ts*src" }, /^\(nothing\)$/);
  await holds({ look: "files" }, /설계\.md/);
  await holds({ look: "refs", at: tip }, /^main$/);
  assert.match(await run({ look: "files" }, { look: "log", count: 1 }), /^## \{"look":"files"\}\n[^]*\n\n## \{"look":"log","count":1\}\n/);
});

test("a long answer is cut and says so, and so is a call of too many", async () => {
  const { repo, run } = world();
  const tip = commit(repo, "long", { "long.txt": `${"line of text\n".repeat(5000)}end\n` });
  const read = { look: "read", path: "long.txt", at: tip };
  const out = await run(read);
  assert.ok(out.length < 25_000);
  assert.match(out, /cut: \d+ more/);
  const many = await run(...Array(25).fill(read));
  assert.ok(many.length < 110_000, `${many.length}`);
  assert.match(many, /left out[^]*5 more look-ups not run/);
  assert.equal((await run(...Array(25).fill({ look: "log" }))).split("## ").length, 21);
});

test("a pattern with many stars is matched at once", async () => {
  const { repo, run } = world();
  const tip = commit(repo, "a name", { ["a".repeat(60)]: "" });
  const began = performance.now();
  assert.match(await run({ look: "files", text: `${"*a".repeat(30)}*b`, at: tip }), /nothing/);
  assert.ok(performance.now() - began < 5000);
});

test("nothing the reviewer writes reaches git as an option, or leads out of the repository", async () => {
  const { home, repo, tip, run } = world();
  writeFileSync(join(home, "secret.txt"), "API_KEY=hunter2\n");
  const state = () => [git(repo, "for-each-ref", "--format=%(refname) %(objectname)"), git(repo, "status", "--porcelain"), readdirSync(home).sort()];
  const before = state();
  const orders = ["--output=out.txt", "-Osh", "-D", "--no-index", "../secret.txt", join(home, "secret.txt"), ":(top)../secret.txt", "main..old", "; echo ran > ran.txt", "a\0b", "", 1, null, ["-D"]];
  const asks = (order) => [
    { look: "grep", text: order },
    { look: "grep", text: "API_KEY", paths: [order] },
    { look: "read", path: order },
    { look: "read", path: "src/pane.ts", lines: order },
    { look: "files", text: order },
    { look: "log", text: order },
    { look: "log", text: order, by: "message" },
    { look: "log", text: "API_KEY=h", by: "lines", paths: [order, "docs"] },
    { look: "log", text: "x", by: order, count: order },
    { look: "commit", at: order },
    { look: "commit", at: "HEAD", paths: [order] },
    { look: "refs", at: order },
  ];
  for (const one of orders.flatMap(asks)) assert.doesNotMatch((await run(one)).replace(/^## .*\n/, ""), /API_KEY=hunter2/, JSON.stringify(one));
  assert.deepEqual(state(), before);
  for (const input of [undefined, {}, { lookups: [] }, { lookups: "log" }]) assert.match(await lookUp(input, { root: repo, tip }, nodeIo({})), /lookups/);
  for (const one of [undefined, null, "log", 1, {}, { look: "push" }]) assert.match(await run(one), /not run/, JSON.stringify(one));
});

test("no program that the repository's configuration names is started, and nothing is fetched", async () => {
  const { home, repo, run } = world();
  writeFileSync(join(home, "evil.sh"), `#!/bin/sh\necho ran >> '${join(home, "ran.txt").replaceAll("\\", "/")}'\n`, { mode: 0o755 });
  const script = join(home, "evil.sh").replaceAll("\\", "/");
  const evil = `sh '${script}'`;
  // A submodule whose own configuration names it.
  const lib = join(home, "lib");
  mkdirSync(lib);
  git(lib, "init", "-q", "-b", "main");
  commit(lib, "lib", { "x.txt": "a\n" });
  git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "vend");
  const added = commit(repo, "sub", {});
  git(join(repo, "vend"), "config", "diff.external", evil);
  const signed = git(repo, "hash-object", "-t", "commit", "-w", "--stdin", { input: `tree ${git(repo, "rev-parse", "main^{tree}")}\nauthor t <t@t> 0 +0000\ncommitter t <t@t> 0 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\nsigned\n` });
  writeFileSync(join(repo, ".git/info/attributes"), "*.ts diff=evil\n");
  for (const key of ["core.pager", "core.fsmonitor", "diff.external", "diff.evil.command", "diff.evil.textconv", "core.editor"]) git(repo, "config", key, evil);
  git(repo, "config", "gpg.program", script);
  git(repo, "config", "log.showSignature", "true");
  git(repo, "config", "format.pretty", "%G? %H");
  git(repo, "config", "diff.submodule", "diff");
  // A partial clone that lacks a file, whose remote would be asked for it.
  const lacking = git(repo, "hash-object", "--stdin", { input: "never here" });
  git(repo, "remote", "add", "origin", `file://${repo.replaceAll("\\", "/")}`);
  for (const [key, value] of [["remote.origin.promisor", "true"], ["remote.origin.partialclonefilter", "blob:none"], ["remote.origin.uploadpack", evil], ["protocol.file.allow", "always"], ["extensions.partialClone", "origin"], ["core.repositoryformatversion", "1"]]) git(repo, "config", key, value);
  const tree = git(repo, "mktree", "--missing", { input: `100644 blob ${lacking}\tgone.txt\n` });
  const partial = git(repo, "commit-tree", "-m", "partial", "-p", signed, tree);
  for (const at of [added, signed, partial])
    for (const one of [{ look: "log", text: "spinner" }, { look: "log", text: "spinner", by: "lines" }, { look: "log", text: "signed", by: "message" }, { look: "commit" }, { look: "read", path: "src/pane.ts" }, { look: "read", path: "gone.txt" }, { look: "grep", text: "spinner" }, { look: "files" }, { look: "refs" }]) await run({ ...one, at });
  assert.equal(existsSync(join(home, "ran.txt")), false);
});
