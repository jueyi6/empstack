#!/usr/bin/env node
// Lint for the empstack tree. Run from the repo root: node tools/check.mjs
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { parseSwitches } from "../hooks/lib/switches.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = "empstack";
// Character budgets for text every session or every task pays for.
const ENTRY_BUDGET = 9500; // the entry skill, read once per task
const LISTING_BUDGET = 150; // each listed skill's description, in the model's skill listing
const AGENT_BUDGET = 250; // each agent description, in the Agent tool's description
const SESSION_START_BUDGET = 560; // the session-start hook's note
// Who starts each skill. The model's skill listing shows only LISTED, for
// plain questions asked outside an empstack run. MANUAL starts only when the
// person types /empstack:<name>. The entry skill reaches every other skill by path.
const LISTED = new Set([ENTRY, "help", "recall", "ketchup", "diagram"]);
const MANUAL = new Set([
  // They change the person's setup or settings.
  "setup", "language", "te-config", "te-toolprune", "te-repos",
  // They show state the person asked to see.
  "te-status", "te-microskills",
  // It maintains empstack itself.
  "update-empstack",
  // They rework something of the person's on request: a prompt, a description,
  // a catch-up as video, or this chat's lessons as skill edits.
  "sharpen", "reframe", "ketchup-video", "reflect",
]);
const problems = [];
const fail = (file, message) => problems.push(`${relative(root, file).split(sep).join("/")}: ${message}`);

// Words that mean a line was written for another harness or vendor.
const FORBIDDEN = [
  /\bcursor-team-kit\b/i,
  /\bBugbot\b/i,
  /\bgemini\b/i,
  /\bgrok\b/i,
  /\bgpt-\d/i,
  /\.cursor\//,
  /\.mdc\b/,
  /\bgeneralPurpose\b/,
  /\bAskQuestion\b/,
  /\bpoteto-mode\b/,
  /\bsetup-pstack\b/,
  /\bpstack-models\b/,
  /\bempstack-models\b/,
  /\binherit-parent\b/,
  /setup-matt-pocock-skills/,
  /\bmattpocock-skills:/,
  /\bgrill-with-docs\b/,
  /\bcontrol-(ui|cli)\b/,
  /\/deslop\b/,
  /docs\/harness/,
  /docs\/guide/,
  // Terms GLOSSARY.md says to avoid.
  /\bnested (sub)?agents?\b/i,
  /\bsub-subagents?\b/i,
  /\bparent chat\b/i,
  /\broot agent\b/i,
  /\bchild (agent|session)s?\b/i,
  /\bside sessions?\b/i,
  /\bthe delegates?\b/i,
  /\borchestration level\b/i,
];
// Files allowed to name upstream things: the maintainer runbook, the setup
// skill (it migrates the old rule file), and the scripts taken from upstream.
const EXEMPT = [/^skills\/update-empstack\//, /^skills\/setup\/SKILL\.md$/, /^skills\/[^/]+\/scripts\//];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2];
  }
  return fields;
}

const skillsDir = join(root, "skills");
const skills = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory());

for (const name of skills) {
  const file = join(skillsDir, name, "SKILL.md");
  if (!existsSync(file)) {
    fail(join(skillsDir, name), "no SKILL.md");
    continue;
  }
  const fm = frontmatter(readFileSync(file, "utf8"));
  if (!fm) {
    fail(file, "no frontmatter");
    continue;
  }
  if (fm.name !== name) fail(file, `frontmatter name "${fm.name}" does not match folder`);
  if (!fm.description) fail(file, "no description");
  const hidden = fm["disable-model-invocation"] === "true";
  const description = fm.description.replace(/^"(.*)"$/, "$1");
  if (LISTED.has(name)) {
    if (hidden) fail(file, "a LISTED skill must be model-invocable");
    if (description.length > LISTING_BUDGET) fail(file, `description ${description.length} chars, budget ${LISTING_BUDGET}`);
  } else if (!hidden) fail(file, "missing disable-model-invocation: true, or add it to LISTED in tools/check.mjs");
}
for (const name of [...LISTED, ...MANUAL]) if (!skills.includes(name)) fail(join(root, "tools", "check.mjs"), `no skill named ${name}`);

const agents = readdirSync(join(root, "agents")).map((f) => f.replace(/\.md$/, ""));
for (const name of agents) {
  const file = join(root, "agents", `${name}.md`);
  const length = frontmatter(readFileSync(file, "utf8"))?.description?.length ?? 0;
  if (length > AGENT_BUDGET) fail(file, `description ${length} chars, budget ${AGENT_BUDGET}`);
}

// The routing benchmark asks for every skill and agent at least twice, so a
// description change that confuses one shows up in tools/routing/descriptions.mjs.
const requestsFile = join(root, "tools", "routing", "requests.jsonl");
const asked = new Map([...skills.map((n) => `skill:${n}`), ...agents.map((n) => `agent:${n}`)].map((id) => [id, 0]));
const requestIds = new Set();
readFileSync(requestsFile, "utf8").trim().split(/\r?\n/).forEach((line, i) => {
  let r;
  try {
    r = JSON.parse(line);
  } catch (e) {
    return fail(requestsFile, `line ${i + 1}: ${e.message}`);
  }
  if (requestIds.has(r.id)) fail(requestsFile, `line ${i + 1}: id ${r.id} is used twice`);
  requestIds.add(r.id);
  if (!asked.has(r.expected)) fail(requestsFile, `line ${i + 1}: no skill or agent ${r.expected}`);
  else asked.set(r.expected, asked.get(r.expected) + 1);
});
for (const [id, n] of asked) if (n < 2) fail(requestsFile, `${id} has ${n} request(s); add one in Korean and one in English`);

const sessionStartFile = join(root, "hooks", "test", "fixtures", "session-start.expected");
const sessionStart = JSON.parse(readFileSync(sessionStartFile, "utf8")).hookSpecificOutput.additionalContext;
if (sessionStart.length > SESSION_START_BUDGET) fail(sessionStartFile, `${sessionStart.length} chars, budget ${SESSION_START_BUDGET}`);

const entry = readFileSync(join(skillsDir, ENTRY, "SKILL.md"), "utf8");
if (entry.length > ENTRY_BUDGET) fail(join(skillsDir, ENTRY, "SKILL.md"), `${entry.length} chars, budget ${ENTRY_BUDGET}`);
if (!/^## Unattended runs\r?$/m.test(entry))
  fail(join(skillsDir, ENTRY, "SKILL.md"), "the session-start note points to an Unattended runs section");

// The stage step comes first, and its catalog names every playbook once, each
// under one stage in the order a task moves through them.
const entryFile = join(skillsDir, ENTRY, "SKILL.md");
if (entry.match(/^## .+$/m)?.[0].trim() !== "## 1. Name the stage") fail(entryFile, "the first section must be ## 1. Name the stage");
const STAGES = ["Wayfind", "Decide", "Decompose", "Build", "Ship", "Any stage"];
const stageStep = entry.split(/^## /m)[1] ?? "";
const catalog = [...stageStep.matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\)/gm)].map((m) => [m[1], m[2].split(", ")]);
if (catalog.map(([stage]) => stage).join() !== STAGES.join()) fail(entryFile, `the stages must be ${STAGES.join(", ")}, in that order`);
const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const cataloged = catalog.flatMap(([, titles]) => titles.map(slug));
const playbooks = readdirSync(join(skillsDir, ENTRY, "playbooks")).map((f) => f.replace(/\.md$/, ""));
for (const name of cataloged) if (!playbooks.includes(name)) fail(entryFile, `the catalog names ${name}, but there is no playbooks/${name}.md`);
for (const name of playbooks)
  if (cataloged.filter((n) => n === name).length !== 1) fail(entryFile, `playbooks/${name}.md must be under exactly one stage`);

// Every playbook, and figure-it-out, ends with a **Next:** line. Each bold name
// in it is a playbook, a stage (any of its playbooks) or a skill, and following
// those names from Wayfinder reaches Shipping.
const stagePlaybooks = new Map(catalog.map(([stage, titles]) => [stage, titles.map(slug)]));
const nextFiles = [...playbooks.map((p) => [p, join(skillsDir, ENTRY, "playbooks", `${p}.md`)]), ["figure-it-out", join(skillsDir, "figure-it-out", "SKILL.md")]];
const nextOf = new Map();
for (const [name, file] of nextFiles) {
  const last = readFileSync(file, "utf8").trimEnd().split(/\r?\n/).at(-1);
  if (!last.startsWith("**Next:** ")) {
    fail(file, "must end with a **Next:** line naming what comes after it");
    continue;
  }
  const to = [];
  for (const [, named] of last.slice("**Next:** ".length).matchAll(/\*\*([^*]+)\*\*/g)) {
    if (stagePlaybooks.has(named)) to.push(...stagePlaybooks.get(named));
    else if (playbooks.includes(slug(named)) || skills.includes(named)) to.push(slug(named));
    else fail(file, `its Next line names ${named}, which is no playbook, stage or skill`);
  }
  nextOf.set(name, to);
}
const reachable = new Set(["wayfinder"]);
for (const name of reachable) for (const to of nextOf.get(name) ?? []) reachable.add(to);
if (!reachable.has("shipping")) fail(join(skillsDir, ENTRY, "playbooks", "wayfinder.md"), "following the Next lines from Wayfinder must reach Shipping");

const leafOf = (title) => "principle-" + title.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/\s+/g, "-");
for (const m of entry.matchAll(/^- \*\*([^*]+?)\.\*\*|^- \*\*([^*]+?)\*\* \(`([^`]+)`\)/gm)) {
  const leaf = m[3] ?? leafOf(m[1]);
  if (!skills.includes(leaf)) fail(join(skillsDir, ENTRY, "SKILL.md"), `principle leaf ${leaf} missing`);
}

// A skill that is neither LISTED nor MANUAL starts only when a skill the model
// already runs names it: **name**, /empstack:name, ../name/, or a principle
// title. help names every skill, so its links count for nothing.
const named = (name) => {
  const text = walk(join(skillsDir, name)).filter((f) => f.endsWith(".md")).map((f) => readFileSync(f, "utf8")).join("\n");
  const out = [...text.matchAll(/\*\*([a-z0-9-]+)\*\*|\/empstack:([a-z0-9-]+)|\.\.\/([a-z0-9-]+)\/|\b(principle-[a-z0-9-]+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
  return [...out, ...[...text.matchAll(/^- \*\*([^*]+?)\.\*\*/gm)].map((m) => leafOf(m[1]))];
};
const reached = new Set(LISTED);
for (const name of reached) if (name !== "help") for (const next of named(name)) if (skills.includes(next)) reached.add(next);
for (const name of skills)
  if (!reached.has(name) && !MANUAL.has(name))
    fail(join(skillsDir, name, "SKILL.md"), "nothing starts this skill: name it from the entry skill or a playbook, or add it to LISTED or MANUAL in tools/check.mjs");

// The tracker seeds share every heading and Wayfinding label, so a skill that
// names one finds it in whichever seed a repo copied.
const seedShape = (seed) => {
  const text = readFileSync(join(skillsDir, "setup-tracker", seed), "utf8").replace(/\r/g, "");
  const wayfinding = text.split("\n## Wayfinding operations\n")[1] ?? "";
  return JSON.stringify([text.match(/^## .+$/gm), wayfinding.match(/^- \*\*[^*]+\*\*/gm)]);
};
const seeds = ["issue-tracker-github.md", "issue-tracker-gitlab.md", "issue-tracker-local.md"];
for (const seed of seeds.slice(1))
  if (seedShape(seed) !== seedShape(seeds[0]))
    fail(join(skillsDir, "setup-tracker", seed), `headings or Wayfinding labels differ from ${seeds[0]}`);

// Every spawn point names its switch, and the switchboard lists exactly these.
const SWITCHES = {
  "bug-fix": ["skills/empstack/playbooks/bug-fix.md"],
  feature: ["skills/empstack/playbooks/feature.md"],
  refactoring: ["skills/empstack/playbooks/refactoring.md"],
  "perf-issue": ["skills/empstack/playbooks/perf-issue.md"],
  hillclimb: ["skills/empstack/playbooks/hillclimb.md"],
  "autopilot owner": ["skills/empstack/playbooks/autopilot-full.md"],
  watcher: ["skills/empstack/playbooks/autonomous-run.md"],
  "artifact parser": ["skills/empstack/playbooks/trace-forensics.md", "skills/empstack/playbooks/runtime-forensics.md"],
  "transcript reader": ["skills/empstack/playbooks/worktree-cleanup.md", "skills/empstack/playbooks/session-pickup.md"],
  "swarm workers": ["skills/swarm/SKILL.md", "skills/empstack/playbooks/autopilot-full.md"],
  verifier: ["skills/empstack/playbooks/shipping.md", "skills/empstack/playbooks/autopilot-full.md"],
  "visual-parity workers": ["skills/empstack/playbooks/visual-parity.md"],
  "arena runners": ["skills/arena/SKILL.md"],
  "arena cross-judge": ["skills/arena/SKILL.md", "skills/empstack/playbooks/eval.md"],
  "interrogate reviewers": ["skills/interrogate/SKILL.md"],
  "comment-sicko": ["skills/no-comments/SKILL.md"],
  explorer: ["skills/how/SKILL.md", "skills/grill/SKILL.md"],
  research: ["skills/research/SKILL.md", "skills/empstack/playbooks/wayfinder.md"],
  "history reader": ["skills/recall/SKILL.md", "skills/automate-me/SKILL.md"],
  "record investigator": ["skills/recall/SKILL.md"],
  "feature reader": ["skills/maintain-verification-skill/SKILL.md"],
  "trail reviewer": ["skills/show-me-your-work/SKILL.md"],
  "figure-it-out workers": ["skills/figure-it-out/SKILL.md"],
};
for (const [name, files] of Object.entries(SWITCHES)) {
  for (const f of files) if (!readFileSync(join(root, f), "utf8").includes(`Switch: ${name}`)) fail(join(root, f), `no \`Switch: ${name}\` line`);
}

// Setup writes a switchboard with these switches and `default`, all at `auto`.
const setupFile = join(skillsDir, "setup", "SKILL.md");
const template = /```\r?\n(# empstack switchboard[\s\S]*?)```/.exec(readFileSync(setupFile, "utf8"))?.[1];
if (!template) fail(setupFile, "switchboard template not found");
else {
  const written = parseSwitches(template).models;
  const wanted = ["default", ...Object.keys(SWITCHES)];
  for (const name of wanted) if (!written.has(name)) fail(setupFile, `switchboard template lacks "${name}"`);
  for (const [name, value] of written) {
    if (!wanted.includes(name)) fail(setupFile, `switchboard template names unknown switch "${name}"`);
    else if (value !== "auto") fail(setupFile, `switchboard template sets "${name}" to ${JSON.stringify(value)}, not auto`);
  }
}

const textFiles = [...walk(skillsDir), ...walk(join(root, "agents")), ...walk(join(root, "hooks"))].filter((f) =>
  /\.(md|mjs|json)$/.test(f),
);
for (const file of textFiles) {
  const rel = relative(root, file).split(sep).join("/");
  const text = readFileSync(file, "utf8");
  const exempt = EXEMPT.some((re) => re.test(rel));
  let fenced = false;
  text.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced && file.endsWith(".md")) return;
    if (!exempt) for (const re of FORBIDDEN) if (re.test(line)) fail(file, `line ${i + 1}: forbidden term ${re}`);
    if (!file.endsWith(".md")) return;
    // A `Switch:` line must name a switch from SWITCHES, a seat number or `<n>` allowed.
    for (const m of line.matchAll(/`Switch: ([^`]+)`/g)) {
      const name = m[1].replace(/ (<[a-z]+>|\d+)$/, "");
      if (name !== "<name>" && !(name in SWITCHES)) fail(file, `line ${i + 1}: unknown switch "${name}"`);
    }
    // Relative markdown links must resolve.
    for (const m of line.matchAll(/\]\((\.{1,2}\/[^)#\s]+|[A-Za-z0-9_.-]+\/[^)#\s:]+|[A-Za-z0-9_-]+\.md)(#[^)]*)?\)/g)) {
      if (/^https?:/.test(m[1])) continue;
      if (!existsSync(resolve(dirname(file), m[1]))) fail(file, `line ${i + 1}: broken link ${m[1]}`);
    }
    // `../name/SKILL.md` pointers must name a real skill.
    for (const m of line.matchAll(/\.\.\/([a-z0-9-]+)\/SKILL\.md/g)) {
      if (!skills.includes(m[1])) fail(file, `line ${i + 1}: no skill ${m[1]}`);
    }
    // /empstack:name and empstack:name references must name a real skill or agent.
    for (const m of line.matchAll(/\bempstack:([a-z0-9-]+)/g)) {
      if (!skills.includes(m[1]) && !agents.includes(m[1]))
        fail(file, `line ${i + 1}: no skill empstack:${m[1]}`);
    }
  });
}

for (const f of [".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", "hooks/hooks.json", "UPSTREAM.json"]) {
  try {
    const json = JSON.parse(readFileSync(join(root, f), "utf8"));
    if (json.modules?.length > 1) fail(join(root, f), "Claude Code loads one hooks module per plugin; put every handler in hooks/tools.ts");
  } catch (e) {
    fail(join(root, f), `invalid JSON: ${e.message}`);
  }
}

// The vendored TokenEconomizer carries every patch UPSTREAM.json lists.
for (const { file, from, to } of JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).tokeneconomizer?.patch ?? []) {
  const text = existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "";
  if (!text.includes(to) || text.includes(from)) fail(join(root, file), "lacks its UPSTREAM.json patch; apply it, or rerun tools/vendor-tokeneconomizer.mjs");
}

// A file that starts with #! is run directly, so git must store it executable,
// and only such a file. Vendored code keeps upstream's modes.
const index = execFileSync("git", ["ls-files", "--stage", "-z", "--", ":!vendor"], { cwd: root, encoding: "utf8" });
for (const entry of index.split("\0")) {
  const [, mode, path] = /^(100644|100755) \S+ \d\t(.+)$/s.exec(entry) ?? [];
  const file = path && join(root, path);
  if (!file || !existsSync(file)) continue;
  const shebang = readFileSync(file, "latin1").startsWith("#!");
  if (shebang !== (mode === "100755"))
    fail(file, shebang ? "starts with #! but is stored without the execute bit (git update-index --chmod=+x)" : "is stored executable but has no #! line (git update-index --chmod=-x)");
}

const testsIn = (dir, suffix) => readdirSync(dir).filter((f) => f.endsWith(suffix)).map((f) => join(dir, f));
const tests = [
  ...testsIn(join(root, "hooks", "test"), ".test.mjs"),
  ...testsIn(join(root, "skills", "empstack", "scripts", "watch-pr"), ".test.ts"),
  ...testsIn(join(root, "skills", "diagram", "scripts"), ".test.mjs"),
];
const testRun = spawnSync(process.execPath, ["--test", ...tests], { stdio: "inherit" });
if (testRun.status !== 0) problems.push("node --test failed");

if (problems.length) {
  console.log(problems.join("\n"));
  console.log(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`ok: ${skills.length} skills, entry ${entry.length} chars, listing ${frontmatter(entry).description.length}, session start ${sessionStart.length}`);
