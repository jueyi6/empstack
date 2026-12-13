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

const script = join(dirname(fileURLToPath(import.meta.url)), "worktree-audit.sh");

// On Windows, the bash beside Git for Windows. System32's bash.exe is WSL's.
function findBash() {
  if (process.platform !== "win32") return "bash";
  const core = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(); // <Git>/mingw64/libexec/git-core
  const bash = join(core, "..", "..", "..", "bin", "bash.exe");
  return existsSync(bash) ? bash : null;
}
const bash = findBash();

const git = (cwd, ...args) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" });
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
    // Deleting these loses commits nothing else holds, except the squash-merged PR's own head.
    assert.deepEqual(rows["wt squashed"].slice(2, 8), ["no", "clean", "no-remote", "#10/merged", "-", "safe"]);
    assert.deepEqual(rows["wt closed"].slice(2, 8), ["no", "clean", "no-remote", "#11/closed", "-", "review"]);
    assert.deepEqual(rows["wt later"].slice(2, 8), ["no", "clean", "no-remote", "#12/merged", "-", "review"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("with Origin, which names no head commit, a merged PR's worktree is safe only while its HEAD is the pushed branch", { skip: !bash && "no Git Bash" }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "wt audit origin-"));
  try {
    const main = join(tmp, "main");
    mkdirSync(main);
    git(main, "init", "-q", "-b", "main");
    writeFileSync(join(main, "a.txt"), "a\n");
    git(main, "add", "a.txt");
    git(main, "commit", "-q", "-m", "a");
    const worktree = (name) => {
      const dir = join(tmp, name);
      git(main, "worktree", "add", "-q", "-b", name, dir);
      writeFileSync(join(dir, `${name}.txt`), "x\n");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", name);
      return dir;
    };
    // Squash-merged, so no HEAD is in main. The remote branch is what the PR merged.
    git(main, "update-ref", "refs/remotes/origin/pushed", git(worktree("pushed"), "rev-parse", "HEAD").trim());
    const after = worktree("after");
    git(main, "update-ref", "refs/remotes/origin/after", git(after, "rev-parse", "HEAD").trim());
    writeFileSync(join(after, "late.txt"), "after the merge\n");
    git(after, "add", "late.txt");
    git(after, "commit", "-q", "-m", "late");
    worktree("pruned");
    const bin = join(tmp, "bin");
    mkdirSync(bin);
    const prs = ["pushed", "after", "pruned"].map((headRef, i) => ({ number: i + 1, status: "MERGED", headRef }));
    script_(bin, "origin", `cat <<'JSON'\n${JSON.stringify(prs)}\nJSON`);
    script_(bin, "gh", "exit 1");

    const run = spawnSync(bash, [script, "-b", "main", main], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(tmp, "config") },
    });
    assert.equal(run.status, 0, run.stderr);
    const rows = Object.fromEntries(
      run.stdout.split("\n").map((l) => l.split("\t")).filter((c) => c.length === 10 && c[0] !== "SIZE").map((c) => [c[9].split("/").pop(), c]),
    );
    // Columns: SIZE AGE MERGED DIRTY REMOTE PR LAST_CHAT BUCKET NOTE WORKTREE
    assert.deepEqual(rows.pushed.slice(2, 8), ["no", "clean", "pushed", "#1/merged", "-", "safe"]);
    assert.deepEqual(rows.after.slice(2, 8), ["no", "clean", "ahead1", "#2/merged", "-", "review"]);
    assert.deepEqual(rows.pruned.slice(2, 8), ["no", "clean", "no-remote", "#3/merged", "-", "review"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// A repo with one worktree `wt` on main's own commit, so it counts as merged and,
// with nothing else in it, is safe. `ghBody` is what the fake gh prints; null fails it.
function fixture({ ghBody = "[]", gitignore = "node_modules/\n.env\n" } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "wt audit 상태-"));
  const main = join(tmp, "main");
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  writeFileSync(join(main, "a.txt"), "a\n");
  writeFileSync(join(main, ".gitignore"), gitignore);
  git(main, "add", ".");
  git(main, "commit", "-q", "-m", "a");
  const wt = join(tmp, "wt");
  git(main, "worktree", "add", "-q", "-b", "feat", wt);
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  script_(bin, "gh", ghBody === null ? "exit 1" : `echo '${ghBody}'`);
  const rows = () => {
    const run = spawnSync(bash, [script, "-b", "main", main], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(tmp, "config") },
    });
    assert.equal(run.status, 0, run.stderr);
    return Object.fromEntries(
      run.stdout.split("\n").map((l) => l.split("\t")).filter((c) => c.length === 10 && c[0] !== "SIZE")
        .map((c) => [c[9].split("/").pop(), { dirty: c[3], pr: c[5], bucket: c[7], note: c[8] }]),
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

test("a PR lookup that fails shows ?, not the - of no PR", { skip: !bash && "no Git Bash" }, () => {
  const ok = fixture({ ghBody: "[]" });
  const bad = fixture({ ghBody: null });
  try {
    assert.equal(ok.rows().wt.pr, "-");
    assert.equal(bad.rows().wt.pr, "?");
  } finally { ok.done(); bad.done(); }
});
