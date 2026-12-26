#!/usr/bin/env node
// Lint for the empstack tree, then its tests, the type check of plugin/hooks and the module test.
// Run from the repo root:
//   node dev/tools/check.mjs [--lint-only] [--skip-node-tests]
// The last line names a check that could not run, such as the module test where claude is not on PATH.
// EMPSTACK_REQUIRE_MODULE_TEST=1 fails that skip instead, for a release; where CI is set (GitHub does) so does the type check's.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { CLAUDE_CALLS, parseSwitches } from "../../plugin/hooks/lib/switchboard.mjs";
import { CONTEXT_TOOL_DESCRIPTION } from "../../plugin/hooks/lib/compaction.mjs";
import { frontmatter } from "./frontmatter.mjs";
import { ENTRY, readRouting, routingProblems } from "./playbook-graph.mjs";
import { hooksTypecheck, knownErrors } from "./hooks-typecheck.mjs";
import { scriptsTypecheck } from "./scripts-typecheck.mjs";
import { pictures } from "../readme-art/tokens.mjs";
import { typeProblems } from "./install-smoke.mjs";
import { claudeSync } from "./routing/lib.mjs";
import { moduleTest } from "./module-test.mjs";
import { removeLeftovers, sandbox } from "./sandbox.mjs";
import { quietRun } from "./quiet-run.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pluginRoot = join(root, "plugin");
const ENTRY_BUDGET = 4000; // the entry skill, read once per task
const LISTING_BUDGET = 150; // each listed skill's description, in the model's skill listing
const AGENT_BUDGET = 250; // each agent description, in the Agent tool's description
const SESSION_START_BUDGET = 1305; // the session-start hook's note with no switchboard
const TOOL_BUDGET = 660; // the adaptive-autocompact tool's description, loaded at session start under the default adaptive autocompact: on
// Who starts each skill. The model's skill listing shows only LISTED, for
// plain questions asked outside an empstack run. MANUAL starts only when the
// person types /empstack:<name>. The entry skill reaches every other skill by path.
const LISTED = new Set([ENTRY, "help", "diagram", "adaptive-autocompact", "prompt-overlay"]);
const MANUAL = new Set([
  // They change the person's setup or settings.
  "setup", "language", "secret-masking", "te-config", "te-toolprune", "te-repos",
  // They show state the person asked to see.
  "te-status", "te-microskills",
  // The person picks up earlier work: the model had no call to start it.
  "recall",
  // The person's own prompt, before they send it.
  "sharpen",
  // They rework something of the person's on request: the repo's agent-facing
  // docs, rules and skills.
  "no-prose",
]);
const problems = [];
const fail = (file, message) => problems.push(`${relative(root, file).split(sep).join("/")}: ${message}`);

const FORBIDDEN = [
  /\bcursor-team-kit\b/i,
  /\bBugbot\b/i,
  /\bgrok\b/i,
  /\bgpt-\d/i,
  /\.cursor\//,
  /\.mdc\b/,
  /\bgeneralPurpose\b/,
  /\bAskQuestion\b/,
  /\bpoteto-mode\b/,
  // Renamed to worker; only the old size line it read is kept, in switchboard.mjs.
  /\bpoteto-agent\b(?! autocompact")/,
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
  /\bchild[-\s]+(ticket|issue)s?\b/i,
  /\bside sessions?\b/i,
  /\bthe delegates?\b/i,
  /\borchestration level\b/i,
];
// Files allowed to name upstream things: the setup skill (it migrates the old
// rule file), and the scripts taken from upstream.
const EXEMPT = [/^plugin\/skills\/setup\/SKILL\.md$/, /^plugin\/skills\/[^/]+\/scripts\//];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const readFrontmatter = (text, file) => frontmatter(text, (line) => fail(file, `frontmatter line that YAML does not read as written, quote its value: ${line}`));

const skillsDir = join(pluginRoot, "skills");
const skills = readdirSync(skillsDir).filter((n) => statSync(join(skillsDir, n)).isDirectory());

for (const name of skills) {
  const file = join(skillsDir, name, "SKILL.md");
  if (!existsSync(file)) {
    fail(join(skillsDir, name), "no SKILL.md");
    continue;
  }
  const fm = readFrontmatter(readFileSync(file, "utf8"), file);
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
  } else if (!hidden) fail(file, "missing disable-model-invocation: true, or add it to LISTED in dev/tools/check.mjs");
}
for (const name of [...LISTED, ...MANUAL]) if (!skills.includes(name)) fail(join(root, "dev", "tools", "check.mjs"), `no skill named ${name}`);

const agents = readdirSync(join(pluginRoot, "agents")).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
for (const name of agents) {
  const file = join(pluginRoot, "agents", `${name}.md`);
  const length = readFrontmatter(readFileSync(file, "utf8"), file)?.description?.length ?? 0;
  if (length > AGENT_BUDGET) fail(file, `description ${length} chars, budget ${AGENT_BUDGET}`);
}

// setup offers to write this agent as the person's main agent; nothing routes to it.
const setupFile = join(skillsDir, "setup", "SKILL.md");
const mainAgent = /"agent": "empstack:([\w-]+)"/.exec(readFileSync(setupFile, "utf8"))?.[1];
if (!agents.includes(mainAgent)) fail(setupFile, mainAgent ? `agent ${mainAgent} has no plugin/agents/${mainAgent}.md` : 'no "agent": "empstack:<name>" line to write');

// The routing benchmark asks for every skill and agent at least twice, so a
// description change that confuses one shows up in dev/tools/routing/descriptions.mjs.
const requestsFile = join(root, "dev", "tools", "routing", "requests.jsonl");
const asked = new Map([...skills.map((n) => `skill:${n}`), ...agents.filter((n) => n !== mainAgent).map((n) => `agent:${n}`)].map((id) => [id, 0]));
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

const sessionStartFile = join(root, "dev", "tests", "hooks", "fixtures", "session-start.expected");
const sessionStart = JSON.parse(readFileSync(sessionStartFile, "utf8")).hookSpecificOutput.additionalContext;
if (sessionStart.length > SESSION_START_BUDGET) fail(sessionStartFile, `${sessionStart.length} chars, budget ${SESSION_START_BUDGET}`);
if (CONTEXT_TOOL_DESCRIPTION.length > TOOL_BUDGET) fail(join(pluginRoot, "hooks", "lib", "compaction.mjs"), `adaptive-autocompact tool description ${CONTEXT_TOOL_DESCRIPTION.length} chars, budget ${TOOL_BUDGET}`);

const routing = readRouting(pluginRoot);
const entry = routing.texts.get(ENTRY);
const entryFile = routing.files.get(ENTRY);
if (entry.length > ENTRY_BUDGET) fail(entryFile, `${entry.length} chars, budget ${ENTRY_BUDGET}`);
if (!/^\*\*How closely you follow this\.\*\*/m.test(entry)) fail(entryFile, "the session-start note leaves how closely to follow it to a How closely you follow this paragraph");

for (const p of routingProblems(routing)) fail(routing.files.get(p.node), p.message);

const leafOf = (title) => "principle-" + title.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/\s+/g, "-");
const buildFile = join(skillsDir, ENTRY, "references", "build.md");
for (const m of readFileSync(buildFile, "utf8").matchAll(/^- \*\*([^*]+?)\.\*\*|^- \*\*([^*]+?)\*\* \(`([^`]+)`\)/gm)) {
  const leaf = m[3] ?? leafOf(m[1]);
  if (!skills.includes(leaf)) fail(buildFile, `principle leaf ${leaf} missing`);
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
    fail(join(skillsDir, name, "SKILL.md"), "nothing starts this skill: name it from the entry skill or a playbook, or add it to LISTED or MANUAL in dev/tools/check.mjs");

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

// build.md's Defaults hold the reach rule, the one rule of the removed
// laziness-protocol leaf that changed what a model did in an A/B run, and
// the only trigger of **blast-radius**, so a trim must keep both.
const reachLine = readFileSync(buildFile, "utf8").split(/\r?\n/).find((l) => l.includes("→ **blast-radius**")) ?? "";
if (!(reachLine.includes("Before you edit") && reachLine.includes("A small diff that leaves a caller broken is unfinished")))
  fail(buildFile, "lacks the reach rule line: Before you edit … A small diff that leaves a caller broken is unfinished … → **blast-radius**");

// worker.md repeats the PR body rule of playbooks/opening-a-pr.md for workers that never read it.
const prRule = (file, re) => {
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((l) => re.test(l)) ?? "";
  return { limit: /(\d+) lines at most/.exec(line)?.[1], headings: [...line.matchAll(/`(?:## )?([A-Z][A-Za-z ]+)`/g)].map((m) => m[1]).join(", ") };
};
const workerFile = join(skillsDir, "empstack", "worker.md");
const prFile = join(skillsDir, "empstack", "playbooks", "opening-a-pr.md");
const workerPr = prRule(workerFile, /^- PR body:/);
const playbookPr = prRule(prFile, /^Title: /);
if (!workerPr.limit || workerPr.limit !== playbookPr.limit || workerPr.headings !== playbookPr.headings)
  fail(workerFile, `its PR body rule (${workerPr.limit} lines at most: ${workerPr.headings}) differs from playbooks/opening-a-pr.md (${playbookPr.limit} lines at most: ${playbookPr.headings})`);

const SWITCHES = {
  "bug-fix": ["plugin/skills/empstack/playbooks/bug-fix.md"],
  feature: ["plugin/skills/empstack/references/subagents.md"],
  refactoring: ["plugin/skills/empstack/playbooks/refactoring.md"],
  "perf-issue": ["plugin/skills/empstack/playbooks/perf-issue.md"],
  hillclimb: ["plugin/skills/empstack/playbooks/hillclimb.md"],
  "autopilot owner": ["plugin/skills/empstack/playbooks/autopilot-full.md"],
  watcher: ["plugin/skills/empstack/playbooks/autonomous-run.md"],
  "artifact parser": ["plugin/skills/empstack/playbooks/investigation.md"],
  "swarm workers": ["plugin/skills/empstack/references/subagents.md", "plugin/skills/empstack/playbooks/autopilot-full.md"],
  verifier: ["plugin/skills/empstack/playbooks/shipping.md", "plugin/skills/empstack/playbooks/autopilot-full.md", "plugin/skills/figure-it-out/SKILL.md"],
  "bug reviewer": ["plugin/hooks/lib/finish.mjs"],
  "visual-parity workers": ["plugin/skills/empstack/playbooks/visual-parity.md"],
  "arena runners": ["plugin/skills/arena/SKILL.md"],
  "arena cross-judge": ["plugin/skills/arena/SKILL.md"],
  "interrogate reviewers": ["plugin/skills/interrogate/SKILL.md"],
  "comment-sicko": ["plugin/skills/no-comments/SKILL.md"],
  explorer: ["plugin/skills/how/SKILL.md", "plugin/skills/grill/SKILL.md"],
  research: ["plugin/skills/research/SKILL.md"],
  "history reader": ["plugin/skills/recall/SKILL.md", "plugin/skills/automate-me/SKILL.md"],
  "record investigator": ["plugin/skills/recall/SKILL.md"],
  "feature reader": ["plugin/skills/maintain-verification-skill/SKILL.md"],
  "trail reviewer": ["plugin/skills/show-me-your-work/SKILL.md"],
  "figure-it-out workers": ["plugin/skills/figure-it-out/SKILL.md"],
  "upstream reader": [".claude/skills/update-empstack/SKILL.md"],
  "upstream port": [".claude/skills/update-empstack/SKILL.md"],
};
for (const [name, files] of Object.entries(SWITCHES)) {
  for (const f of files)
    if (!existsSync(join(root, f))) fail(join(root, f), "missing; update SWITCHES in dev/tools/check.mjs");
    else if (!readFileSync(join(root, f), "utf8").includes(`Switch: ${name}`)) fail(join(root, f), `no \`Switch: ${name}\` line`);
}

const template = /```\r?\n(# empstack switchboard[\s\S]*?)```/.exec(readFileSync(setupFile, "utf8"))?.[1];
if (!template) fail(setupFile, "switchboard template not found");
else {
  const written = parseSwitches(template).models;
  const wanted = ["default", CLAUDE_CALLS, ...Object.keys(SWITCHES)];
  for (const name of wanted) if (!written.has(name)) fail(setupFile, `switchboard template lacks "${name}"`);
  for (const [name, value] of written) {
    if (!wanted.includes(name)) fail(setupFile, `switchboard template names unknown switch "${name}"`);
    else if (Array.isArray(value) || value.model !== "auto" || value.autocompact !== undefined) fail(setupFile, `switchboard template sets "${name}" to ${JSON.stringify(value)}, not auto`);
  }
}

const textFiles = [...walk(skillsDir), ...walk(join(pluginRoot, "agents")), ...walk(join(pluginRoot, "hooks"))].filter((f) =>
  /\.(md|mjs|json|ts|tsx|mts)$/.test(f),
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
    for (const m of line.matchAll(/`Switch: ([^`]+)`/g)) {
      const name = m[1].replace(/ (<[a-z]+>|\d+)$/, "");
      if (name !== "<name>" && name !== "default" && !(name in SWITCHES)) fail(file, `line ${i + 1}: unknown switch "${name}"`);
    }
    for (const m of line.matchAll(/\]\((\.{1,2}\/[^)#\s]+|[A-Za-z0-9_.-]+\/[^)#\s:]+|[A-Za-z0-9_-]+\.md)(#[^)]*)?\)/g)) {
      if (!existsSync(resolve(dirname(file), m[1]))) fail(file, `line ${i + 1}: broken link ${m[1]}`);
    }
    // A path in backticks is read from the file that names it, as a link is.
    for (const m of line.matchAll(/`((?:\.\.\/|(?:scripts|references|playbooks)\/)[^`\s<*{]*)(?=[`\s])/g)) {
      if (!existsSync(resolve(dirname(file), m[1]))) fail(file, `line ${i + 1}: ${m[1]} is not there from this file's folder`);
    }
    for (const m of line.matchAll(/\.\.\/([a-z0-9-]+)\/SKILL\.md/g)) {
      if (!skills.includes(m[1])) fail(file, `line ${i + 1}: no skill ${m[1]}`);
    }
    for (const m of line.matchAll(/\bempstack:([a-z0-9-]+)/g)) {
      if (!skills.includes(m[1]) && !agents.includes(m[1]))
        fail(file, `line ${i + 1}: no skill empstack:${m[1]}`);
    }
  });
}

// The READMEs and docs/ count the skills and playbooks, and docs/development lists every runnable tool.
const unlisted = skills.length - LISTED.size;
const playbookCount = readdirSync(join(skillsDir, "empstack", "playbooks")).filter((f) => f.endsWith(".md")).length;
const principles = skills.filter((s) => s.startsWith("principle-")).length;
const COUNTS = {
  "README.md": [[/shows (\d+) of (\d+) skills, and the other (\d+)/, [LISTED.size, skills.length, unlisted]], [/one of (\d+) playbooks/, [playbookCount]], [/All (\d+) playbooks and (\d+) skills/, [playbookCount, skills.length]]],
  "README.ko.md": [[/(\d+)개 중 (\d+)개만 보이고, 나머지 (\d+)개/, [skills.length, LISTED.size, unlisted]], [/플레이북 (\d+)개 중/, [playbookCount]], [/플레이북 (\d+)개와 스킬 (\d+)개/, [playbookCount, skills.length]]],
  "docs/features.md": [[/listing shows (\d+) skills/, [LISTED.size]], [/The other (\d+) skills and commands/, [unlisted]]],
  "docs/features.ko.md": [[/목록에는 (\d+)개만/, [LISTED.size]], [/나머지 스킬과 명령 (\d+)개/, [unlisted]]],
  "docs/playbooks-and-skills.md": [[/^(\d+) short rules/m, [principles]]],
  "docs/playbooks-and-skills.ko.md": [[/짧은 규칙 (\d+)개/, [principles]]],
};
for (const [name, counts] of Object.entries(COUNTS)) {
  const file = join(root, name);
  const text = readFileSync(file, "utf8");
  for (const [re, want] of counts) {
    const got = re.exec(text)?.slice(1).map(Number);
    if (!got || got.join() !== want.join()) fail(file, `${re} gives ${got?.join(", ") ?? "nothing"}; the plugin folder gives ${want.join(", ")}`);
  }
}
// The picture of the first request is drawn from the README's token table.
try {
  for (const { path, svg } of pictures(root)) {
    const file = join(root, path);
    if (!existsSync(file) || readFileSync(file, "utf8").replace(/\r/g, "") !== svg) fail(file, "differs from the README's token table: run node dev/readme-art/tokens.mjs");
  }
} catch (e) {
  fail(join(root, "README.md"), e.message);
}
const toolsDir = join(root, "dev", "tools");
const runnable = readdirSync(toolsDir).filter((f) => /\.(mjs|py)$/.test(f) && !f.endsWith(".test.mjs") && readFileSync(join(toolsDir, f), "utf8").startsWith("#!"));
for (const name of ["docs/development.md", "docs/development.ko.md"]) {
  const file = join(root, name);
  const text = readFileSync(file, "utf8");
  for (const tool of runnable) if (!text.includes(`| \`dev/tools/${tool}\` |`)) fail(file, `the layout table lacks dev/tools/${tool}`);
}

// Claude Code keeps its config in CLAUDE_CONFIG_DIR when that is set, so code
// that builds the home folder's .claude path by hand reads the wrong folder.
const HAND_BUILT_CLAUDE_DIR = [
  /\b\w*home(?:dir\(\))?\s*,\s*["']\.claude["']/, // a home folder joined with .claude, in Node or Python
  /(?<!CLAUDE_CONFIG_DIR:-)\$\{?HOME\}?\/\.claude\b/, // shell
  /expanduser\(\s*["']~[\\/]\.claude/, // Python
];
// Where empstack's own files are has one definition, which the command hooks and the
// hooks module both call: two copies drifted apart once (b5582ec). TokenEconomizer's
// Python and shell cannot import it, so dev/tests/hooks/te.test.mjs runs them against it.
const OWN_FILE = /["'`/\\](switches\.md|language\.json|\.tokeneconomizer)["'`]|\$\{[^}]*\}[\\/](\.claude)`/;
const PATHS = "plugin/hooks/lib/paths.mjs";
// proxy.mjs runs from a copy outside the plugin, so it imports nothing.
const STANDALONE = "plugin/mcp-proxy/proxy.mjs";
// A hit in te/ is fixed in te/ itself, marked with a `# empstack:` comment, unless it is left as upstream has it here, with why.
const AS_UPSTREAM = {
  // Reached only when plugin/te/lib is missing. Upstream's test_copilot_and_vscode_plugin_copies_find_the_core
  // moves HOME but keeps its conftest's CLAUDE_CONFIG_DIR, so reading that variable here fails it.
  "plugin/te/scripts/te_bootstrap.py": "out.extend(_known_marketplace_sources(os.path.join(user_home,",
};
const codeFiles = ["plugin/hooks", "plugin/skills", "plugin/mcp-proxy", "plugin/te", "dev/tools", "dev/tests"].flatMap((dir) => walk(join(root, dir))).filter((f) =>
  /\.(mjs|js|ts|tsx|sh|py)$/.test(f),
);
for (const file of codeFiles) {
  const path = relative(root, file).split(sep).join("/");
  if (path === PATHS || path === STANDALONE) continue;
  const isJs = /\.(mjs|js|ts|tsx)$/.test(path) && !path.startsWith("dev/tests/") && !path.includes(".test.");
  readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
    // Python that cannot import trace.claude_projects_dir() falls back to the home folder on the line that reads the variable.
    const isFallback = (path.endsWith(".py") && line.includes("CLAUDE_CONFIG_DIR")) || (path in AS_UPSTREAM && line.trim().startsWith(AS_UPSTREAM[path]));
    if (!isFallback && HAND_BUILT_CLAUDE_DIR.some((re) => re.test(line)))
      fail(file, `line ${i + 1}: builds ~/.claude by hand, which ignores CLAUDE_CONFIG_DIR. Use claudeDir() from plugin/hooks/lib/home.mjs, \${CLAUDE_CONFIG_DIR:-$HOME/.claude} in shell, or trace.claude_projects_dir() in te/ with a \`# empstack:\` comment`);
    const own = isJs && line.match(OWN_FILE);
    if (own) fail(file, `line ${i + 1}: builds the path of ${own[1] ?? own[2]} by hand. Call its function in ${PATHS} (home.mjs and language-file.mjs pass it Node's home folder)`);
  });
}

for (const f of ["plugin/.claude-plugin/plugin.json", ".claude-plugin/marketplace.json", "plugin/hooks/hooks.json", "dev/UPSTREAM.json"]) {
  try {
    const json = JSON.parse(readFileSync(join(root, f), "utf8"));
    if (json.modules?.length > 1) fail(join(root, f), "Claude Code loads one hooks module per plugin and refuses the whole plugin over a second one; register every handler from plugin/hooks/module.tsx");
  } catch (e) {
    fail(join(root, f), `invalid JSON: ${e.message}`);
  }
}

// The version is the pstack version the tree is ported from, with one more
// number for each release of empstack's own changes on it (0.15.49.1), and
// CHANGELOG.md has its entry. A manifest that does not parse is reported above.
const manifest = (f) => {
  try {
    return JSON.parse(readFileSync(join(root, f), "utf8"));
  } catch {
    return {};
  }
};
const version = manifest("plugin/.claude-plugin/plugin.json").version;
const pstackVersion = manifest("dev/UPSTREAM.json").pstack?.version ?? "";
if (version !== pstackVersion && !(version?.startsWith(`${pstackVersion}.`) && /^[1-9]\d*$/.test(version.slice(pstackVersion.length + 1))))
  fail(join(pluginRoot, ".claude-plugin", "plugin.json"), `version "${version}" must be pstack's ${pstackVersion} from dev/UPSTREAM.json, or ${pstackVersion}.<n> for a release of empstack's own changes`);
else if (!readFileSync(join(root, "CHANGELOG.md"), "utf8").includes(`\n## ${version} (`))
  fail(join(root, "CHANGELOG.md"), `has no "## ${version} (<date>)" entry for the version in plugin/.claude-plugin/plugin.json`);

// CI runs the gate on the Node most people use as well as the oldest supported, and fails a runner
// with no Python where it would skip the TokenEconomizer tests and stay green.
const workflowFile = join(root, ".github", "workflows", "check.yml");
const workflow = readFileSync(workflowFile, "utf8");
if (!/^\s*node: \[.*\b24\b.*\]\s*$/m.test(workflow)) fail(workflowFile, "the check job's matrix does not run Node 24");
if (!/^\s*EMPSTACK_REQUIRE_TE: ["']?1["']?\s*$/m.test(workflow)) fail(workflowFile, "the check job does not set EMPSTACK_REQUIRE_TE: 1, so a runner with no Python skips the TokenEconomizer tests");

// The marketplace installs plugin/ alone, so dev/ and the repo's other files stay out of an install.
const marketSource = manifest(".claude-plugin/marketplace.json").plugins?.[0]?.source;
if (marketSource !== "./plugin") fail(join(root, ".claude-plugin", "marketplace.json"), `the plugin's source is ${JSON.stringify(marketSource)}; it must be "./plugin"`);

// A file that starts with #! is run directly, so git must store it executable,
// and only such a file. Vendored code keeps upstream's modes.
const index = execFileSync("git", ["ls-files", "--stage", "-z", "--", ":!plugin/te"], { cwd: root, encoding: "utf8" });
for (const entry of index.split("\0")) {
  const [, mode, path] = /^(100644|100755) \S+ \d\t(.+)$/s.exec(entry) ?? [];
  const file = path && join(root, path);
  if (!file || !existsSync(file)) continue;
  const shebang = readFileSync(file, "latin1").startsWith("#!");
  if (shebang !== (mode === "100755"))
    fail(file, shebang ? "starts with #! but is stored without the execute bit (git update-index --chmod=+x)" : "is stored executable but has no #! line (git update-index --chmod=-x)");
}

// plugin/ and dev/ hold only text. A NUL byte makes git show a file as binary, so its diff cannot be reviewed and grep skips it.
for (const path of execFileSync("git", ["ls-files", "-z", "--", "plugin", "dev"], { cwd: root, encoding: "utf8" }).split("\0")) {
  const file = path && join(root, path);
  if (file && existsSync(file) && readFileSync(file).includes(0)) fail(file, 'has a NUL byte, so git shows it as binary. Write it as an escape such as "\\0"');
}

const skipped = [];
if (process.argv.includes("--lint-only")) {
  skipped.push("tests, typechecks and module test: --lint-only");
  report();
}

const tests = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.test.mjs", "*.test.ts", ":!plugin/te"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter((f) => f && existsSync(join(root, f)))
  .map((f) => join(root, f));
// The tests run where code that leans on a default breaks: home, Claude config and
// temp folders whose paths hold a space and non-ASCII letters, and git output settings a user may have turned on.
removeLeftovers();
const box = sandbox();
const stop = new AbortController();
let stopped;
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]])
  process.once(signal, () => {
    stopped = code;
    stop.abort();
  });
const testRun = process.argv.includes("--skip-node-tests") ? { status: 0 } : await quietRun("node --test", process.execPath, ["--test", ...tests], { env: box.env, signal: stop.signal }, undefined, true);
if (testRun.verdict && !stopped) console.log(testRun.verdict);
const left = box.left();
box.remove();
if (stopped) process.exit(stopped);
if (testRun.status !== 0) problems.push("node --test failed");
else if (left.length) problems.push(`tests left ${left.length} in the temp folder: ${left.slice(0, 10).join(", ")}. Import dev/tests/temp.mjs in the test that makes them, or delete them there`);

// A check that could not run is named on the last line, and fails where the environment says it must run.
const mustRun = (name, why, required) => (required ? problems.push(`${name} did not run (${why}) and ${required} is set`) : skipped.push(`${name}: ${why}`));

const types = hooksTypecheck();
if (types.skipped) mustRun("hooks typecheck", types.skipped, process.env.CI && "CI");
else for (const e of types.errors) problems.push(`plugin/hooks/${e.file}: ${e.code} ${e.message}`);

// Claude Code checks against its own declarations, which the stub does not hold all of; an install refuses what it finds.
const engine = claudeSync(["--version"], { timeout: 30_000 }).status === 0 && claudeSync(["plugin", "validate", pluginRoot], { encoding: "utf8", timeout: 120_000 });
if (!engine) mustRun("Claude Code's type check", "claude is not on PATH");
else if (/hooks modules are turned off here/.test(`${engine.stdout}${engine.stderr}`)) mustRun("Claude Code's type check", "hooks modules are turned off here");
else problems.push(...typeProblems(engine, knownErrors(join(root, "dev", "types", "engine-known-errors.txt"))));

const scriptTypes = scriptsTypecheck();
if (scriptTypes.skipped) mustRun("scripts typecheck", scriptTypes.skipped, process.env.CI && "CI");
else if (scriptTypes.failed) problems.push(scriptTypes.failed);

const moduleResult = await moduleTest({ signal: stop.signal });
if (stopped) process.exit(stopped);
if (moduleResult.verdict) console.log(moduleResult.verdict);
if (moduleResult.skipped) {
  console.log(`skipped dev/tests/hooks/module.test.tsx: ${moduleResult.skipped}`);
  mustRun("module test", moduleResult.skipped, process.env.EMPSTACK_REQUIRE_MODULE_TEST === "1" && "EMPSTACK_REQUIRE_MODULE_TEST=1");
} else if (moduleResult.failed) problems.push(moduleResult.failed);

report();

function report() {
  if (problems.length) {
    console.log(problems.join("\n"));
    console.log(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`ok: ${skills.length} skills, entry ${entry.length} chars, listing ${frontmatter(entry).description.length}, session start ${sessionStart.length}, tool ${CONTEXT_TOOL_DESCRIPTION.length}${skipped.length ? ` (skipped, ${skipped.join("; ")})` : ""}`);
  process.exit(0);
}
