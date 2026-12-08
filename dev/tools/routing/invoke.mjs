#!/usr/bin/env node
// Do real Claude Code sessions, with this checkout as the only plugin, start
// the skill a plain question calls for? Runs each case and records the first
// Skill call. Only the LISTED skills in dev/tools/check.mjs start this way, and
// ketchup is left out because it needs an earlier session to catch up on.
//   node dev/tools/routing/invoke.mjs [--runs N]
// --runs is 2 by default. A session costs about $0.05 with sonnet. Needs a
// signed-in claude CLI.
import { parseArgs } from "node:util";
import { claude, dollars, MODEL, pluginRoot } from "./lib.mjs";

const { values: opts } = parseArgs({ options: { runs: { type: "string", default: "2" } } });
const CASES = [
  ["help-ko", "empstack:help", "empstack에서 서브에이전트가 쓰는 모델을 더 싼 걸로 바꾸려면 어떻게 해?"],
  ["help-en", "empstack:help", "Which empstack skill should I use to have several models review a diff?"],
  ["recall-ko", "empstack:recall", "이 저장소에서 지난 며칠 동안 내가 뭘 하다 멈췄는지 정리해줘."],
  ["recall-en", "empstack:recall", "Where did I leave off on the watch-pr work over the last few sessions?"],
  ["diagram-ko", "empstack:diagram", "로그인 요청이 API 서버, 인증 서버, DB를 거치는 흐름을 컬러 그림으로 그려서 보여줘."],
  ["diagram-en", "empstack:diagram", "Draw me a picture of how a request moves from the browser through the API to the database."],
  ["sharpen-ko", "empstack:sharpen", "이 프롬프트 보내기 전에 더 깊게 다듬어줘: '우리 앱 로그인 화면 개선해줘'"],
  ["sharpen-en", "empstack:sharpen", "Make this prompt deeper before I send it to an agent: 'add caching to our API'"],
  ["entry-en", "empstack:empstack", "Add a --json flag to dev/tools/check.mjs that prints the problems as a JSON array."],
  ["control-en", "none", "What is the capital of France?"],
];
const ARGS = ["--model", MODEL, "--setting-sources", "project,local", "--strict-mcp-config", "--plugin-dir", pluginRoot, "--tools", "Skill",
  "--max-turns", "2", "--no-session-persistence", "--output-format", "stream-json", "--verbose"];

// The first skill the session starts, or an error when it never finished, so
// a failed session does not count as one that started none.
async function once(prompt) {
  const { code, out, err } = await claude(ARGS, prompt);
  let skill = "none";
  let cost;
  for (const line of out.split("\n")) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "result") cost = event.total_cost_usd ?? 0;
    for (const c of event.message?.content ?? []) if (c.type === "tool_use" && c.name === "Skill" && skill === "none") skill = c.input?.skill ?? "?";
  }
  if (cost === undefined) return { error: `claude exit ${code} with no result: ${err.trim().slice(0, 300)}`, cost: 0 };
  return { skill, cost };
}

const all = [];
for (const [id, expected, prompt] of CASES) {
  const got = await Promise.all(Array.from({ length: Number(opts.runs) }, () => once(prompt)));
  all.push(...got.map((r) => ({ ...r, ok: r.skill === expected })));
  const ok = got.every((r) => r.skill === expected);
  console.log(`${ok ? "ok  " : "MISS"} ${id}: expected ${expected}, got ${got.map((r) => r.skill ?? r.error).join(", ")}`);
}
console.log(`${all.filter((r) => r.ok).length} of ${all.length} as expected, ${all.filter((r) => r.error).length} failed, ${MODEL}, ${dollars(all)}`);
process.exit(all.every((r) => r.ok) ? 0 : 1);
