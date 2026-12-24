#!/usr/bin/env node
// The lead's review after a port, driven by the update ledger
// (.empstack/update/<date>.md, the newest one unless --ledger names another).
// For each ledger block that lands somewhere it prints the upstream hunk, the
// note, and for each destination the empstack diff (`git diff <base>`), a token
// row and one checklist line for the lead to answer. A "do not take" block
// prints its note and reason. Tracked upstream files with no block come last.
//   node dev/tools/port-review.mjs [--ledger <file>] [--base HEAD] [--file <path>] [--lines 40] [--full]
// A ledger block, one per change:
//   ## <upstream key> <upstream path>[, <upstream path> ...]
//   Note: what changed in meaning, one paragraph.
//   Decision: apply | apply adapted | do not take
//   Destination: <empstack path>[, <empstack path> ...]
//   Reason: why it was adapted, or why it was not taken.
// An upstream path is the full path dev/tools/upstream.mjs prints or a tail of it.
// The upstream range is the pin in dev/UPSTREAM.json at <base> to the pin now, so a
// port that moved the pins reviews what it took. Where a pin did not move, the
// range runs to upstream's head: what a port would still take.
// --file keeps blocks whose upstream path or destination ends with <path>;
// --lines caps each hunk (--full shows all). Needs GITHUB_TOKEN=$(gh auth token)
// against GitHub's rate limit. Tokens as in dev/tools/token-report.mjs.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { compare, fileAt, named, pins, tracked, untaken } from "./upstream.mjs";
import { count, fmt, git, isMain, modelReads, parseSet, readOr, root, showAt, signed, tokenCounter } from "./measure.mjs";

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
// in dev/tools/check.mjs, a skill file naming it, or nothing.
export function entryPoint(path, { listed, manual, namedBy }) {
  if (path.startsWith("plugin/te/")) return "hook (te)";
  if (path.startsWith("plugin/agents/")) return "agent";
  const skill = /^plugin\/skills\/([^/]+)\//.exec(path)?.[1];
  if (!skill) return "?";
  if (skill === "empstack") return path.startsWith("plugin/skills/empstack/playbooks/") ? "playbook (entry skill routes)" : "entry skill";
  if (listed.includes(skill)) return "LISTED";
  if (manual.includes(skill)) return "MANUAL";
  const by = namedBy(skill);
  return by.length ? `named by ${by.slice(0, 2).join(", ")}${by.length > 2 ? ` +${by.length - 2}` : ""}` : "NONE: nothing starts it";
}

export const DECISIONS = ["apply adapted", "apply", "do not take"];
const FIELD = /^\s*(?:[-*]\s+)?(note|decision|destinations?|reason)\s*:\s*(.*)$/i;
const list = (text) => String(text ?? "").split(",").map((s) => s.replace(/`/g, "").trim()).filter((s) => s && !/^(-|none|n\/a)$/i.test(s));

// The ledger's blocks, each { key, upstream, note, decision, destinations,
// reason, problems }. A line that is not a field continues the field above it.
export function readLedger(text, keys = Object.keys(pins)) {
  const entries = [];
  let entry = null;
  let field = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(raw);
    if (heading) {
      const [, key = "", rest = ""] = /^`?([\w-]+?)`?:?(?:\s+(.*))?$/.exec(heading[1]) ?? [];
      entry = { key, upstream: list(rest), note: "", decision: "", destinations: [], reason: "", problems: [] };
      entries.push(entry);
      field = null;
      continue;
    }
    if (!entry) continue;
    const line = raw.replace(/\*\*/g, "");
    const m = FIELD.exec(line);
    if (m) {
      field = m[1].toLowerCase().replace(/s$/, "");
      entry[field === "destination" ? "destinationText" : field] = m[2].trim();
    } else if (field && line.trim()) {
      const slot = field === "destination" ? "destinationText" : field;
      entry[slot] = `${entry[slot]} ${line.trim()}`.trim();
    }
  }
  for (const e of entries) {
    e.destinations = list(e.destinationText).map((d) => /^[^\s#]+/.exec(d)?.[0]).filter(Boolean);
    delete e.destinationText;
    const said = e.decision.replace(/`/g, "").trim();
    const decision = DECISIONS.find((d) => said.toLowerCase() === d || new RegExp(`^${d}\\s*[:(,—-]`, "i").test(said));
    if (decision && !e.reason) e.reason = said.slice(decision.length).replace(/^\s*[:(,—-]\s*/, "").replace(/\)$/, "").trim();
    e.decision = decision ?? said;
    if (!keys.includes(e.key)) e.problems.push(`"${e.key}" is not an upstream in UPSTREAM.json (${keys.join(", ")})`);
    if (!e.upstream.length) e.problems.push("no upstream path after the key in the heading");
    if (!e.note) e.problems.push("no Note");
    if (!decision) e.problems.push(said ? `Decision "${said}" is not one of: apply, apply adapted, do not take` : "no Decision");
    else if (decision === "do not take" && !e.reason) e.problems.push("do not take needs a Reason");
    else if (decision !== "do not take" && !e.destinations.length) e.problems.push(`${decision} needs a Destination`);
  }
  return entries;
}

// The ledger block that covers an upstream file, matched as dev/tools/upstream.mjs --diff matches.
export const findEntry = (entries, key, filename) => entries.find((e) => e.key === key && e.upstream.some((p) => filename === p || filename.endsWith("/" + p)));

// What [file, tokens] changes add to the text the model reads: several blocks can name one file.
export const promptTokens = (changes) => [...new Map(changes.filter(([file]) => modelReads(file))).values()].reduce((n, tokens) => n + tokens, 0);

// The newest ledger: the last .md by name in `dir`, names being dates.
export function latestLedger(dir = join(root, ".empstack", "update")) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  return files.length ? join(dir, files.at(-1)) : null;
}

// The skill files (outside the skill itself and help) that name `skill` as
// **name**, /empstack:name or ../name/.
function namer() {
  const files = git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "plugin/skills/*.md"]).split("\0").filter(Boolean);
  const texts = files.map((f) => [f, readOr(join(root, f), "")]);
  return (skill) => {
    const re = new RegExp(`\\*\\*${skill}\\*\\*|/empstack:${skill}\\b|\\.\\./${skill}/`);
    return texts.filter(([f, t]) => !f.startsWith(`plugin/skills/${skill}/`) && !f.startsWith("plugin/skills/help/") && re.test(t)).map(([f]) => f.replace(/^plugin\/skills\//, ""));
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

const isFolder = (path) => path.endsWith("/") || (existsSync(join(root, path)) && statSync(join(root, path)).isDirectory());

async function main() {
  const { values: opt } = parseArgs({
    options: {
      ledger: { type: "string" },
      base: { type: "string", default: "HEAD" },
      file: { type: "string" },
      lines: { type: "string", default: "40" },
      full: { type: "boolean", default: false },
    },
  });
  const max = opt.full ? Infinity : count("lines", opt.lines);
  const ledgerFile = opt.ledger ?? latestLedger();
  if (!ledgerFile || !existsSync(ledgerFile)) {
    console.error(`no ledger${opt.ledger ? ` at ${opt.ledger}` : " in .empstack/update/"}. Write it as .claude/skills/update-empstack/SKILL.md says, or pass --ledger <file>.`);
    process.exit(1);
  }
  const entries = readLedger(readFileSync(ledgerFile, "utf8"));
  const counter = tokenCounter();
  const check = readOr(join(root, "dev", "tools", "check.mjs"), "");
  const reach = { listed: parseSet(check, "LISTED", { ENTRY: "empstack" }), manual: parseSet(check, "MANUAL"), namedBy: namer() };
  const basePins = JSON.parse(showAt(opt.base, "dev/UPSTREAM.json") ?? "{}");
  const sums = { blocks: 0, unapplied: 0, skipped: 0, problems: 0, uncovered: 0 };
  const destinations = new Set();
  const changes = [];
  const wanted = (paths) => !opt.file || paths.some((p) => p.endsWith(opt.file));

  const ranges = {};
  for (const key of Object.keys(pins)) {
    const from = basePins[key]?.commit ?? pins[key].commit;
    const moved = from !== pins[key].commit;
    const r = await compare(key, from, moved ? pins[key].commit : undefined);
    ranges[key] = { ...r, from, label: `${from.slice(0, 8)}..${r.head.slice(0, 8)} (${moved ? `ported since ${opt.base}` : "pending: pin to upstream head"}, ${r.total} commit(s))` };
  }
  console.log(`ledger ${ledgerFile}: ${entries.length} block(s)`);
  for (const [key, r] of Object.entries(ranges)) console.log(`  ${key} ${r.label}`);

  for (const e of entries) {
    if (!wanted([...e.upstream, ...e.destinations])) continue;
    sums.blocks++;
    console.log(`\n== ${e.key} ${e.upstream.join(", ")}: ${e.decision || "(no decision)"}`);
    for (const p of e.problems) console.log(`!! ${p}`);
    sums.problems += e.problems.length;
    const r = ranges[e.key];
    if (e.decision === "do not take") {
      sums.skipped++;
      console.log(`-- note\n${e.note || "(none)"}\n-- not taken: ${e.reason || "(no reason)"}`);
      continue;
    }
    const ups = [];
    for (const p of r ? e.upstream : []) {
      const f = named(r.files, p);
      const patch = f ? (f.patch ?? (await localPatch(r.pin.repo, r.from, r.head, f.filename))) : "";
      ups.push(patch);
      console.log(`-- upstream ${f ? `${f.filename} (${f.status})` : p}\n${f ? clip(patch, max) || "(no text patch)" : `(not changed in ${r.label})`}`);
    }
    console.log(`-- note\n${e.note || "(none)"}`);
    if (e.reason) console.log(`-- reason\n${e.reason}`);
    for (const dest of e.destinations) {
      const isFirst = !destinations.has(dest);
      destinations.add(dest);
      const ours = git(["diff", "--no-color", opt.base, "--", dest]);
      const folder = isFolder(dest);
      const before = folder ? null : showAt(opt.base, dest);
      const after = folder ? null : readOr(join(root, dest));
      const untrackedNew = !ours && after != null && before == null;
      if (isFirst && !ours && !untrackedNew) sums.unapplied++;
      const oursText = ours ? clip(ours, max) : untrackedNew ? `(untracked new file)\n${clip(after.replace(/^/gm, "+"), max)}` : "(no change since base: not applied yet?)";
      console.log(`-- empstack ${dest} (git diff ${opt.base})\n${oursText}`);
      const hits = vendorHits(ours || (untrackedNew ? after.replace(/^/gm, "+") : ups.join("\n")));
      let tokens = "(folder: dev/tools/token-report.mjs counts its files)";
      if (!folder) {
        const [tb, ta] = await Promise.all([counter.count(before ?? ""), counter.count(after ?? "")]);
        changes.push([dest, ta - tb]);
        tokens = signed(ta - tb);
        console.log(`tokens ${fmt(before == null ? null : tb)} -> ${fmt(after == null ? null : ta)} (${tokens})${counter.exact ? "" : " est"}`);
      }
      console.log(
        `[ ] Claude-only (${hits ? `vendor words: ${hits}` : "no vendor words"})  [ ] overlap (${e.key === "tokeneconomizer" ? "n/a" : "pstack wins over Matt"})  [ ] entry: ${entryPoint(dest, reach)}  [ ] meaning arrived  [ ] tokens ${tokens}${modelReads(dest) ? "" : " (code, not in the prompt)"}`,
      );
    }
  }

  const uncovered = Object.entries(ranges).flatMap(([key, r]) =>
    r.files.filter((f) => (tracked(key, f.filename) || untaken(key, f)) && !findEntry(entries, key, f.filename) && wanted([f.filename])).map((f) => `  ${key} ${f.status.padEnd(8)} ${f.filename}`),
  );
  sums.uncovered = uncovered.length;
  if (uncovered.length) console.log(`\n== changed upstream files with no ledger block\n${uncovered.join("\n")}`);
  console.log(
    `\n${sums.blocks} block(s): ${destinations.size} destination(s), ${sums.unapplied} with no empstack change, ${sums.skipped} not taken, ${sums.problems} ledger problem(s), ${sums.uncovered} file(s) with no block. Tokens the model reads ${signed(promptTokens(changes))}${counter.exact ? "" : " est"}.`,
  );
}

if (isMain(import.meta.url)) await main();
