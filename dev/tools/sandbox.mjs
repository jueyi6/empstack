// The place dev/tools/check.mjs runs the tests in: a folder whose path holds a space and
// non-ASCII letters, with the home folder and Claude config folder inside it, and a temp folder
// beside it, so the tests leave nothing in the person's own, and code that leans on a default
// breaks here. The temp path has a space but no non-ASCII letter: a .cmd file written there reads
// in the console's code page, and cmd.exe cannot run one whose path is not in it.
// Git output settings a person may have turned on are set too.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const gitConfig = { "color.ui": "always", "grep.lineNumber": "true", "grep.column": "true", "diff.noprefix": "true", "log.decorate": "full", "commit.gpgsign": "false" };
// The person's own git, proxy and TokenEconomizer variables: a git hook's GIT_DIR alone would have the tests commit
// into the real repository. TE_PYTHON only says which Python runs the tests.
const theirs = /^(?:GIT_|TE_(?!PYTHON$)|TOKENECONOMIZER_|(?:https?|all|no)_proxy$)/i;

export function sandbox(base = process.env) {
  const dir = mkdtempSync(join(tmpdir(), `empstack 검사-${process.pid}-`));
  const home = join(dir, "홈 폴더");
  const temp = mkdtempSync(join(tmpdir(), `empstack temp-${process.pid}-`));
  mkdirSync(home, { recursive: true });
  const env = {
    ...Object.fromEntries(Object.entries(base).filter(([name]) => !theirs.test(name))),
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: join(dir, "claude 설정"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    GIT_AUTHOR_NAME: "empstack check",
    GIT_AUTHOR_EMAIL: "check@empstack.invalid",
    GIT_COMMITTER_NAME: "empstack check",
    GIT_COMMITTER_EMAIL: "check@empstack.invalid",
    GIT_CONFIG_COUNT: String(Object.keys(gitConfig).length),
    ...Object.fromEntries(Object.entries(gitConfig).flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
  };
  // A TokenEconomizer process a test left running may still be writing, so a removal is retried.
  const gone = (path) => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  // What the tests left in the temp folder. Not Node's shared compile cache, nor the folder of a dev/tests/temp.mjs
  // that a process still held when its test file ended.
  const left = () => readdirSync(temp).filter((name) => name !== "node-compile-cache" && !name.startsWith("empstack temp-"));
  return { dir, temp, env, left, remove: () => (gone(dir), gone(temp)) };
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH";
  }
};

// Deletes what checks that were killed left in `base`: the folders named after a process that is gone.
export function removeLeftovers(base = tmpdir()) {
  for (const name of readdirSync(base)) {
    const pid = /^(?:empstack temp|empstack 검사|empstack-module)-(\d+)-/.exec(name)?.[1];
    if (!pid || isAlive(Number(pid))) continue;
    // One that will not go now waits for the next check.
    try {
      rmSync(join(base, name), { recursive: true, force: true });
    } catch {}
  }
}
