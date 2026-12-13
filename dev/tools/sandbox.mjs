// The place dev/tools/check.mjs runs the tests in: a folder whose path holds a space and
// non-ASCII letters, with the home folder, Claude config folder and temp folder inside it, so
// the tests leave nothing in the person's own, and code that leans on a default breaks here.
// Git output settings a person may have turned on are set too.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const gitConfig = { "color.ui": "always", "grep.lineNumber": "true", "grep.column": "true", "diff.noprefix": "true", "log.decorate": "full" };

export function sandbox(base = process.env) {
  const dir = mkdtempSync(join(tmpdir(), "empstack 검사-"));
  const home = join(dir, "홈 폴더");
  const temp = join(dir, "임시 폴더");
  mkdirSync(home, { recursive: true });
  mkdirSync(temp, { recursive: true });
  const env = {
    ...base,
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
  return { dir, env, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}
