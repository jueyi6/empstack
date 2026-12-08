import { test } from "node:test";
import assert from "node:assert/strict";
import { named, summary, tracked, untaken, upToDate } from "./upstream.mjs";

const PINS = {
  pstack: { repo: "o/p", path: "h/claude-code", version: "1.0", commit: "a".repeat(40), rename: { "poteto-mode": "empstack" }, skip: ["skills/make-bot-ui/", "docs/"] },
  matt: { repo: "o/m", path: "skills", version: "2.0", commit: "b".repeat(40), take: { "engineering/to-spec": "empstack/playbooks/decomposition.md" } },
  tokeneconomizer: { repo: "o/t", version: "0.1", commit: "c".repeat(40), vendor: { tokeneconomizer: "te/lib/tokeneconomizer" } },
};

test("tracked follows pstack's skills and agents, Matt's taken skills and the vendored folders, minus skip", () => {
  const t = (key, file) => tracked(key, file, PINS[key]);
  assert.equal(t("pstack", "h/claude-code/skills/poteto-mode/SKILL.md"), true);
  assert.equal(t("pstack", "h/claude-code/agents/poteto-agent.md"), true);
  assert.equal(t("pstack", "h/claude-code/skills/make-bot-ui/SKILL.md"), false);
  assert.equal(t("pstack", "h/claude-code/README.md"), false);
  assert.equal(t("pstack", "h/other/skills/x/SKILL.md"), false);
  assert.equal(t("matt", "skills/engineering/to-spec/SKILL.md"), true);
  assert.equal(t("matt", "skills/engineering/to-spec-extra/SKILL.md"), false);
  assert.equal(t("tokeneconomizer", "tokeneconomizer/trace.py"), true);
  assert.equal(t("tokeneconomizer", "README.md"), false);
});

test("untaken lists a new Matt skill outside take, and named finds a file by a tail of its path", () => {
  const added = { filename: "skills/engineering/new-one/SKILL.md", status: "added" };
  assert.equal(untaken("matt", added, PINS.matt), true);
  assert.equal(untaken("matt", { ...added, status: "modified" }, PINS.matt), false);
  assert.equal(untaken("pstack", added, PINS.pstack), false);
  const files = [{ filename: "h/claude-code/skills/a/SKILL.md" }, { filename: "h/claude-code/skills/b/SKILL.md" }];
  assert.equal(named(files, "skills/b/SKILL.md"), files[1]);
  assert.equal(named(files, "b/SKILL.md"), files[1]);
  assert.equal(named(files, "/SKILL"), undefined);
});

test("the summary lists status, upstream path and commits, and names no empstack path", () => {
  const files = [
    { filename: "h/claude-code/skills/poteto-mode/SKILL.md", status: "modified" },
    { filename: "h/claude-code/docs/guide.md", status: "modified" },
  ];
  const log = { commits: [{ sha: "d".repeat(40), subject: "feat: plan before edits" }], more: true };
  const text = summary("pstack", { pin: PINS.pstack, total: 4, head: "e".repeat(40), files }, log);
  assert.equal(
    text,
    [
      `pstack: 1 tracked file(s) changed since 1.0 @ aaaaaaaa. Upstream head eeeeeeee (1+ commit(s) touching h/claude-code).`,
      `  modified h/claude-code/skills/poteto-mode/SKILL.md`,
      `  newest first:`,
      `    dddddddd feat: plan before edits`,
      `    ... more; see https://github.com/o/p/compare/aaaaaaaaaaaa...eeeeeeeeeeee`,
    ].join("\n"),
  );
  assert.doesNotMatch(text, /skills\/empstack|->/);
  assert.equal(summary("pstack", { pin: PINS.pstack, total: 1, head: "e".repeat(40), files: [files[1]] }), null);
  assert.match(summary("matt", { pin: PINS.matt, total: 1, head: "e".repeat(40), files: [{ filename: "skills/x/new/SKILL.md", status: "added" }] }), /new upstream skill, not taken: skills\/x\/new\/SKILL\.md/);
});

test("an upstream with no tracked change counts the commits that touch its folder, not the whole repo's", () => {
  const none = { commits: [], more: false };
  assert.equal(upToDate("pstack", { pin: PINS.pstack, total: 48 }, none), "pstack: up to date for tracked files (pin 1.0 @ aaaaaaaa, 0 commit(s) touching h/claude-code since)");
  const two = { commits: [{ sha: "d".repeat(40), subject: "x" }, { sha: "f".repeat(40), subject: "y" }], more: false };
  assert.equal(upToDate("tokeneconomizer", { pin: PINS.tokeneconomizer, total: 2 }, two), "tokeneconomizer: up to date for tracked files (pin 0.1 @ cccccccc, 2 commit(s) since)");
});
