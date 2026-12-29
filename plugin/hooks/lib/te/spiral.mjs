// loopguard/state.py and rules.py: the failure-loop signals of one run of tool calls, when they count as stuck, and the
// redirect. A state is the plain object the session document stores.
import { ERR, FAILED_SHAPE, FAILED_TEST, FAILS_LEFT, NUMBERED, PASSED_LINE, SPACE, TEST_RUN, TOOK, VAGUE_LINE } from "./patterns.mjs";
import { baseName, clip, fixed, lines, matchesGlob, round, strip } from "./py.mjs";
import { commandLine, keys } from "./redact.mjs";

export const spiral = () => ({ turns: 0, edit_counts: {}, edit_order: [], error_outputs: 0, test_runs: 0, fail_sigs: {}, repeated_fail_sigs: 0, recent: [], fail_runs: {}, fails_left: {}, fail_reach: {}, since: "" });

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

const VARYING = new RegExp(`0x[0-9a-f]+|\\p{Nd}+|/[^${SPACE}:]+`, "gu");
// Names a failure by the first line that says which one it is, without numbers, addresses and paths: two runs that fail the same way get one name.
// With no such line, the lines around the first vague one name it: node prints the test's name above `Expected values to be strictly equal:`, and the values below.
// The first test a runner names as failed goes with it: the rest is often the same whichever failed, as jest's `Test Suites: 1 failed`.
function failureSignature(text) {
  const said = lines(text).filter((line) => strip(line));
  const found = said.flatMap((line, i) => (ERR().test(line) && !PASSED_LINE().test(line) ? [i] : []));
  if (!found.length) return;
  const named = found.find((i) => !VAGUE_LINE().test(said[i]));
  const failure = named === undefined ? said.slice(Math.max(0, found[0] - 1), found[0] + 5).join("\n") : said[named];
  const test = said.find((line) => FAILED_TEST().test(line))?.replace(TOOK(), "") ?? "";
  return digestOf(strip(`${test}\n${failure}`.replace(VARYING, "")));
}

// How many failures are left: the runner's own count ("said"), else the number of the last one in its list ("numbered"), else the lines that name one ("lines").
function failsLeft(text) {
  const said = [...text.matchAll(FAILS_LEFT())].at(-1)?.[0];
  if (said) return { how: "said", n: Number(/[0-9]+/.exec(said)[0]) };
  const listed = [...text.matchAll(NUMBERED())].at(-1)?.[0];
  if (listed) return { how: "numbered", n: Number(/[0-9]+/.exec(listed)[0]) };
  return { how: "lines", n: lines(text).filter((line) => ERR().test(line) && !PASSED_LINE().test(line)).length };
}

// The letter keeps the names in the order they came: an object lists keys that read as numbers first.
function digestOf(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of text) {
    const code = c.codePointAt(0);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `e${[a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("").slice(0, 9)}`;
}

const firstOf = (args, ...keys) => keys.map((key) => args[key]).find(Boolean);

function editedBy(args) {
  const paths = Array.isArray(args.paths) && args.paths.length ? args.paths : [firstOf(args, "path", "filePath", "file_path", "relative_path")];
  return [...new Set(paths.filter((p) => typeof p === "string").map(baseName))].filter(Boolean);
}

// What one finished call adds to a state. `failed` is undefined when the agent did not say, and then only a line with the shape of a failure counts:
// printed source, a passing test's name and a commit subject have the words too. `work` names what its command ran, `folder` where, if its `cd` says, from the innermost folder out,
// `covers` and `within` what turn.mjs's `reach` says of it.
export function reading({ tool, args, command, text }, failed, { work, folder, covers = [], within = [] } = {}) {
  const files = EDITS.has(tool) ? editedBy(args) : [];
  let action = tool;
  if (files.length) action = `edit ${files.join(", ")}`;
  else if (command) action = `$ ${commandLine(command)}`;
  else if (tool === "grep" || tool === "glob") action = `${tool} ${clip(keys(String(args.pattern || "")), 40)}`;
  else if (tool === "view") action = `view ${baseName(String(firstOf(args, "path", "file_path") ?? ""))}`;
  const canFail = CONTENT.has(tool) ? failed === true : (failed ?? FAILED_SHAPE().test(text));
  const isError = Boolean(text) && canFail && ERR().test(text);
  const ran = work && digestOf(work);
  const place = ran && folder ? [ran, ...folder.split("/").map(digestOf)].join("/") : ran;
  return { files, action, isTest: Boolean(command) && TEST_RUN().test(command), isError, failure: isError ? failureSignature(text) : undefined, left: isError ? failsLeft(text) : undefined, ran, place, isPass: failed === false, covers: covers.map(digestOf), within: within.map(digestOf) };
}

// The failures the work had are over and count no more.
function settle(st, place) {
  for (const [failure, n] of Object.entries(st.fail_runs[place] ?? {})) {
    const all = st.fail_sigs[failure];
    st.repeated_fail_sigs -= Math.min(n, all - 1);
    st.error_outputs -= n;
    if (all > n) st.fail_sigs[failure] = all - n;
    else delete st.fail_sigs[failure];
  }
  delete st.fail_runs[place];
  delete st.fails_left[place];
  delete st.fail_reach[place];
}

// Fewer failures left than ever before: fixing them one by one is no loop, though what is left reads the same.
function progress(st, place, { how, n }) {
  const fewest = st.fails_left[place] ?? {};
  if (n < fewest[how]) settle(st, place);
  st.fails_left[place] = { ...fewest, [how]: Math.min(n, fewest[how] ?? n) };
}

// The failed run `key`, named as the run `ran` in its folder when a pass of that covers it. With no edit since a failure, a part that is red alone
// leans on the other tests.
const coveredAs = (st, key, ran, covers) => (!st.since && covers.some((name) => st.fail_reach[key]?.includes(name)) ? key.replace(/^[^/]*/, ran) : key);

// Adds one call to the state. `wrote` names the files its shell command wrote. `change` is "edit", or "undo" when the call only put files back.
export function count(st, { files, action, isTest, isError, failure, left, ran, place, isPass, covers, within }, wrote, change) {
  st.turns++;
  // A turn left open by a version that kept none.
  st.fail_runs ??= {};
  st.fails_left ??= {};
  st.fail_reach ??= {};
  st.since ??= "";
  if (change === "edit") st.since = "";
  else if (change && st.since === "failed") st.since = "undone";
  // `cd b` and `cd /r/b` may be one folder, and a pass without a `cd` stand in any. Tests that are green because the change was taken back fix nothing.
  if (ran && isPass && st.since !== "undone") {
    for (const key of Object.keys(st.fail_runs)) {
      const at = coveredAs(st, key, ran, covers);
      if (`${at}/`.startsWith(`${place}/`) || `${place}/`.startsWith(`${at}/`)) settle(st, key);
    }
  }
  for (const file of [...files, ...wrote]) {
    st.edit_order.push(file);
    add(st.edit_counts, file);
  }
  if (isTest) st.test_runs++;
  if (isError && ran) {
    progress(st, place, left);
    st.since = change === "undo" ? "undone" : "failed";
  }
  if (isError) st.error_outputs++;
  if (failure) {
    if (st.fail_sigs[failure]) st.repeated_fail_sigs++;
    add(st.fail_sigs, failure);
    if (ran) add((st.fail_runs[place] ??= {}), failure);
    if (ran && within.length) st.fail_reach[place] = within;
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

// { stuck, reason } for a stuck turn, { isAmbiguous } when a judge could not tell. A judge is asked once there is a sign of trouble, and its
// verdict decides; without one, the rule and the envelope do. A failed call, or a reply that holds no verdict, says nothing.
export function assess(st, envelope, judge, thr) {
  if (!judge) return isStuck(st, thr) && envelope !== undefined && st.turns >= envelope ? { stuck: true, reason: `envelope:${st.turns}>=${fixed(envelope)}` } : {};
  if (st.turns < thr.gate_min_turns || (!st.repeated_fail_sigs && st.error_outputs < thr.gate_error_outputs)) return {};
  const verdict = judge();
  if (!verdict) return {};
  const confidence = Number(verdict.confidence) || 0;
  if (verdict.stuck && confidence >= thr.judge_confidence) return { stuck: true, reason: `judge-stuck@${fixed(confidence, 2)}:${clip(String(verdict.reason ?? ""), 60)}` };
  return { isAmbiguous: verdict.stuck !== false && (verdict.stuck != null || confidence > 0) };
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
