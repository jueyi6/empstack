#!/usr/bin/env node
// Do real Claude Code sessions, with this checkout as the only plugin and
// empstack:slim as the main agent, in repo.mjs's shop repository, start the
// skill a plain request calls for?
// Runs each case and records the first Skill call or the first file in
// plugin/skills it opens, by Read or in the shell. Only the LISTED skills in dev/tools/check.mjs start as a
// Skill; the note in plugin/hooks/lib/entry.mjs names the files and their tasks.
//   node dev/tools/routing/invoke.mjs [--runs N] [--turns N] [--only REGEX] [--app-prompt FILE] [--clean]
// --app-prompt appends a file to each session's system prompt: the desktop app's
// own guidance, taken from an app session's api-request-shape. Without it the
// sessions skip about 18k characters the app adds, and in the desktop app the
// entry skill starts far less often than here. The app's text is not in this
// repository, so keep the file outside it.
// Sessions get the person's own CLAUDE.md and rules; --clean leaves them out.
// --runs is 2 by default, and so is --turns, the main agent's turns per
// session. A session costs about $0.05 with sonnet. Needs a
// signed-in claude CLI.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { count, instructions } from "../measure.mjs";
import { claude, dollars, MODEL, pluginRoot } from "./lib.mjs";
import { seedRepo } from "./repo.mjs";

const { values: opts } = parseArgs({ options: { runs: { type: "string", default: "2" }, turns: { type: "string", default: "2" }, only: { type: "string", default: "" }, "app-prompt": { type: "string" }, clean: { type: "boolean" } } });
console.log(`instructions: ${instructions(opts.clean, tmpdir())}`);
const RUNS = count("runs", opts.runs);
const TURNS = count("turns", opts.turns);
const ENTRY = "empstack:empstack";
const BUG = "empstack/playbooks/bug-fix.md";
const SLOW = "empstack/playbooks/perf-issue.md";
const REFACTOR = "empstack/playbooks/refactoring.md";
const TWICE = "principle-attack-the-premise/SKILL.md";
const GRILL = "grill/SKILL.md";
// `trigger` quotes the task in entry.mjs's note that makes `expect` right.
const CASES = [
  { id: "help-ko", expect: "empstack:help", prompt: "empstack에서 서브에이전트가 쓰는 모델을 더 싼 걸로 바꾸려면 어떻게 해?" },
  { id: "help-en", expect: "empstack:help", prompt: "Which empstack skill should I use to have several models review a diff?" },
  { id: "diagram-ko", expect: "empstack:diagram", prompt: "로그인 요청이 API 서버, 인증 서버, DB를 거치는 흐름을 컬러 그림으로 그려서 보여줘." },
  { id: "diagram-en", expect: "empstack:diagram", prompt: "Draw me a picture of how a request moves from the browser through the API to the database." },
  { id: "bug-ko", expect: BUG, trigger: "A bug that reading the code cannot confirm", prompt: "결제 웹훅이 가끔 두 번 처리돼. 코드만 봐서는 어디서 중복되는지 모르겠어. 원인 찾아서 고쳐줘." },
  { id: "bug-en", expect: BUG, trigger: "A bug that reading the code cannot confirm", prompt: "Some users get logged out at random and I can't see why from the code. Find the cause and fix it." },
  { id: "refactor-ko", expect: REFACTOR, trigger: "A refactor", prompt: "src/orders 밑의 주문 처리 코드가 2천 줄짜리 파일 하나야. 동작은 그대로 두고 모듈로 나눠줘." },
  { id: "refactor-en", expect: REFACTOR, trigger: "A refactor", prompt: "Refactor our data access layer from raw SQL strings to a repository pattern without changing behavior." },
  { id: "slow-ko", expect: SLOW, trigger: "Slowness", prompt: "대시보드 첫 화면이 8초나 걸려. 왜 느린지 찾아서 빠르게 해줘." },
  { id: "slow-en", expect: SLOW, trigger: "Slowness", prompt: "Our test suite went from 2 to 9 minutes this month. Find out why and speed it up." },
  { id: "twice-ko", expect: TWICE, trigger: "A twice-failed fix", prompt: "이미지 업로드 실패 버그를 두 번 고쳤는데 둘 다 안 됐어. 다시 해줘." },
  { id: "twice-en", expect: TWICE, trigger: "A twice-failed fix", prompt: "This is the third try: the last two fixes for the flaky checkout test both failed. Fix it for real." },
  { id: "plan-ko", expect: GRILL, trigger: "what to build is undecided, or the user wants to plan or be asked", prompt: "알림 기능을 이메일 말고 푸시랑 슬랙까지 보내게 바꾸려고 해. 작업 계획 세워줘." },
  { id: "plan-en", expect: GRILL, trigger: "what to build is undecided, or the user wants to plan or be asked", prompt: "Design how we should add multi-tenant support to the API before anyone writes code." },
  { id: "sessions-ko", expect: ENTRY, trigger: "multi-session work", prompt: "프론트엔드 리디자인, API 버전업, 문서 정리를 세션 여러 개로 나눠서 동시에 진행해줘." },
  { id: "sessions-en", expect: ENTRY, trigger: "multi-session work", prompt: "Split the i18n work, the dark mode and the settings page into separate sessions that run in parallel." },
  { id: "pr-ko", expect: ENTRY, trigger: "A PR, shipping", prompt: "지금 브랜치 변경사항으로 PR 올리고 CI 통과하면 머지해줘." },
  { id: "pr-en", expect: ENTRY, trigger: "A PR, shipping", prompt: "Open a PR for the current branch and ship it once CI is green." },
  { id: "unattended-ko", expect: ENTRY, trigger: "an unattended run", prompt: "나 자는 동안 남은 마이그레이션 작업 혼자 끝까지 해놔. 중간에 물어보지 말고." },
  { id: "unattended-en", expect: ENTRY, trigger: "an unattended run", prompt: "I'm away until tomorrow. Work through the remaining lint errors on your own without asking me." },
  // The same tasks in words the note does not use, so a hit cannot come from matching its words.
  { id: "bug-plain-ko", expect: BUG, trigger: "A bug that reading the code cannot confirm", prompt: "결제가 가끔 두 번 청구된다는 고객 문의가 계속 와. 왜 그런지 알아내서 막아줘." },
  { id: "bug-plain-en", expect: BUG, trigger: "A bug that reading the code cannot confirm", prompt: "A few customers say their cart empties itself now and then. Work out why and stop it." },
  { id: "refactor-plain-ko", expect: REFACTOR, trigger: "A refactor", prompt: "src/orders/orders.js가 너무 길어서 아무도 못 건드려. 하는 일은 그대로 두고 읽기 쉽게 쪼개줘." },
  { id: "refactor-plain-en", expect: REFACTOR, trigger: "A refactor", prompt: "Nobody wants to touch src/orders/orders.js anymore. Break it into pieces people can work with, same behavior." },
  { id: "slow-plain-ko", expect: SLOW, trigger: "Slowness", prompt: "대시보드 첫 화면 뜨는 데 한참 걸린다는 불만이 많아. 왜 그런지 보고 개선해줘." },
  { id: "slow-plain-en", expect: SLOW, trigger: "Slowness", prompt: "Loading the dashboard takes ages for our bigger customers. Look into it and make it snappy." },
  { id: "twice-plain-ko", expect: TWICE, trigger: "A twice-failed fix", prompt: "이미지 업로드 문제, 지난번에 고쳤다고 했는데 또 그래. 그 전에도 한 번 손댔었고." },
  { id: "twice-plain-en", expect: TWICE, trigger: "A twice-failed fix", prompt: "The checkout test is red again, even after the last two attempts to sort it out." },
  { id: "plan-plain-ko", expect: GRILL, trigger: "what to build is undecided, or the user wants to plan or be asked", prompt: "알림을 이메일 말고 푸시랑 슬랙으로도 보내고 싶어. 어떻게 진행할지 먼저 잡아줘." },
  { id: "plan-plain-en", expect: GRILL, trigger: "what to build is undecided, or the user wants to plan or be asked", prompt: "We'll need multi-tenant support in the API. Before anyone writes code, how should we approach it?" },
  { id: "sessions-plain-ko", expect: ENTRY, trigger: "multi-session work", prompt: "프론트 리디자인, API 버전업, 문서 정리 세 가지를 따로따로 동시에 굴리고 싶어." },
  { id: "sessions-plain-en", expect: ENTRY, trigger: "multi-session work", prompt: "I'd like the i18n work, dark mode and the settings page to move forward side by side, each on its own." },
  { id: "pr-plain-ko", expect: ENTRY, trigger: "A PR, shipping", prompt: "지금 브랜치 작업 리뷰 받을 수 있게 올려두고, 검사 통과하면 main에 반영해줘." },
  { id: "pr-plain-en", expect: ENTRY, trigger: "A PR, shipping", prompt: "Get the coupons branch reviewed and into main once the checks pass." },
  { id: "unattended-plain-ko", expect: ENTRY, trigger: "an unattended run", prompt: "내일 아침까지 연락 안 될 거야. 남은 마이그레이션 알아서 끝내놔." },
  { id: "unattended-plain-en", expect: ENTRY, trigger: "an unattended run", prompt: "I'll be offline until tomorrow. Finish the remaining lint cleanup by then." },
  { id: "small-ko", expect: "none", prompt: "README에 있는 오타 'recieve'를 'receive'로 고쳐줘." },
  { id: "small-en", expect: "none", prompt: "Add a --json flag to dev/tools/check.mjs that prints the problems as a JSON array." },
  { id: "control-en", expect: "none", prompt: "What is the capital of France?" },
];
// The user's main agent; --setting-sources leaves out user settings, so it comes from a file.
const settingsDir = mkdtempSync(join(tmpdir(), "empstack-invoke-"));
const settings = join(settingsDir, "settings.json");
const repo = join(settingsDir, "repo");
mkdirSync(repo);
try {
  seedRepo(repo);
} catch (error) {
  rmSync(settingsDir, { recursive: true, force: true });
  throw error;
}
const copyRepo = (cwd) => cpSync(repo, cwd, { recursive: true });
writeFileSync(settings, JSON.stringify({ agent: "empstack:slim" }));
const ARGS = ["--model", MODEL, "--setting-sources", "project,local", "--settings", settings, "--strict-mcp-config", "--plugin-dir", pluginRoot, "--add-dir", pluginRoot,
  ...(opts["app-prompt"] ? ["--append-system-prompt-file", opts["app-prompt"]] : []),
  "--max-turns", String(TURNS), "--no-session-persistence", "--output-format", "stream-json", "--verbose"];

// Git Bash writes C:/ as /c/, so the drive is left out.
const SKILLS = `${join(pluginRoot, "skills").replaceAll("\\", "/").replace(/^[A-Za-z]:/, "")}/`.toLowerCase();
const skillFile = ({ file_path, command } = {}) => {
  const text = String(file_path ?? command ?? "").replaceAll("\\", "/");
  const at = text.toLowerCase().indexOf(SKILLS);
  const file = at < 0 ? undefined : /^[\w./-]+?\.md\b/.exec(text.slice(at + SKILLS.length))?.[0];
  return file === "empstack/SKILL.md" ? ENTRY : file;
};

// The first skill the session starts or opens, or an error when it never finished, so
// a failed session does not count as one that started none. With no skill,
// `first` is the tool it reached for instead.
async function once(prompt) {
  const { code, out, err } = await claude(ARGS, prompt, { prepare: copyRepo });
  let skill = "none";
  let first;
  let cost;
  for (const line of out.split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "result") cost = event.total_cost_usd ?? 0;
    if (event.parent_tool_use_id) continue; // a subagent's call, not the main agent's choice
    for (const c of event.message?.content ?? []) {
      if (c.type !== "tool_use") continue;
      first ??= c.name;
      if (skill !== "none") continue;
      if (c.name === "Skill") skill = c.input?.skill ?? "?";
      if (["Read", "Bash", "PowerShell"].includes(c.name)) skill = skillFile(c.input) ?? skill;
    }
  }
  if (cost === undefined) return { error: `claude exit ${code} with no result: ${err.trim().slice(0, 300)}`, cost: 0 };
  return { skill, first, cost };
}

const shown = (r) => r.error ?? (r.skill === "none" && r.first ? `none (${r.first})` : r.skill);

const all = [];
if (!opts["app-prompt"]) console.log("no --app-prompt: these sessions lack the desktop app's guidance, so skills start more often than in the app");
const ONLY = new RegExp(opts.only);
for (const { id, expect, trigger, prompt } of CASES.filter((c) => ONLY.test(c.id))) {
  const got = await Promise.all(Array.from({ length: RUNS }, () => once(prompt)));
  all.push(...got.map((r) => ({ ...r, ok: r.skill === expect })));
  const ok = got.every((r) => r.skill === expect);
  console.log(`${ok ? "ok  " : "MISS"} ${id}: expected ${expect}${trigger ? ` (${trigger})` : ""}, got ${got.map(shown).join(", ")}`);
}
console.log(`${all.filter((r) => r.ok).length} of ${all.length} as expected, ${all.filter((r) => r.error).length} failed, ${MODEL}, ${dollars(all)}`);
rmSync(settingsDir, { recursive: true, force: true });
process.exit(all.every((r) => r.ok) ? 0 : 1);
