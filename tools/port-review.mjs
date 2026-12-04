#!/usr/bin/env node
// The lead's review after a port. For each upstream file empstack tracks that
// changed, prints the upstream hunk, the empstack hunk of the file it maps to
// (`git diff <base>`), a token row, and one checklist line for the lead to answer.
//   node tools/port-review.mjs [--base HEAD] [--file <path>] [--lines 40] [--full]
// The upstream range is the pin in UPSTREAM.json at <base> to the pin now, so a
// port that moved the pins reviews what it took. Where a pin did not move, the
// range runs to upstream's head: what a port would still take.
// --file keeps files whose upstream or empstack path ends with <path>; --lines
// caps each hunk (--full shows all). Needs GITHUB_TOKEN=$(gh auth token)
// against GitHub's rate limit. Tokens as in tools/token-report.mjs.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compare, fileAt, pins, target } from "./upstream.mjs";
import { fmt, git, isMain, modelReads, parseSet, readOr, root, showAt, signed, tokenCounter } from "./measure.mjs";

export const VENDOR = /\b(codex|copilot|cursor|gemini|gpt-?\d[\w.-]*|openai|grok|llama|mistral|deepseek|windsurf|vs ?code)\b/gi;

export function vendorHits(diff) {
  const seen = new Map();
  for (const line of String(diff ?? "").split("\n"))
    if (line.startsWith("+") && !line.startsWith("+++")) for (const m of line.matchAll(VENDOR)) seen.set(m[0].toLowerCase(), (seen.get(m[0].toLowerCase()) ?? 0) + 1);
  return [...seen].map(([w, n]) => (n > 1 ? `${w} x${n}` : w)).join(", ");
}

export function clip(diff, max) {
  const lines = String(diff ?? "").replace(/\n$/, "").split("\n").filter((l) => !/^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) )/.test(l));
  if (!Number.isFinite(max) || lines.length <= max) return lines.join("\n");
  return [...lines.slice(0, max), `... ${lines.length - max} more line(s); --full shows them`].join("\n");
}

// How the model reaches the empstack file: the entry skill, LISTED or MANUAL
// in tools/check.mjs, a skill file naming it, or nothing.
export function entryPoint(path, { listed, manual, namedBy }) {
  if (path.startsWith("te/")) return "hook (te)";
  if (path.startsWith("agents/")) return "agent";
  const skill = /^skills\/([^/]+)\//.exec(path)?.[1];
  if (!skill) return "?";
  if (skill === "empstack") return path.startsWith("skills/empstack/playbooks/") ? "playbook (entry skill routes)" : "entry skill";
  if (listed.includes(skill)) return "LISTED";
  if (manual.includes(skill)) return "MANUAL";
  const by = namedBy(skill);
  return by.length ? `named by ${by.slice(0, 2).join(", ")}${by.length > 2 ? ` +${by.length - 2}` : ""}` : "NONE: nothing starts it";
}

// The skill files (outside the skill itself and help) that name `skill` as
// **name**, /empstack:name or ../name/.
function namer() {
  const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "skills/*.md"]).split("\0").filter(Boolean);
  const texts = files.map((f) => [f, readOr(join(root, f), "")]);
  return (skill) => {
    const re = new RegExp(`\\*\\*${skill}\\*\\*|/empstack:${skill}\\b|\\.\\./${skill}/`);
    return texts.filter(([f, t]) => !f.startsWith(`skills/${skill}/`) && !f.startsWith("skills/help/") && re.test(t)).map(([f]) => f.replace(/^skills\//, ""));
  };
}

// An upstream file's diff between two commits, by `git diff --no-index`, for
// a file GitHub gave no patch for.
async function localPatch(repo, from, to, path) {
  const dir = mkdtempSync(join(tmpdir(), "empstack-port-review-"));
  try {
    const [a, b] = await Promise.all([fileAt(repo, from, path), fileAt(repo, to, path)]);
    writeFileSync(join(dir, "old"), a);
    writeFileSync(join(dir, "new"), b);
    return spawnSync("git", ["diff", "--no-index", "--no-color", "old", "new"], { cwd: dir, encoding: "utf8" }).stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { values: opt } = parseArgs({
    options: {
      base: { type: "string", default: "HEAD" },
      file: { type: "string" },
      lines: { type: "string", default: "40" },
      full: { type: "boolean", default: false },
    },
  });
  const max = opt.full ? Infinity : Number(opt.lines);
  const counter = tokenCounter();
  const check = readOr(join(root, "tools", "check.mjs"), "");
  const reach = { listed: parseSet(check, "LISTED", { ENTRY: "empstack" }), manual: parseSet(check, "MANUAL"), namedBy: namer() };
  const basePins = JSON.parse(showAt(opt.base, "UPSTREAM.json") ?? "{}");
  const sums = { files: 0, unported: 0, tokens: 0 };

  for (const key of Object.keys(pins)) {
    const from = basePins[key]?.commit ?? pins[key].commit;
    const moved = from !== pins[key].commit;
    const r = await compare(key, from, moved ? pins[key].commit : undefined);
    const tracked = r.files
      .map((f) => ({ ...f, to: target(key, f.filename) }))
      .filter((f) => f.to && (!opt.file || f.filename.endsWith(opt.file) || f.to.endsWith(opt.file)));
    const range = `${from.slice(0, 8)}..${r.head.slice(0, 8)}`;
    console.log(`\n# ${key} ${range} (${moved ? `ported since ${opt.base}` : "pending: pin to upstream head"}, ${r.total} commit(s)): ${tracked.length} tracked file(s)`);
    for (const f of tracked) {
      const up = f.patch ?? (await localPatch(r.pin.repo, from, r.head, f.filename));
      const ours = git(["diff", "--no-color", opt.base, "--", f.to]);
      const before = showAt(opt.base, f.to);
      const after = readOr(join(root, f.to));
      const [tb, ta] = await Promise.all([counter.count(before ?? ""), counter.count(after ?? "")]);
      const untracked = !ours && after != null && before == null;
      const oursText = ours ? clip(ours, max) : untracked ? `(untracked new file)\n${clip(after.replace(/^/gm, "+"), max)}` : "(no change since base: not ported yet?)";
      if (!ours && !untracked) sums.unported++;
      sums.files++;
      sums.tokens += ta - tb;
      const hits = vendorHits(ours || (untracked ? after.replace(/^/gm, "+") : up));
      console.log(`\n== ${f.filename} (${f.status}) -> ${f.to}`);
      console.log(`-- upstream\n${clip(up, max) || "(no text patch)"}`);
      console.log(`-- empstack (git diff ${opt.base})\n${oursText}`);
      console.log(`tokens ${fmt(before == null ? null : tb)} -> ${fmt(after == null ? null : ta)} (${signed(ta - tb)})${counter.exact ? "" : " est"}`);
      console.log(
        `[ ] Claude-only (${hits ? `vendor words: ${hits}` : "no vendor words"})  [ ] overlap (${key === "tokeneconomizer" ? "n/a" : "pstack wins over Matt"})  [ ] entry: ${entryPoint(f.to, reach)}  [ ] tokens ${signed(ta - tb)}${modelReads(f.to) ? "" : " (code, not in the prompt)"}`,
      );
    }
  }
  console.log(`\n${sums.files} file(s), ${sums.unported} with no empstack change, tokens ${signed(sums.tokens)}${counter.exact ? "" : " est"}.`);
}

if (isMain(import.meta.url)) await main();
