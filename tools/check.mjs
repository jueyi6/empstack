#!/usr/bin/env node
// Lint for the empstack tree, then its tests. Run from the repo root:
//   node tools/check.mjs [--lint-only]
import { cpSync, readFileSync, readdirSync, statSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { parseSwitches } from "../hooks/lib/switches.mjs";
import { ENTRY, readRouting, routingProblems } from "./playbook-graph.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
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
  /\bgrandchild(ren)?\b/i,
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

// Frontmatter fields, each a `key: value` line. A block scalar (`key: >`) takes
// the indented lines below it. Any other line fails `file`, so no YAML form gets
// past a budget unread.
function frontmatter(text, file) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fields = {};
  let block;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) {
      block = /^[>|][+-]?$/.test(kv[2]) ? kv[1] : undefined;
      fields[kv[1]] = block ? "" : kv[2].replace(/^"(.*)"$/, "$1");
    } else if (block && /^\s+\S/.test(line)) fields[block] = `${fields[block]} ${line.trim()}`.trimStart();
    else if (line.trim() && file) fail(file, `frontmatter line not read: ${line.trim()}`);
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
  const fm = frontmatter(readFileSync(file, "utf8"), file);
  if (!fm) {
    fail(file, "no frontmatter");
    continue;
  }
  if (fm.name !== name) fail(file, `frontmatter name "${fm.name}" does not match folder`);
  if (!fm.description) fail(file, "no description");
  const hidden = fm["disable-model-invocation"] === "true";
  const description = fm.description ?? "";
  if (LISTED.has(name)) {
    if (hidden) fail(file, "a LISTED skill must be model-invocable");
    if (description.length > LISTING_BUDGET) fail(file, `description ${description.length} chars, budget ${LISTING_BUDGET}`);
  } else if (!hidden) fail(file, "missing disable-model-invocation: true, or add it to LISTED in tools/check.mjs");
}
for (const name of [...LISTED, ...MANUAL]) if (!skills.includes(name)) fail(join(root, "tools", "check.mjs"), `no skill named ${name}`);

const agents = readdirSync(join(root, "agents")).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
for (const name of agents) {
  const file = join(root, "agents", `${name}.md`);
  const length = frontmatter(readFileSync(file, "utf8"), file)?.description?.length ?? 0;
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

const routing = readRouting(root);
const entry = routing.texts.get(ENTRY);
const entryFile = routing.files.get(ENTRY);
if (entry.length > ENTRY_BUDGET) fail(entryFile, `${entry.length} chars, budget ${ENTRY_BUDGET}`);
if (!/^## Unattended runs\r?$/m.test(entry)) fail(entryFile, "the session-start note points to an Unattended runs section");

// tools/playbook-graph.mjs proves the routing graph from the entry skill's stage
// step through every playbook.
for (const p of routingProblems(routing)) fail(routing.files.get(p.node), p.message);

const leafOf = (title) => "principle-" + title.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/\s+/g, "-");
for (const m of entry.matchAll(/^- \*\*([^*]+?)\.\*\*|^- \*\*([^*]+?)\*\* \(`([^`]+)`\)/gm)) {
  const leaf = m[3] ?? leafOf(m[1]);
  if (!skills.includes(leaf)) fail(entryFile, `principle leaf ${leaf} missing`);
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
  for (const f of files)
    if (!existsSync(join(root, f))) fail(join(root, f), "missing; update SWITCHES in tools/check.mjs");
    else if (!readFileSync(join(root, f), "utf8").includes(`Switch: ${name}`)) fail(join(root, f), `no \`Switch: ${name}\` line`);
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

// Claude Code keeps its config in CLAUDE_CONFIG_DIR when that is set, so code
// that builds the home folder's .claude path by hand reads the wrong folder.
const HAND_BUILT_CLAUDE_DIR = [
  /homedir\(\)\s*,\s*["']\.claude["']/, // Node
  /(?<!CLAUDE_CONFIG_DIR:-)\$\{?HOME\}?\/\.claude\b/, // shell
  /expanduser\(\s*["']~[\\/]\.claude/, // Python
];
// te/ is upstream code, so a hit there is fixed by a patch in UPSTREAM.json.
const codeFiles = ["hooks", "skills", "tools", "te"].flatMap((dir) => walk(join(root, dir))).filter((f) =>
  /\.(mjs|js|ts|sh|py)$/.test(f),
);
for (const file of codeFiles) {
  if (relative(root, file).split(sep).join("/") === "hooks/lib/home.mjs") continue;
  readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
    if (HAND_BUILT_CLAUDE_DIR.some((re) => re.test(line)))
      fail(file, `line ${i + 1}: builds ~/.claude by hand, which ignores CLAUDE_CONFIG_DIR. Use claudeDir() from hooks/lib/home.mjs, \${CLAUDE_CONFIG_DIR:-$HOME/.claude} in shell, or trace.claude_projects_dir() in te/ through an UPSTREAM.json patch`);
  });
}

for (const f of [".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", "hooks/hooks.json", "UPSTREAM.json"]) {
  try {
    const json = JSON.parse(readFileSync(join(root, f), "utf8"));
    if (json.modules?.length > 1) fail(join(root, f), "Claude Code loads one hooks module per plugin and refuses the whole plugin over a second one; register every handler from hooks/module.tsx");
  } catch (e) {
    fail(join(root, f), `invalid JSON: ${e.message}`);
  }
}

// The version is the pstack version the tree is ported from, so it moves only
// when pstack's does. A manifest that does not parse is reported above.
const manifest = (f) => {
  try {
    return JSON.parse(readFileSync(join(root, f), "utf8"));
  } catch {
    return {};
  }
};
const version = manifest(".claude-plugin/plugin.json").version;
const pstackVersion = manifest("UPSTREAM.json").pstack?.version ?? "";
if (version !== pstackVersion) fail(join(root, ".claude-plugin", "plugin.json"), `version "${version}" must be pstack's ${pstackVersion} from UPSTREAM.json`);

// The vendored TokenEconomizer carries every patch UPSTREAM.json lists.
for (const { file, from, to } of JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8")).tokeneconomizer?.patch ?? []) {
  const text = existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "";
  if (!text.includes(to) || text.includes(from)) fail(join(root, file), "lacks its UPSTREAM.json patch; apply it, or rerun tools/vendor-tokeneconomizer.mjs");
}

// A file that starts with #! is run directly, so git must store it executable,
// and only such a file. Vendored code keeps upstream's modes.
const index = execFileSync("git", ["ls-files", "--stage", "-z", "--", ":!te"], { cwd: root, encoding: "utf8" });
for (const entry of index.split("\0")) {
  const [, mode, path] = /^(100644|100755) \S+ \d\t(.+)$/s.exec(entry) ?? [];
  const file = path && join(root, path);
  if (!file || !existsSync(file)) continue;
  const shebang = readFileSync(file, "latin1").startsWith("#!");
  if (shebang !== (mode === "100755"))
    fail(file, shebang ? "starts with #! but is stored without the execute bit (git update-index --chmod=+x)" : "is stored executable but has no #! line (git update-index --chmod=-x)");
}

if (process.argv.includes("--lint-only")) report();

// Every test file in the tree, new ones too. te/ is upstream's, and statechart's
// tests need its own packages.
const tests = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.test.mjs", "*.test.ts", ":!te", ":!skills/statechart"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter((f) => f && existsSync(join(root, f)))
  .map((f) => join(root, f));
// The tests run where code that leans on a default breaks: home and Claude config
// folders whose paths hold a space and non-ASCII letters, and git output settings
// a user may have turned on.
const hostile = mkdtempSync(join(tmpdir(), "empstack 검사-"));
const home = join(hostile, "홈 폴더");
const gitConfig = { "color.ui": "always", "grep.lineNumber": "true", "grep.column": "true", "diff.noprefix": "true", "log.decorate": "full" };
const testEnv = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  CLAUDE_CONFIG_DIR: join(hostile, "claude 설정"),
  GIT_AUTHOR_NAME: "empstack check",
  GIT_AUTHOR_EMAIL: "check@empstack.invalid",
  GIT_COMMITTER_NAME: "empstack check",
  GIT_COMMITTER_EMAIL: "check@empstack.invalid",
  GIT_CONFIG_COUNT: String(Object.keys(gitConfig).length),
  ...Object.fromEntries(Object.entries(gitConfig).flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])),
};
mkdirSync(home, { recursive: true });
const testRun = spawnSync(process.execPath, ["--test", ...tests], { stdio: "inherit", env: testEnv });
rmSync(hostile, { recursive: true, force: true });
if (testRun.status !== 0) problems.push("node --test failed");

// hooks/test/*.test.tsx run the hooks module in Claude Code's own engine.
// `claude plugin test` takes every *.test.ts under the folder it is given,
// watch-pr's node tests too, so it gets a copy holding the manifest and hooks/.
// CI has no claude, so they run on a maintainer's machine.
if (spawnSync("claude", ["--version"], { windowsHide: true }).status === 0) {
  const copy = mkdtempSync(join(tmpdir(), "empstack-module-"));
  cpSync(join(root, ".claude-plugin", "plugin.json"), join(copy, ".claude-plugin", "plugin.json"));
  cpSync(join(root, "hooks"), join(copy, "hooks"), { recursive: true });
  const moduleRun = spawnSync("claude", ["plugin", "test", copy], { stdio: "inherit", windowsHide: true });
  rmSync(copy, { recursive: true, force: true });
  if (moduleRun.status !== 0) problems.push("claude plugin test failed");
} else console.log("skipped hooks/test/*.test.tsx: claude is not on PATH");

report();

function report() {
  if (problems.length) {
    console.log(problems.join("\n"));
    console.log(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`ok: ${skills.length} skills, entry ${entry.length} chars, listing ${frontmatter(entry).description.length}, session start ${sessionStart.length}`);
  process.exit(0);
}
