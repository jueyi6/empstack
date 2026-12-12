// loopguard/state.py and rules.py: the failure-loop signals of one run of tool calls, when they count as stuck, and the
// redirect. A state is the plain object the session document stores.
import { ERR, SPACE, TEST_RUN } from "./patterns.mjs";
import { baseName, clip, fixed, lines, matchesGlob, round, strip } from "./py.mjs";

export const spiral = () => ({ turns: 0, edit_counts: {}, edit_order: [], error_outputs: 0, test_runs: 0, fail_sigs: {}, repeated_fail_sigs: 0, recent: [] });

const CANON = new Map(Object.entries({
  bash: "bash", shell: "bash", powershell: "bash", read: "view", view: "view", grep: "grep", glob: "glob", edit: "edit", multiedit: "edit",
  str_replace: "edit", apply_patch: "edit", write: "create", create: "create",
}));
// The guard's word for a tool. `roles` are the `tool_roles` setting's [pattern, built-in tool] pairs.
export function canonTool(name, roles = []) {
  const low = (name || "").toLowerCase();
  return CANON.get(roles.find(([pattern]) => matchesGlob(low, pattern))?.[1] ?? low) ?? (name || "?");
}

const EDITS = new Set(["edit", "create"]);
const CONTENT = new Set(["view", "grep", "glob"]);
export const isEdit = (tool) => EDITS.has(tool);
const own = (counts, key) => (Object.hasOwn(counts, key) ? counts[key] : 0);
const add = (counts, key) => Object.defineProperty(counts, key, { value: own(counts, key) + 1, enumerable: true, configurable: true, writable: true });
const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const editChurn = (st) => Math.max(0, ...Object.values(st.edit_counts));
const editedFiles = (st) => Object.keys(st.edit_counts).length;
export const timesEdited = (st, file) => own(st.edit_counts, file);
// The share of failures that repeat an earlier one.
const stagnation = (st) => (sum(st.fail_sigs) ? st.repeated_fail_sigs / sum(st.fail_sigs) : 0);

const VARYING = new RegExp(`0x[0-9a-f]+|\\p{Nd}+|/[^${SPACE}]+`, "gu");
// Names the first failing line by what it says without numbers, addresses and paths: two runs that fail the same way get one name.
function failureSignature(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of strip(lines(text).find((line) => ERR.test(line))?.replace(VARYING, "") ?? "")) {
    const code = c.codePointAt(0);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("").slice(0, 10);
}

const firstOf = (args, ...keys) => keys.map((key) => args[key]).find(Boolean);
const GAPS = new RegExp(`[${SPACE}]+`, "gu");

function editedBy(args) {
  const paths = Array.isArray(args.paths) && args.paths.length ? args.paths : [firstOf(args, "path", "filePath", "file_path", "relative_path")];
  return [...new Set(paths.filter((p) => typeof p === "string").map(baseName))].filter(Boolean);
}

// What one finished call adds to a state. `failed` is undefined when the agent did not say, and then the output's own markers decide.
export function reading({ tool, args, command, text }, failed) {
  const files = EDITS.has(tool) ? editedBy(args) : [];
  let action = tool;
  if (files.length) action = `edit ${files.join(", ")}`;
  else if (command) action = `$ ${clip(strip(command).replace(GAPS, " "), 90)}`;
  else if (tool === "grep" || tool === "glob") action = `${tool} ${clip(String(args.pattern || ""), 40)}`;
  else if (tool === "view") action = `view ${baseName(String(firstOf(args, "path", "file_path") ?? ""))}`;
  const canFail = CONTENT.has(tool) ? failed === true : failed !== false;
  return { files, action, isTest: Boolean(command) && TEST_RUN.test(command), failure: text && canFail && ERR.test(text) ? failureSignature(text) : undefined };
}

// Adds one call to the state. `wrote` names the files its shell command wrote.
export function count(st, { files, action, isTest, failure }, wrote) {
  st.turns++;
  for (const file of [...files, ...wrote]) {
    st.edit_order.push(file);
    add(st.edit_counts, file);
  }
  if (isTest) st.test_runs++;
  if (failure) {
    st.error_outputs++;
    if (st.fail_sigs[failure]) st.repeated_fail_sigs++;
    add(st.fail_sigs, failure);
  }
  const edits = wrote.length ? `  [edits ${wrote.slice(0, 4).join(", ")}${wrote.length > 4 ? ", ..." : ""}]` : "";
  st.recent = [...st.recent, `${String(st.turns).padStart(3)}: ${action}${failure ? `  [err#${failure}]` : ""}${edits}`].slice(-40);
}

export const snapshot = (st) => ({
  turns: st.turns, edit_churn: editChurn(st), distinct_edit_files: editedFiles(st), error_outputs: st.error_outputs, test_runs: st.test_runs,
  stagnation: round(stagnation(st), 3), repeated_fail_sigs: st.repeated_fail_sigs,
});

// What the judge reads: the recent actions and error signatures, and never file contents. `tests` says how the last check went.
export function digest(st, envelope, tests) {
  const head =
    `turns=${st.turns} edit_churn=${editChurn(st)} distinct_edit_files=${editedFiles(st)} error_outputs=${st.error_outputs} test_runs=${st.test_runs} ` +
    `repeated_identical_failures=${st.repeated_fail_sigs} stagnation=${fixed(stagnation(st), 2)}`;
  const context = envelope
    ? `\nrepo_context: tasks here usually RESOLVE within ~${fixed(envelope)} turns; this trajectory is at ${st.turns} turns = ${fixed(st.turns / envelope, 1)}x that typical length. ${tests} ` +
      "A trajectory far past the typical resolved length with recurring failures is likely a dead-end loop, even if it touches many files."
    : "";
  return `${head}${context}\nRecent actions (oldest->newest):\n${st.recent.slice(-24).join("\n")}`;
}

// Churn or scatter, and sustained errors, and repeated failures.
export const isStuck = (st, thr) =>
  st.turns >= thr.min_turns &&
  (editChurn(st) >= thr.edit_churn || editedFiles(st) >= thr.distinct_edit_files) &&
  st.error_outputs >= thr.error_outputs &&
  stagnation(st) >= thr.stagnation;

// { stuck, reason }. A judge is asked once there is a sign of trouble, and its verdict decides; without one, the rule
// and the envelope do. TurnGuard's own backstop (turn.mjs `fold`) has been checked before.
export function assess(st, envelope, judge, thr) {
  if (thr.backstop_turns !== undefined && st.turns >= thr.backstop_turns && isStuck(st, thr))
    return { stuck: true, reason: `backstop:${st.turns}>=${fixed(thr.backstop_turns)}turns stagnation=${fixed(stagnation(st), 2)}` };
  if (!judge) {
    if (!isStuck(st, thr)) return { stuck: false, reason: "not-stuck" };
    return envelope !== undefined && st.turns >= envelope ? { stuck: true, reason: `envelope:${st.turns}>=${fixed(envelope)}` } : { stuck: false, reason: "stuck-but-within-envelope" };
  }
  if (st.turns < thr.gate_min_turns || (!st.repeated_fail_sigs && st.error_outputs < thr.gate_error_outputs)) return { stuck: false, reason: "gate-closed" };
  const verdict = judge();
  if (!verdict) return { stuck: false, reason: "judge-throttled" };
  const confidence = Number(verdict.confidence) || 0;
  if (verdict.stuck && confidence >= thr.judge_confidence) return { stuck: true, reason: `judge-stuck@${fixed(confidence, 2)}:${clip(String(verdict.reason ?? ""), 60)}` };
  return { stuck: false, reason: verdict.stuck === false ? "judge-productive" : "judge-ambiguous-spared" };
}

export function nudgeText(st) {
  const churn = editChurn(st);
  const busiest = st.edit_order.find((file) => own(st.edit_counts, file) === churn) ?? "one file";
  return (
    `Process check (automated): so far you've made ${sum(st.edit_counts)} edits across ${editedFiles(st)} file(s) (most to \`${busiest}\`) and run ` +
    `${st.test_runs} verification(s), and the same failure has recurred ${st.repeated_fail_sigs} time(s) without the tests going green. This looks like a repetitive loop. ` +
    "Do NOT stop — instead step back and try a MATERIALLY DIFFERENT hypothesis: re-read the failing test's expectation, consider a different file or root cause than the ones " +
    "you've been editing, and verify the new hypothesis directly before editing again."
  );
}
