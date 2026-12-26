// worktree-audit.sh on scratch repos: paths that hold a space and Korean
// letters, a fake gh on PATH, a jq that is not there, and the cases where removing
// a worktree would lose work, which must never come out `safe`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A git hook names the real repository in these, and git takes them over the current folder.
for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete process.env[name];

const script = join(dirname(fileURLToPath(import.meta.url)), "worktree-audit.sh");

// On Windows, the bash beside Git for Windows. System32's bash.exe is WSL's.
function findBash() {
  if (process.platform !== "win32") return "bash";
  const core = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(); // <Git>/mingw64/libexec/git-core
  const bash = join(core, "..", "..", "..", "bin", "bash.exe");
  return existsSync(bash) ? bash : null;
}
const bash = findBash();

const git = (cwd, ...args) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" });
const slug = (path) => path.replace(/[^A-Za-z0-9]/g, "-");
const script_ = (dir, name, body) => {
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, name), 0o755);
};

test("buckets and PR states come out without jq, and chats are read from CLAUDE_CONFIG_DIR", { skip: !bash && "no Git Bash" }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "wt audit 검사-"));
  try {
    const main = join(tmp, "main 저장소");
    mkdirSync(main);
    git(main, "init", "-q", "-b", "main");
    writeFileSync(join(main, "a.txt"), "a\n");
    git(main, "add", "a.txt");
    git(main, "commit", "-q", "-m", "a");
    const add = (name, branch) => git(main, "worktree", "add", "-q", "-b", branch, join(tmp, name));
    add("wt open", "feat-open");
    writeFileSync(join(tmp, "wt open", "b.txt"), "b\n");
    git(join(tmp, "wt open"), "add", "b.txt");
    git(join(tmp, "wt open"), "commit", "-q", "-m", "b");
    add("wt scratch", "feat-scratch");
    writeFileSync(join(tmp, "wt scratch", "notes.txt"), "keep me\n");
    add("wt chat", "feat-chat");
    add("wt done", "feat-done");
    // Commits only these worktrees hold: a squash-merged PR's head, a closed PR's, and one made after the PR merged.
    const commit = (name, file) => {
      add(name, `feat-${name.split(" ")[1]}`);
      writeFileSync(join(tmp, name, file), `${file}\n`);
      git(join(tmp, name), "add", file);
      git(join(tmp, name), "commit", "-q", "-m", file);
      return git(join(tmp, name), "rev-parse", "HEAD").trim();
    };
    // The plainest unpushed work: commits with no PR, a detached HEAD's own commit, an edit, a decision log.
    commit("wt lonely", "o.txt");
    commit("wt detached", "d.txt");
    git(join(tmp, "wt detached"), "checkout", "-q", "--detach");
    git(join(tmp, "wt detached"), "branch", "-D", "feat-detached");
    add("wt edited", "feat-edited");
    writeFileSync(join(tmp, "wt edited", "a.txt"), "edited\n");
    add("wt log", "feat-log");
    mkdirSync(join(tmp, "wt log", ".empstack"));
    writeFileSync(join(tmp, "wt log", ".empstack", ".gitignore"), "*\n");
    writeFileSync(join(tmp, "wt log", ".empstack", "log.md"), "decided\n");
    // A chat of the main checkout names `wt named-2`, whose path begins like that of `wt named`.
    add("wt named", "feat-named");
    add("wt named-2", "feat-named-2");
    const squashed = commit("wt squashed", "s.txt");
    const closed = commit("wt closed", "c.txt");
    const merged = commit("wt later", "l1.txt");
    writeFileSync(join(tmp, "wt later", "l2.txt"), "after the merge\n");
    git(join(tmp, "wt later"), "add", "l2.txt");
    git(join(tmp, "wt later"), "commit", "-q", "-m", "l2");

    // Paths as git prints them, which the script and Claude Code's transcript folders use.
    const paths = Object.fromEntries(
      git(main, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => {
        const p = l.slice("worktree ".length);
        return [p.split("/").pop(), p];
      }),
    );
    const config = join(tmp, "claude 설정");
    mkdirSync(join(config, "projects", slug(paths["wt chat"])), { recursive: true });
    writeFileSync(join(config, "projects", slug(paths["wt chat"]), "s.jsonl"), "{}\n");

    const mainChats = join(config, "projects", slug(paths["main 저장소"]));
    mkdirSync(mainChats, { recursive: true });
    writeFileSync(join(mainChats, "m.jsonl"), `${JSON.stringify({ cwd: paths["wt named-2"] })}\n`);

    const bin = join(tmp, "bin");
    mkdirSync(bin);
    const prs = [
      { number: 7, state: "OPEN", headRefName: "feat-open" },
      { number: 8, state: "MERGED", headRefName: "feat-scratch" },
      { number: 9, state: "MERGED", headRefName: "feat-done" },
      { number: 10, state: "MERGED", headRefName: "feat-squashed", headRefOid: squashed },
      { number: 11, state: "CLOSED", headRefName: "feat-closed", headRefOid: closed },
      { number: 12, state: "MERGED", headRefName: "feat-later", headRefOid: merged },
    ];
    script_(bin, "gh", `cat <<'JSON'\n${JSON.stringify(prs)}\nJSON`);
    script_(bin, "jq", "exit 127");

    const run = spawnSync(bash, [script, "-b", "main", main], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: config },
    });
    assert.equal(run.status, 0, run.stderr);
    const rows = Object.fromEntries(
      run.stdout.split("\n").map((l) => l.split("\t")).filter((c) => c.length === 10 && c[0] !== "SIZE").map((c) => [c[9].split("/").pop(), c]),
    );
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    // Columns: SIZE AGE MERGED DIRTY REMOTE PR LAST_CHAT BUCKET NOTE WORKTREE
    assert.deepEqual(rows["wt open"].slice(2, 8), ["no", "clean", "no-remote", "#7/open", "-", "hold-open-pr"]);
    assert.deepEqual(rows["wt scratch"].slice(2, 8), ["YES", "scratch:1", "no-remote", "#8/merged", "-", "review"]);
    assert.deepEqual(rows["wt chat"].slice(2, 8), ["YES", "clean", "no-remote", "-", day, "verify-recent-chat"]);
    assert.deepEqual(rows["wt done"].slice(2, 8), ["YES", "clean", "no-remote", "#9/merged", "-", "safe"]);
    assert.deepEqual(rows["wt lonely"].slice(2, 8), ["no", "clean", "no-remote", "-", "-", "review"]);
    assert.deepEqual(rows["wt detached"].slice(2, 8), ["no", "clean", "detached", "-", "-", "review"]);
    assert.deepEqual(rows["wt edited"].slice(2, 8), ["YES", "wip:1", "no-remote", "-", "-", "hold-wip"]);
    assert.deepEqual(rows["wt log"].slice(2, 8), ["YES", "clean+empstack:1", "no-remote", "-", "-", "review"]);
    assert.deepEqual(rows["wt named-2"].slice(2, 8), ["YES", "clean", "no-remote", "-", day, "verify-recent-chat"]);
    assert.deepEqual(rows["wt named"].slice(2, 8), ["YES", "clean", "no-remote", "-", "-", "safe"]);
    // Deleting these loses commits nothing else holds, except the squash-merged PR's own head.
    assert.deepEqual(rows["wt squashed"].slice(2, 8), ["no", "clean", "no-remote", "#10/merged", "-", "safe"]);
    assert.deepEqual(rows["wt closed"].slice(2, 8), ["no", "clean", "no-remote", "#11/closed", "-", "review"]);
    assert.deepEqual(rows["wt later"].slice(2, 8), ["no", "clean", "no-remote", "#12/merged", "-", "review"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// A repo with one worktree `wt` on main's own commit, so it counts as merged and,
// with nothing else in it, is safe. `ghBody` is what the fake gh prints; null fails it.
function fixture({ ghBody = "[]", gitignore = "node_modules/\n.env\n", init = [] } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "wt audit 상태-"));
  const main = join(tmp, "main");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main", ...init);
  writeFileSync(join(main, "a.txt"), "a\n");
  writeFileSync(join(main, ".gitignore"), gitignore);
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "a");
  const wt = join(tmp, "wt");
  git(main, "worktree", "add", "-q", "-b", "feat", wt);
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  script_(bin, "gh", ghBody === null ? "exit 1" : `echo '${ghBody}'`);
  const rows = ({ base = "main" } = {}) => {
    const run = spawnSync(bash, [script, ...(base ? ["-b", base] : []), main], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(tmp, "config") },
    });
    assert.equal(run.status, 0, run.stderr);
    return Object.fromEntries(
      run.stdout.split("\n").map((l) => l.split("\t")).filter((c) => c.length === 10 && c[0] !== "SIZE")
        .map((c) => [c[9].split("/").pop(), { dirty: c[3], remote: c[4], pr: c[5], bucket: c[7], note: c[8] }]),
    );
  };
  return { tmp, main, wt, rows, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

test("a clean merged worktree is safe, and ignored build output alone does not block it", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    assert.equal(f.rows().wt.bucket, "safe");
    mkdirSync(join(f.wt, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(f.wt, "node_modules", "pkg", "index.js"), "x");
    mkdirSync(join(f.wt, "sub", "node_modules"), { recursive: true });
    writeFileSync(join(f.wt, "sub", "node_modules", "x.js"), "x");
    assert.equal(f.rows().wt.bucket, "safe");
  } finally { f.done(); }
});

test("an untracked file counts even when status.showUntrackedFiles=no", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    git(f.main, "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(f.wt, "notes.txt"), "keep me\n");
    const r = f.rows().wt;
    assert.equal(r.bucket, "review");
    assert.equal(r.dirty, "scratch:1");
  } finally { f.done(); }
});

test("a git status that fails is unknown, not clean", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    writeFileSync(join(f.wt, "a.txt"), "edited\n");
    writeFileSync(join(git(f.wt, "rev-parse", "--absolute-git-dir").trim(), "index"), "not an index");
    const r = f.rows().wt;
    assert.equal(r.bucket, "review");
    assert.match(r.dirty, /^unknown/);
  } finally { f.done(); }
});

test("an ignored file that is not build output (.env) blocks safe", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    writeFileSync(join(f.wt, ".env"), "SECRET=1\n");
    const r = f.rows().wt;
    assert.equal(r.bucket, "review");
    assert.equal(r.dirty, "clean+ignored:1");
  } finally { f.done(); }
});

test("edits that git status is told to leave out block safe", { skip: !bash && "no Git Bash" }, () => {
  for (const flag of ["--skip-worktree", "--assume-unchanged"]) {
    const f = fixture();
    try {
      git(f.wt, "update-index", flag, "a.txt");
      writeFileSync(join(f.wt, "a.txt"), "my settings\n");
      const r = f.rows().wt;
      assert.equal(r.bucket, "review", flag);
      assert.equal(r.dirty, "clean+hidden:1");
    } finally { f.done(); }
  }
});

test("a sparse checkout, whose missing files carry the same mark, stays safe", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    git(f.wt, "update-index", "--skip-worktree", "a.txt");
    rmSync(join(f.wt, "a.txt"));
    assert.equal(f.rows().wt.bucket, "safe");
  } finally { f.done(); }
});

test("a submodule commit that exists only in the worktree blocks safe", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    const allow = ["-c", "protocol.file.allow=always"];
    const src = join(f.tmp, "subsrc");
    mkdirSync(src);
    git(src, "init", "-q", "-b", "main");
    writeFileSync(join(src, "s.txt"), "s\n");
    git(src, "add", ".");
    git(src, "commit", "-q", "-m", "s");
    git(f.main, ...allow, "submodule", "add", "-q", src, "lib");
    git(f.main, "commit", "-q", "-m", "add lib");
    // A worktree of its own, whose checkout of the submodule gets a commit nothing else holds.
    git(f.main, "worktree", "remove", "--force", f.wt);
    git(f.main, "branch", "-D", "feat");
    git(f.main, "worktree", "add", "-q", "-b", "feat", f.wt);
    git(f.wt, ...allow, "submodule", "update", "--init", "-q");
    writeFileSync(join(f.wt, "lib", "new.txt"), "n\n");
    git(join(f.wt, "lib"), "add", ".");
    git(join(f.wt, "lib"), "commit", "-q", "-m", "only here");
    git(f.wt, "add", "lib");
    git(f.wt, "commit", "-q", "-m", "bump lib");
    git(f.main, "merge", "-q", "--ff-only", "feat");
    const r = f.rows().wt;
    assert.equal(r.bucket, "review");
    assert.match(r.dirty, /submodule/);
  } finally { f.done(); }
});

// Conflicts the worktree's commit with main's, starts `start` on an uncommitted edit of b.txt, and settles the conflict on
// what HEAD holds without finishing: git status shows nothing, and the edit is in the git folder alone.
function stopped(f, ...start) {
  writeFileSync(join(f.main, "b.txt"), "b\n");
  git(f.main, "add", "b.txt");
  git(f.main, "commit", "-q", "-m", "b");
  git(f.wt, "merge", "-q", "--ff-only", "main");
  for (const dir of [f.main, f.wt]) {
    writeFileSync(join(dir, "a.txt"), `${dir === f.main ? "main" : "feat"}\n`);
    git(dir, "commit", "-qam", "a");
  }
  writeFileSync(join(f.wt, "b.txt"), "my edit\n");
  assert.throws(() => git(f.wt, ...start, "main"), /Command failed/);
  git(f.wt, "checkout", "-q", "HEAD", "--", "a.txt");
  assert.equal(git(f.wt, "status", "--porcelain"), "");
}

test("a rebase that stopped and never went on blocks safe: its git folder holds the edits it put aside", { skip: !bash && "no Git Bash" }, () => {
  for (const backend of ["--merge", "--apply"]) {
    const f = fixture();
    try {
      stopped(f, "rebase", backend, "--autostash");
      const r = f.rows().wt;
      assert.deepEqual([r.dirty, r.bucket], ["clean+unfinished", "review"], backend);
    } finally { f.done(); }
  }
});

test("a merge that stopped blocks safe while it holds the edits it put aside", { skip: !bash && "no Git Bash" }, () => {
  // A reftable repository keeps MERGE_AUTOSTASH in no file. Git before 2.45 has no such format.
  const reftable = ["--ref-format=reftable"];
  const probe = mkdtempSync(join(tmpdir(), "wt audit ref-"));
  const known = spawnSync("git", ["init", "-q", ...reftable, probe]).status === 0;
  rmSync(probe, { recursive: true, force: true });
  for (const init of known ? [[], reftable] : [[]]) {
    const f = fixture({ init });
    try {
      stopped(f, "merge", "--autostash");
      // The base holds this commit too, as after a push.
      const r = f.rows({ base: "feat" }).wt;
      assert.deepEqual([r.dirty, r.bucket], ["clean+unfinished", "review"], init[0]);
    } finally { f.done(); }
  }
});

test("a submodule whose rebase stopped blocks safe too", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    const modules = join(git(f.wt, "rev-parse", "--absolute-git-dir").trim(), "modules");
    git(f.main, "init", "-q", "--bare", join(modules, "lib"));
    assert.equal(f.rows().wt.dirty, "clean");
    mkdirSync(join(modules, "lib", "rebase-merge"));
    const r = f.rows().wt;
    assert.deepEqual([r.dirty, r.bucket], ["clean+unfinished", "review"]);
  } finally { f.done(); }
});

test("a prunable worktree nested in the main checkout is reviewed, not read as main", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture({ gitignore: "node_modules/\n.env\n.claude/\n" });
  try {
    const nested = join(f.main, ".claude", "worktrees", "x");
    git(f.main, "worktree", "add", "-q", "-b", "nested", nested);
    rmSync(join(nested, ".git"));
    const r = f.rows().x;
    assert.equal(r.bucket, "review");
    assert.match(r.note, /prunable/);
  } finally { f.done(); }
});

test("a locked worktree shows its reason and is reviewed", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    git(f.main, "worktree", "lock", "--reason", "on a usb stick", f.wt);
    const r = f.rows().wt;
    assert.equal(r.bucket, "review");
    assert.match(r.note, /locked:on a usb stick/);
  } finally { f.done(); }
});

test("a path ending in a space is kept whole", { skip: (!bash && "no Git Bash") || (process.platform === "win32" && "Windows folders cannot end in a space") }, () => {
  const f = fixture();
  try {
    git(f.main, "worktree", "add", "-q", "-b", "odd", join(f.tmp, "odd wt "));
    assert.equal(f.rows()["odd wt "]?.bucket, "safe");
  } finally { f.done(); }
});

test("a PR lookup that fails shows ?, not the - of no PR, and commits stay under review", { skip: !bash && "no Git Bash" }, () => {
  const ok = fixture({ ghBody: "[]" });
  const bad = fixture({ ghBody: null });
  try {
    assert.equal(ok.rows().wt.pr, "-");
    git(bad.wt, "commit", "-q", "--allow-empty", "-m", "only here");
    const r = bad.rows().wt;
    assert.equal(r.pr, "?");
    assert.equal(r.bucket, "review");
  } finally { ok.done(); bad.done(); }
});

test("without -b the base is the remote's default branch, fetched first", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture();
  try {
    // The default branch is `trunk`; `main` is there too and holds less.
    const remote = join(f.tmp, "remote.git");
    git(f.main, "init", "-q", "--bare", "-b", "trunk", remote);
    git(f.wt, "commit", "-q", "--allow-empty", "-m", "work");
    git(f.main, "push", "-q", remote, "main", "main:trunk");
    git(f.main, "remote", "add", "origin", remote);
    git(f.main, "fetch", "-q", "origin");
    git(f.main, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    assert.deepEqual([f.rows({ base: null }).wt.bucket, f.rows({ base: null }).wt.remote], ["review", "no-remote"]);
    // Merged on the remote, which this clone has not fetched yet.
    git(f.wt, "push", "-q", remote, "feat:trunk", "feat");
    assert.equal(f.rows({ base: null }).wt.bucket, "safe");
    assert.equal(git(f.main, "rev-parse", "origin/trunk"), git(f.wt, "rev-parse", "HEAD"));
    // A push, and then one more commit, that only this folder holds.
    git(f.main, "fetch", "-q", "origin", "feat:refs/remotes/origin/feat");
    assert.equal(f.rows({ base: null }).wt.remote, "pushed");
    git(f.wt, "commit", "-q", "--allow-empty", "-m", "more");
    const r = f.rows({ base: null }).wt;
    assert.equal(r.remote, "ahead1");
    assert.equal(r.bucket, "review");
  } finally { f.done(); }
});

test("PRs are read with gh alone, not with a program that happens to be named origin", { skip: !bash && "no Git Bash" }, () => {
  const f = fixture({ ghBody: null });
  try {
    script_(join(f.tmp, "bin"), "origin", `echo '[{"number":1,"status":"MERGED","headRef":"feat"}]'`);
    assert.equal(f.rows().wt.pr, "?");
  } finally { f.done(); }
});
