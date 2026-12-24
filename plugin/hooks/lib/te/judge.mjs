// loopguard/judge.py and the job of plugin/judge.py: asks a model whether a turn is stuck, and for the redirect when it is.
// The prompts are the Python's, word for word (te-judge.test.mjs holds them to it).
import { isObject, strip } from "./py.mjs";

const PREAMBLE =
  "You monitor an AI coding agent that is partway through ONE task in a software repo. A cheap heuristic flagged its recent process as a possible UNPRODUCTIVE LOOP. Read the leakage-safe digest of its RECENT actions and judge whether it is genuinely STUCK — repeating the same kind of edit/test/failure with no progress toward green tests, unlikely to recover if it keeps going the same way — versus still making real progress (changing failures, narrowing the problem, exploring new hypotheses).\n\nJudge ONLY the workflow from the digest; do NOT infer the task's solution or which lines to change. Favor SPARING (stuck=false) when there is any sign of progress; only return stuck=true with high confidence for a clear, repetitive dead-end.\n";
export const JUDGE = `${PREAMBLE}Return ONLY a JSON object: {"stuck": bool, "confidence": <0.0-1.0>, "reason": "<short leakage-safe justification>"}.`;
export const JUDGE_WITH_REDIRECT = PREAMBLE + "When stuck is true, also write a SHORT redirect (2-4 sentences) addressed to the agent that: (1) names the specific repetitive pattern you actually see in the digest (e.g. re-editing the same file, re-running the same test to the same failure); (2) proposes a MATERIALLY DIFFERENT next step (a different file/root-cause to consider, re-reading the failing test's expectation, verifying a new hypothesis before editing again).\nHARD CONSTRAINTS for \"nudge\": Do NOT tell it to stop, give up, or reduce effort — only redirect. Do NOT infer the task's solution, name specific line numbers to change, or reference any code/identifier you cannot see in the digest. Set \"nudge\" to \"\" when stuck is false.\nReturn ONLY a JSON object: {\"stuck\": bool, \"confidence\": <0.0-1.0>, \"reason\": \"<short leakage-safe justification>\", \"nudge\": \"<redirect or empty>\"}.";
export const WRITER =
  "You write for the loop guard of TokenEconomizer, a plugin that a coding agent's own user runs in their session. The guard found that agent in a REPETITIVE, UNPRODUCTIVE loop partway through one task in a software repo, and shows it your text as the plugin's automated feedback. The agent keeps its task and its user's instructions; the text only suggests another way to go at the same task.\nYou are given a leakage-safe digest of its RECENT ACTIONS only (tool names, shell commands, searched patterns, edited file BASENAMES, and error SIGNATURES — never file contents or the task description). Write a SHORT redirect (2-4 sentences) addressed to the agent that: (1) names the specific repetitive pattern you actually see in the digest (e.g. re-editing the same file, re-running the same test to the same failure); (2) proposes a MATERIALLY DIFFERENT next step (a different file/root-cause to consider, re-reading the failing test's expectation, verifying a new hypothesis before editing again).\nHARD CONSTRAINTS: Do NOT tell it to stop, give up, or reduce effort — only redirect. Do NOT infer the task's solution, name specific line numbers to change, or reference any code/identifier you cannot see in the digest. Output ONLY the redirect, as plain text between <redirect> and </redirect> — no preamble, no JSON, no headings. If you do not write one, answer without the tags: the guard then shows its own standard text.";

const judgePrompt = (system, digest) => `${system}\n\nRecent process digest:\n${digest}\n\nReturn the JSON verdict:`;
const writerPrompt = (digest) => `${WRITER}\n\nRecent process digest:\n${digest}\n\nWrite the redirect, between <redirect> and </redirect>:`;

const REDIRECT = /^<redirect>((?:(?!<\/?redirect>)[\s\S])+)<\/redirect>$/;
const REDIRECT_MAX = 1200;

function verdictOf(text) {
  let said;
  try {
    said = JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0]);
  } catch {}
  if (!isObject(said)) return { stuck: null, confidence: 0, reason: "" };
  return { stuck: said.stuck == null ? null : Boolean(said.stuck), confidence: Math.max(0, Math.min(1, Number(said.confidence) || 0)), reason: String(said.reason ?? "").slice(0, 160), _nudge: strip(String(said.nudge ?? "")).slice(0, REDIRECT_MAX) };
}

// Tokens at the price of fresh input, as the ledger counts them.
const weighed = ({ input_tokens = 0, cache_creation_input_tokens = 0, cache_read_input_tokens = 0, output_tokens = 0 }) =>
  input_tokens + 1.25 * cache_creation_input_tokens + 0.1 * cache_read_input_tokens + 5 * output_tokens;

// { verdict, judge, writer }: the verdict as the turn reads it, with the redirect in `_nudge`, and what each call spent. Rejects when the judge gave no reply.
// `ask` sends one prompt and resolves to { text, usage }.
export async function judged({ digest, threshold }, ask, isSinglePass) {
  const reply = await ask(judgePrompt(isSinglePass ? JUDGE_WITH_REDIRECT : JUDGE, digest));
  const { _nudge, ...verdict } = verdictOf(reply.text);
  const judge = weighed(reply.usage);
  if (!verdict.stuck || verdict.confidence < threshold) return { verdict, judge, writer: 0 };
  if (isSinglePass && _nudge) return { verdict: { ...verdict, _nudge }, judge, writer: 0 };
  // With no redirect the turn gets the guard's own text.
  const written = await ask(writerPrompt(digest)).catch(() => undefined);
  const text = strip(REDIRECT.exec(strip(written?.text ?? ""))?.[1] ?? "").slice(0, REDIRECT_MAX);
  return { verdict: { ...verdict, ...(text && { _nudge: text }) }, judge, writer: written ? weighed(written.usage) : 0 };
}
