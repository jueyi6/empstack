// loopguard/turn.py: the loop guard for one prompt-turn. A turn is the plain object the session document stores.
import { list, restoresFolder, shellEditTargets, shellRevertTargets, splitHeredocs, SED_IN_PLACE, SEDS } from "./shell-edits.mjs";
import { assess, count, digest, isEdit, isStuck, nudgeText, reading, snapshot, spiral, timesEdited } from "./spiral.mjs";
import { CD, CUTS, DOTNET_NO_TESTS, DRIVE, ERR, EXE, NOT_A_RUN, PICKS, PREFIX, PY_LAUNCHER, QUOTED, REDIRECT, REPORT, RUN_FAILED, RUN_PASSED, SEPARATOR, SHOWS, SPACE, TUNES, VERIFY } from "./patterns.mjs";
import { baseName, fixed, shellWords, strip, words } from "./py.mjs";

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

// The first words of a command, or none when its quotes do not close.
function parsed(command) {
  try {
    return [...shellWords(command)];
  } catch {
    return [];
  }
}

// { pieces: [command, separator, command, ...], pipefail }, quoted text masked and heredoc bodies left out. A `bash -lc '<script>'` is read by its script.
function pieces(command, mask = () => "Q") {
  const [shell, flag, script] = parsed(command);
  const run = script !== undefined && SHELLS.has(baseName(shell)) && flag.startsWith("-") && flag.includes("c") ? script : command;
  const text = splitHeredocs(run)[0];
  const found = text.replace(QUOTED(), mask).replace(/[(){}]/g, " ").split(SEPARATOR());
  while (found.length > 1 && !strip(found.at(-1))) found.splice(-2);
  return { pieces: found, pipefail: text.includes("pipefail") };
}
const keepsStatus = (separator, pipefail) => separator === "&&" || (pipefail && (separator === "|" || separator === "|&"));

// Commands whose own failure does not matter: they read, move about, set up or report.
const QUIET = list(
  "cat head tail less more wc sort uniq cut tr nl column ls tree pwd stat file du which type whereis grep egrep fgrep rg ag jq find echo printf true : cd pushd popd export source . set sed gsed git",
);
const GIT_READS = list("show diff log status grep ls-files blame rev-parse branch");
const FIND_ACTS = list("-delete -exec -execdir -ok");

function isQuiet(stage) {
  const [first, ...rest] = words(`${strip(stage)} `.replace(PREFIX(), ""));
  if (first === undefined) return true;
  const program = baseName(first);
  if (!QUIET.has(program)) return false;
  if (program === "git") return GIT_READS.has(rest[0]);
  if (SEDS.has(program)) return !rest.some((word) => SED_IN_PLACE.test(word));
  return program !== "find" || !rest.some((word) => FIND_ACTS.has(word));
}

// Does the command's exit status say whether the work it ran failed? Not when a command that does work had its status replaced (`python repro.py | tail`).
export function exitStatusCovers(command) {
  if (!strip(command)) return false;
  const { pieces: found, pipefail } = pieces(command);
  for (let i = 0; i + 1 < found.length; i += 2) if (!keepsStatus(found[i + 1], pipefail) && !isQuiet(found[i])) return false;
  return true;
}

// The command a stage runs, past its prefix and in its POSIX spelling.
const asRun = (stage) => stage.replaceAll("\\", "/").replace(DRIVE(), "/").replace(EXE(), "").replace(PREFIX(), "").replace(PY_LAUNCHER(), "$1python");

// A folder's parts from the innermost out, joined by `/`, so that one spelling of it starts another: `pkg/a`, `./pkg/a`, `/c/r/pkg/a` and
// `C:\r\pkg\a`. What a `~` or a variable stands for is left out.
function insideOut(folder) {
  const parts = [];
  for (const [i, part] of folder.toLowerCase().replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/, "$1:").split("/").entries()) {
    if (part === "..") {
      if (parts.at(-1) && !parts.at(-1).endsWith(":")) parts.pop();
    } else if ((part && part !== ".") || (i === 0 && folder && !part)) parts.push(part);
  }
  if (/^(?:[~$]|-$)/.test(parts[0] ?? "")) parts.shift();
  return parts.reverse().join("/");
}

const RUN_WORD = new RegExp(`^([^${SPACE}]*)(?:[${SPACE}]+run(?![^${SPACE}]))?`, "u");
// The test run `line`, as the names of what a pass of it covers and of the runs whose pass covers it: the same runner and options over
// the same files, a folder above them, or all. A pass that picks tests by name covers none.
function reach(line) {
  const runner = VERIFY().exec(line)?.[0];
  if (runner === undefined) return { covers: [], within: [] };
  const [withRun, tail] = RUN_WORD.exec(line.slice(runner.length));
  const options = line.slice(runner.length + withRun.length);
  const rest = options.replace(PICKS(), " ");
  const kept = words(rest.replace(TUNES(), " ")).filter((word) => !SHOWS().test(word));
  const head = words(runner + tail).filter((word) => !SHOWS().test(word));
  const name = [...head, ...kept.filter((word) => word.startsWith("-")).sort()].join(" ");
  const named = kept.filter((word) => !word.startsWith("-")).map((word) => word.replace(/^(?:\.?\/)+|["']/g, ""));
  // `go test ./a` leaves out the packages under `a`, which `./a/...` runs.
  const isNarrow = ["go", "bazel"].includes(head[0]) && !named.some((path) => path.endsWith("..."));
  const paths = (named.length ? named : [""]).map((path) => path.replace(/\.\.\.$/, "").replace(/(?<!\/)\/+$/, "").replace(/^\.$/, ""));
  const above = paths.map((path) => ["", ...[...path.matchAll(/::|[/:]/g)].filter((m) => m.index).slice(0, 20).map((m) => path.slice(0, m.index)), ...(path ? [path] : [])]);
  const within = above[0].filter((path) => above.every((others) => others.includes(path))).map((path) => `${name}\n${path}`);
  const own = `${name}\n${isNarrow ? "only " : ""}${paths[0]}`;
  const isOne = paths.length === 1;
  return { covers: isOne && rest === options ? [own] : [], within: isOne && isNarrow ? [...within, own] : within };
}

// What a command ran, so that a pass is known for the same work that failed: its test runs, else its commands that do work, without what filters or
// sends their output. And the folder a `cd` before each took it to, then what a pass of its test runs covers and whose pass covers it (`reach`).
export function workOf(command) {
  if (!strip(command)) return { work: "", folder: "", covers: [], within: [] };
  const stages = pieces(command).pieces;
  const named = pieces(command, (quoted) => quoted.replace(CUTS(), "_")).pieces;
  const at = stages.flatMap((_, i) => (i % 2 === 0 && i < named.length ? [i] : []));
  const tests = at.filter((i) => VERIFY().test(asRun(stages[i])) && !NOT_A_RUN().test(stages[i]));
  const work = tests.length ? tests : at.filter((i) => !isQuiet(stages[i]));
  const folders = new Map();
  let folder = "";
  for (const i of at) {
    const found = CD().exec(named[i].replace(REDIRECT(), ""));
    if (found) {
      const to = strip(found[1].replace(/["']/g, "")).replaceAll("\\", "/").replace(/\/+$/, "");
      folder = !folder || /^(?:[A-Za-z]:)?\/|^[~$]|^-?$/.test(to) ? to : `${folder}/${to}`;
    }
    folders.set(i, insideOut(folder));
  }
  const where = [...new Set(work.map((i) => folders.get(i)).filter(Boolean))];
  const ran = work.map((i) => words(asRun(named[i]).replace(REDIRECT(), "")).join(" "));
  const runs = tests.length ? ran.map(reach) : [];
  return {
    work: ran.join("\n"),
    folder: where.length === 1 ? where[0] : where.join("\n").replaceAll("/", "|"),
    covers: runs.flatMap((run) => run.covers),
    within: runs.length === 1 ? runs[0].within : [],
  };
}

const RANK = ["own", "hidden", "mixed"];
// What the command's exit status says of the test runs in it: undefined with none, "own" when it is theirs, "hidden" when a pipe, `||`
// or a report of the status replaced it, "mixed" when other commands ran after.
export function statusOfTests(command) {
  const { pieces: found, pipefail } = pieces(command);
  let worst = -1;
  for (let i = 0; i < found.length; i += 2) {
    if (!VERIFY().test(asRun(found[i])) || NOT_A_RUN().test(found[i])) continue;
    let status = "own";
    for (let k = i + 1; k + 1 < found.length; k += 2) {
      if (keepsStatus(found[k], pipefail)) continue;
      status = "hidden";
      if (found[k].startsWith("|")) break;
      if (REPORT().test(found[k + 1])) continue;
      status = "mixed";
      break;
    }
    worst = Math.max(worst, RANK.indexOf(status));
  }
  return RANK[worst];
}

// The patterns' `^\s*` rereads a run of blank lines from each of them. One blank line matches the same.
const BLANK_LINES = new RegExp(`\\n[${SPACE}]*\\n[${SPACE}]*\\n`, "gu");
// true when a test runner's summary in the text says its run failed, false when one says it passed, undefined without one.
export function runnerVerdict(output) {
  if (!output) return;
  const text = output.replace(BLANK_LINES, "\n\n");
  if (RUN_FAILED().test(text)) return true;
  return RUN_PASSED().test(text) ? false : undefined;
}

const JUDGE_GAP = 5;
const JUDGE_GAP_MAX = 20;
// A verdict that never came back stops blocking the next one after this long: a judge job is two model calls in a row, the verdict and the redirect, each capped at 180 s.
const JUDGE_STALE_S = 2 * 180 + 30;
const EVENTS_KEPT = 20;

const fresh = () => ({ st: spiral(), judge_last: -999, judge_gap: JUDGE_GAP, judge_pending: null, nudge_ready: null });
export const openTurn = (key) => ({
  turn_key: key, ...fresh(), whole: spiral(), cum_turns: 0, segment: 0, nudges_done: 0, aborted: false, abort_delivered: false, events: [],
  judge_calls: 0, judge_tokens: 0, writer_tokens: 0, last_edit: 0, last_verify: 0, last_verify_failed: false, edits: 0, verifications: 0,
});

// Did this turn end green: the agent stopped on its own, and no check after the last edit failed.
const endedGreen = (g, stoppedNormally) => stoppedNormally && !g.aborted && g.cum_turns > 0 && !(g.last_verify_failed && g.last_verify > g.last_edit);

export const summary = (g, stoppedNormally) => ({
  turn_key: g.turn_key ?? "", tool_calls: g.cum_turns ?? 0, nudges: g.nudges_done ?? 0, aborted: Boolean(g.aborted), resolved_proxy: endedGreen(g, stoppedNormally),
  edits: g.edits ?? 0, verifications: g.verifications ?? 0, judge_tokens: Number(g.judge_tokens) || 0, writer_tokens: Number(g.writer_tokens) || 0,
});

function testsSoFar(g) {
  if (!g.verifications) return "No test or verification run has been seen in this turn.";
  return `The last verification run ${g.last_verify_failed ? "failed" : "passed"}.${g.last_edit > g.last_verify ? " There have been edits since." : ""}`;
}

// The judge as `assess` asks it: the verdict that has come back, else a new request under the rate limit, whose answer a later call reads.
function askJudge(g, envelope, judge, now) {
  const found = judge.poll(g.judge_pending);
  if (found) {
    g.judge_pending = null;
    if (found.verdict) g.nudge_ready = strip(found.verdict._nudge ?? "") || null;
    g.judge_gap = found.verdict?.stuck === false ? Math.min(JUDGE_GAP_MAX, g.judge_gap + JUDGE_GAP) : JUDGE_GAP;
    return found.verdict;
  }
  if (g.judge_pending && now - (Number(g.judge_pending.since) || 0) < JUDGE_STALE_S) return;
  g.judge_pending = null;
  if (g.st.turns - g.judge_last < g.judge_gap) return;
  g.judge_last = g.st.turns;
  g.judge_calls++;
  const id = judge.start(g, digest(g.st, envelope, testsSoFar(g)));
  if (id) g.judge_pending = { id, since: now, segment: g.segment };
}

// Adds one finished call, { tool, args, command, text, code }, and returns { action: "nudge" | "abort", reason } when the turn is stuck.
// `limits` is envelope.mjs's, `judge` has poll(pending) and start(turn, digest), `nudges` is how many redirects a turn gets.
export function fold(g, call, { limits: { envelope, thr }, judge, nudges = 1, now = Date.now() / 1000 }) {
  const { tool, command, text } = call;
  let { code } = call;
  const reverted = new Set(shellRevertTargets(command));
  // Putting a file back counts as an edit only when the turn edited it.
  const wrote = shellEditTargets(command).filter((file) => !reverted.has(file) || timesEdited(g.whole, file));
  const status = statusOfTests(command);
  let verifies = status !== undefined;
  if (status === "hidden" || status === "mixed") {
    const verdict = runnerVerdict(text);
    const ranNone = verdict === undefined && DOTNET_NO_TESTS().test(text);
    if (verdict !== undefined) code = Number(verdict);
    else if (status === "hidden") code = undefined;
    if (ranNone) verifies = false;
  }
  const read = reading(call, code === undefined ? undefined : code !== 0, workOf(command));
  if (verifies) read.isTest = true;
  const isEdited = isEdit(tool) || wrote.some((file) => !reverted.has(file));
  const change = isEdited ? "edit" : wrote.length || restoresFolder(command) ? "undo" : "";
  count(g.st, read, wrote, change);
  count(g.whole, read, wrote, change);
  g.cum_turns++;

  if (isEdit(tool) || wrote.length) g.edits++;
  if (isEdit(tool)) g.last_edit = g.cum_turns;
  else {
    // `sed -i ... && pytest`: the edit comes first, so the run checks it.
    if (wrote.length) g.last_edit = g.cum_turns - (verifies ? 1 : 0);
    if (verifies) {
      g.last_verify = g.cum_turns;
      g.verifications++;
      g.last_verify_failed = code === undefined ? ERR().test(text) : code !== 0;
    }
  }
  if (g.aborted) return;

  const decide = (reason, nudgeOnly) => {
    const action = g.nudges_done < nudges ? "nudge" : "abort";
    if (nudgeOnly && action === "abort") return;
    g.events = [...g.events, { segment: g.segment, action, turn_in_segment: g.st.turns, cum_turns: g.cum_turns, envelope: envelope ?? null, reason, snapshot: snapshot(g.st) }].slice(-EVENTS_KEPT);
    if (action === "abort") g.aborted = true;
    return { action, reason };
  };
  if (thr.backstop_turns !== undefined && g.cum_turns >= thr.backstop_turns && isStuck(g.st, thr)) return decide(`cum-backstop:${g.cum_turns}>=${fixed(thr.backstop_turns)}t`);
  const { stuck, reason, isAmbiguous } = assess(g.st, envelope, judge && (() => askJudge(g, envelope, judge, now)), thr);
  if (stuck) return decide(reason);
  if (thr.nudge_on_ambiguous && isAmbiguous && envelope != null && g.cum_turns >= envelope) return decide("ambiguous-past-envelope", true);
}

// The redirect: the one the judge wrote with its verdict, else the count of what the turn did. The turn then starts over, which is the agent's chance to recover.
export function nudge(g) {
  const text = g.nudge_ready || nudgeText(g.st);
  Object.assign(g, fresh(), { nudges_done: g.nudges_done + 1, segment: g.segment + 1 });
  return text;
}
