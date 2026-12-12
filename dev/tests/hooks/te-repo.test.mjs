// lib/te/repo.mjs against the Python it was ported from: a session must land in the state folder `te` reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { nodeIo } from "../../../plugin/hooks/lib/node-io.mjs";
import { identity, normalRemote } from "../../../plugin/hooks/lib/te/repo.mjs";
import { inPython, needsPython } from "./python.mjs";

const lab = () => realpathSync.native(mkdtempSync(join(tmpdir(), "empstack-repo-")));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "protocol.file.allow=always", ...args], { stdio: "ignore" });
const folder = (...path) => (mkdirSync(join(...path), { recursive: true }), join(...path));
function checkout(...path) {
  const dir = folder(...path);
  git(dir, "init", "-q");
  return dir;
}

const LAYOUTS = {
  "a checkout with an origin, from a subfolder": (dir) => {
    const repo = checkout(dir, "App 한글");
    git(repo, "remote", "add", "fork", "https://example.com/me/fork.git");
    git(repo, "remote", "add", "origin", "git@github.com:Owner/My.Repo.git");
    return folder(repo, "src", "deep");
  },
  "a checkout whose only remote is not origin": (dir) => {
    const repo = checkout(dir, "app");
    git(repo, "remote", "add", "up", "ssh://git@host.example:2222/team/app.git");
    return repo;
  },
  "a checkout with no remote": (dir) => checkout(dir, "My App!"),
  "a linked worktree of a checkout with no remote": (dir) => {
    const repo = checkout(dir, "main");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    git(repo, "worktree", "add", "-q", join(dir, "elsewhere", "tree"));
    return folder(dir, "elsewhere", "tree", "src");
  },
  "a bare repository's worktree": (dir) => {
    const repo = checkout(dir, "seed");
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    git(dir, "clone", "-q", "--bare", repo, join(dir, "store.git"));
    git(join(dir, "store.git"), "remote", "remove", "origin");
    git(join(dir, "store.git"), "worktree", "add", "-q", join(dir, "tree"));
    return join(dir, "tree");
  },
  "a submodule with no remote of its own": (dir) => {
    const inner = checkout(dir, "inner");
    git(inner, "commit", "-q", "--allow-empty", "-m", "init");
    const outer = checkout(dir, "outer");
    git(outer, "submodule", "add", "-q", inner, "vendor/inner");
    git(join(outer, "vendor", "inner"), "remote", "remove", "origin");
    return join(outer, "vendor", "inner");
  },
  "a folder in no checkout": (dir) => folder(dir, "plain", "notes"),
  "an empty .git folder in a checkout": (dir) => {
    const repo = checkout(dir, "outer");
    folder(repo, "inner", ".git");
    return join(repo, "inner");
  },
  "a .git file that names no folder": (dir) => {
    const repo = checkout(dir, "outer");
    writeFileSync(join(folder(repo, "inner"), ".git"), "gitdir: ../gone\n");
    return join(repo, "inner");
  },
  "a home folder that is a checkout": (dir) => [folder(checkout(dir, "home"), "project"), { HOME: join(dir, "home") }],
  "the home folder itself, a checkout": (dir) => [checkout(dir, "home"), { HOME: join(dir, "home") }],
  "a ceiling below the checkout": (dir) => [folder(checkout(dir, "outer"), "mid", "inner"), { GIT_CEILING_DIRECTORIES: [join(dir, "other"), join(dir, "outer")].join(delimiter) }],
  "a folder whose remote the environment names": (dir) => [folder(dir, "export"), { TOKENECONOMIZER_REPO: "https://user@github.com/Owner/Repo.git/" }],
  "a checkout's own origin over the environment's": (dir) => {
    const repo = checkout(dir, "app");
    git(repo, "remote", "add", "origin", join(dir, "remotes", "app.git"));
    return [repo, { TOKENECONOMIZER_REPO: "https://github.com/owner/repo" }];
  },
};

test("a session's repository has the root, key and label the Python gives it", needsPython, async () => {
  const cases = Object.entries(LAYOUTS).map(([what, make]) => {
    const dir = lab();
    const [cwd, vars = {}] = [make(dir)].flat();
    return { what, cwd, env: { HOME: join(dir, "nobody"), ...vars } };
  });
  const python = inPython(
    "import dataclasses, json, sys\nfrom tokeneconomizer.plugin.paths import repo_identity\nprint(json.dumps([dataclasses.asdict(repo_identity(c['cwd'], c['env'])) for c in json.load(sys.stdin)]))",
    cases,
  );
  const found = await Promise.all(cases.map(({ cwd, env }) => identity(cwd, env, nodeIo(env))));
  cases.forEach(({ what }, i) => assert.deepEqual(found[i], python[i], what));
});

test("a remote's spellings become the one the Python writes", needsPython, () => {
  const urls = [
    "git@github.com:Owner/Repo.git", "https://github.com/owner/repo", "https://user:token@github.com/Owner/Repo.git/", "ssh://git@host:2222/team/app.git", "git@github.com:42wim/repo.git",
    "host:/srv/git/app.git", "C:\\\\git\\\\app.git", "C:/git/app.git", "file:///C:/git/app.git", "/srv/git//app.git", "../app", "git+ssh://git@host/app", " https://github.com/a/b \n", "", "HTTPS://GitHub.com/A/B",
  ];
  const python = inPython("import json, sys\nfrom tokeneconomizer.plugin.paths import normalize_remote\nprint(json.dumps([normalize_remote(u) for u in json.load(sys.stdin)]))", urls);
  assert.deepEqual(urls.map(normalRemote), python);
});
