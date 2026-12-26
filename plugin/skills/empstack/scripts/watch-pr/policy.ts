import {
  WatcherQueryError,
  resolveChecks,
  resolveReviewThreads,
} from "./github.ts";
import type * as T from "./types.ts";
import { mergeability, nonEmpty } from "./types.ts";
export function assessGitHubMerge(args: {
  readonly mergeStateStatus: T.MergeStateStatus;
  readonly headRollupState: T.RollupState;
}): T.GitHubMergeAssessment {
  if (args.mergeStateStatus === "BLOCKED") {
    if (args.headRollupState === "ERROR" || args.headRollupState === "FAILURE")
      return {
        kind: "refused",
        mergeStateStatus: args.mergeStateStatus,
        headRollupState: args.headRollupState,
      };
    return {
      kind: "held",
      mergeStateStatus: args.mergeStateStatus,
      headRollupState: args.headRollupState,
    };
  }
  return {
    kind: "allowed",
    mergeStateStatus: args.mergeStateStatus,
    headRollupState: args.headRollupState,
  };
}
async function mergeAssessment(
  reader: T.GitHubReader,
  facts: T.PullRequestFacts
) {
  const commits = await reader.commitRollups(facts.context);
  const headRollupState =
    facts.headRefOid === null
      ? null
      : (commits.find((commit) => commit.oid === facts.headRefOid)?.state ??
        null);
  return {
    hadPreviousCi: commits.some(
      (commit) => commit.oid !== facts.headRefOid && commit.state !== null
    ),
    hadPreviousPassingCi: commits.some(
      (commit) => commit.oid !== facts.headRefOid && commit.state === "SUCCESS"
    ),
    github: assessGitHubMerge({
      mergeStateStatus: facts.mergeStateStatus,
      headRollupState,
    }),
  };
}
const AUTOMATION_TOKENS = [
  "bugbot",
  "security review",
  "pr review automation",
  "review automation",
] as const;
// GitHub attaches a push's checks one by one: a CLA bot answers in seconds,
// before Actions has started, and a job another one `needs` comes only once
// that is done. So a commit's checks count only this long after they were
// first read as they are now, no checks at all included.
const SETTLE_SECONDS = 60;
// No checks on a commit of a PR that had CI before: more likely late than none.
const LATE_CI_SECONDS = 300;
/** Answers whether a PR's checks have stood as they are for long enough. */
export type Settled = (row: T.PrSnapshot) => boolean;
export function settleTracker(clock: WatchClock): Settled {
  const seen = new Map<string, { state: string; since: number }>();
  return (row) => {
    const { owner, repo, number } = row.context;
    const key = `${owner}/${repo}#${number}`;
    const ci = row.kind === "open" ? row.ci : null;
    const checks = (ci?.all ?? []).map((check) => JSON.stringify([check.name, check.kind])).sort();
    const state = [row.facts.headRefOid, ...checks].join("\n");
    const now = clock.now();
    const last = seen.get(key);
    const since = last?.state === state ? last.since : now;
    seen.set(key, { state, since });
    return now - since >= (ci?.kind === "ci-none" && ci.hadPreviousCi ? LATE_CI_SECONDS : SETTLE_SECONDS);
  };
}
export async function readSnapshot(args: {
  readonly reader: T.GitHubReader;
  readonly context: T.PrContext;
  readonly pendingHistory: "include" | "omit";
  readonly allowDraft: boolean;
}): Promise<T.PrSnapshot> {
  const facts = await args.reader.pullRequest(args.context);
  if (facts.state === "MERGED" || facts.mergedAt !== null)
    return { kind: "merged", context: args.context, facts };
  if (facts.state === "CLOSED")
    return { kind: "closed", context: args.context, facts };
  const [threads, checks] = await Promise.all([
    resolveReviewThreads(args.reader, args.context),
    resolveChecks(args.reader, args.context),
  ]);
  const failed = nonEmpty(
    checks.checks.filter(
      (check): check is T.FailedCheck => check.kind === "failed"
    )
  );
  const pending = nonEmpty(
    checks.checks.filter(
      (check): check is T.PendingCheck => check.kind === "pending"
    )
  );
  let ci: T.CiState;
  if (failed === null && pending !== null && args.pendingHistory === "omit")
    ci = {
      kind: "ci-pending",
      source: checks.source,
      all: checks.checks,
      failed: [],
      pending,
      hadPreviousPassingCi: false,
    };
  else {
    const merge = await mergeAssessment(args.reader, facts);
    const base = {
      source: checks.source,
      all: checks.checks,
      hadPreviousPassingCi: merge.hadPreviousPassingCi,
    };
    if (failed !== null)
      ci = {
        ...base,
        kind: "ci-failing",
        failed,
        pending: pending ?? [],
        github: merge.github,
      };
    else if (merge.github.kind === "refused")
      ci = {
        ...base,
        kind: "ci-github-rejected",
        failed: [],
        pending: pending ?? [],
        github: merge.github,
      };
    else if (pending !== null)
      ci = { ...base, kind: "ci-pending", failed: [], pending };
    else if (checks.checks.length === 0)
      ci = {
        ...base,
        kind: "ci-none",
        hadPreviousCi: merge.hadPreviousCi,
        all: [],
        failed: [],
        pending: [],
        github: merge.github,
      };
    else
      ci = {
        ...base,
        kind: "ci-clean",
        failed: [],
        pending: [],
        github: merge.github,
      };
  }
  const checksDone =
    ci.kind === "ci-clean" ||
    ci.kind === "ci-none" ||
    (ci.kind === "ci-failing" && facts.mergeStateStatus === "UNSTABLE");
  const landing =
    args.pendingHistory === "omit" && checksDone
      ? { landing: await args.reader.landing(args.context) }
      : {};
  return {
    kind: "open",
    context: args.context,
    facts,
    ...landing,
    threads,
    ci,
    reviewAutomationRunning: checks.checks.some(
      (check) =>
        check.kind === "pending" &&
        AUTOMATION_TOKENS.some((token) =>
          check.name.toLowerCase().includes(token)
        )
    ),
  };
}
const subject = (row: T.PrSnapshot) => ({
  pr: row.context,
  headRefOid: row.facts.headRefOid,
});
const conflictBlocker = (row: T.PrSnapshot): T.MergeBlocker | null =>
  row.kind === "open" && mergeability(row.facts) === "conflicting"
    ? { kind: "merge-conflicts", ...subject(row), facts: row.facts }
    : null;
// GitHub's own rollup of the commit still counts a check that it lists nowhere
// yet. A Code Review Gate keeps the rollup pending until its owner approves.
const rollupUnfinished = (ci: T.CiClean | T.CiNone): boolean =>
  (ci.github.headRollupState === "PENDING" || ci.github.headRollupState === "EXPECTED") &&
  !ci.all.some((check) => check.kind === "code-review-gate");
function waitReason(row: T.PrSnapshot, settled: Settled): T.WaitReason | null {
  if (row.kind !== "open") return null;
  if (row.ci.kind === "ci-pending")
    return { kind: "pending-checks", pending: row.ci.pending };
  if (row.ci.kind === "ci-none" && !settled(row)) return { kind: "no-checks" };
  const merge = mergeability(row.facts);
  if (merge === "unknown") return { kind: "mergeability-unknown" };
  // babysit.md: a human reviewer's approval is a wait. With no review rule the decision is null.
  if (row.facts.reviewDecision === "REVIEW_REQUIRED") return { kind: "review-required" };
  if (
    (row.ci.kind === "ci-clean" || row.ci.kind === "ci-none") &&
    (!settled(row) || rollupUnfinished(row.ci))
  )
    return { kind: "checks-may-follow", headRollupState: row.ci.github.headRollupState };
  return merge === "blocked" ? { kind: "merge-blocked", mergeStateStatus: "BLOCKED" } : null;
}
function threadBlocker(row: T.PrSnapshot): T.MergeBlocker | null {
  if (row.kind !== "open") return null;
  const threads = nonEmpty(row.threads);
  return threads === null
    ? null
    : { kind: "review-threads", ...subject(row), threads };
}
// UNSTABLE is GitHub's word for: it may merge, and a check that is not required is red.
const onlyOptionalRed = (row: T.PrSnapshot): boolean =>
  row.kind === "open" && row.ci.kind === "ci-failing" && row.facts.mergeStateStatus === "UNSTABLE";
function ciBlocker(row: T.PrSnapshot): T.MergeBlocker | null {
  if (row.kind !== "open" || (row.ci.kind !== "ci-failing" && row.ci.kind !== "ci-github-rejected"))
    return null;
  const optional = onlyOptionalRed(row);
  // The queue or auto-merge lands such a PR on its own, so the watch of that goes on.
  if (optional && (row.landing === "merge-queue" || row.landing === "auto-merge")) return null;
  return {
    kind: "failing-checks",
    ...subject(row),
    requiredForMerge: optional ? false : null,
    ci: row.ci,
  };
}
function gateReason(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.MergeGateReason | null {
  if (row.kind === "merged") return null;
  if (row.kind === "closed") return "closed-without-merge";
  if (row.facts.isDraft && !allowDraft) return "draft-pr";
  if (mergeability(row.facts) === "behind") return "behind-base";
  return row.facts.reviewDecision === "CHANGES_REQUESTED"
    ? "changes-requested"
    : null;
}
const gate = (row: T.PrSnapshot, reason: T.MergeGateReason): T.MergeBlocker => ({
  kind: "merge-gate",
  ...subject(row),
  mergeStateStatus: row.facts.mergeStateStatus,
  reason,
});
function gateBlocker(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.MergeBlocker | null {
  const reason = gateReason(row, allowDraft);
  return reason === null ||
    (reason === "draft-pr" &&
      row.kind === "open" &&
      row.ci.kind === "ci-pending")
    ? null
    : gate(row, reason);
}
function readyContribution(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.ReadyPr | T.MergedPr | null {
  if (row.kind === "merged")
    return {
      kind: "merged-pr",
      context: row.context,
      headRefOid: row.facts.headRefOid,
      mergedAt: row.facts.mergedAt,
    };
  if (
    row.kind !== "open" ||
    (row.ci.kind !== "ci-clean" && row.ci.kind !== "ci-none") ||
    row.ci.github.kind !== "allowed" ||
    row.threads.length !== 0 ||
    mergeability(row.facts) !== "clear" ||
    gateReason(row, allowDraft) !== null
  )
    return null;
  const reviewDecision = row.facts.reviewDecision;
  if (reviewDecision === "CHANGES_REQUESTED" || reviewDecision === "REVIEW_REQUIRED") return null;
  return {
    kind: "ready-pr",
    context: row.context,
    headRefOid: row.facts.headRefOid,
    proof: {
      mergeability: "clear",
      threads: [],
      ci: { ...row.ci, github: row.ci.github },
      gate: {
        state: "OPEN",
        reviewDecision,
        draft: row.facts.isDraft ? "draft-allowed" : "not-draft",
      },
    },
  };
}
const waiting = (row: T.PrSnapshot, reason: T.WaitReason): T.WaitingDecision => ({
  kind: "waiting",
  frontier: row.context,
  headRefOid: row.facts.headRefOid,
  reason,
});
/** The first blocker of a stack: every conflict, then threads, then checks, then the gates. */
function stackBlocker(
  rows: T.NonEmpty<T.PrSnapshot>,
  allowDraft: boolean
): T.MergeBlocker | null {
  for (const tier of [
    conflictBlocker,
    threadBlocker,
    ciBlocker,
    (row: T.PrSnapshot) => gateBlocker(row, allowDraft),
  ])
    for (const row of rows) {
      const blocker = tier(row);
      if (blocker !== null) return blocker;
    }
  return null;
}
export function classifyPr(
  row: T.PrSnapshot,
  allowDraft = false,
  settled: Settled = () => true
): T.PrDecision {
  for (const blocker of [
    conflictBlocker(row),
    threadBlocker(row),
    ciBlocker(row),
    gateBlocker(row, allowDraft),
  ])
    if (blocker !== null) return { kind: "blocker", blocker };
  const reason = waitReason(row, settled);
  if (reason !== null) return waiting(row, reason);
  const ready = readyContribution(row, allowDraft);
  if (ready === null) throw new Error("snapshot has no classified decision");
  return ready.kind === "merged-pr"
    ? { kind: "merged", pr: ready }
    : { kind: "ready", pr: ready };
}
export function selectTierMajorStackDecision(
  rows: T.NonEmpty<T.PrSnapshot>,
  allowDraft = false,
  settled: Settled = () => true
): T.StackDecision {
  const blocker = stackBlocker(rows, allowDraft);
  if (blocker !== null) return { kind: "blocker", blocker };
  for (const row of rows) {
    const reason = waitReason(row, settled);
    if (reason !== null) return waiting(row, reason);
  }
  const prs = nonEmpty(
    rows
      .map((row) => readyContribution(row, allowDraft))
      .filter((row): row is T.ReadyPr | T.MergedPr => row !== null)
  );
  if (prs === null || prs.length !== rows.length)
    throw new Error("stack has no classified decision");
  return { kind: "clear", prs };
}
const MAX_BACKOFF_SECONDS = 300;
export const queryBackoffSeconds = (
  interval: number,
  failures: number
): number =>
  Math.min(Math.max(interval, 60) * 2 ** (failures - 1), MAX_BACKOFF_SECONDS);
interface Envelope<M extends T.WatchMode> {
  readonly schemaVersion: 1;
  readonly sequence: number;
  readonly observedAt: string;
  readonly mode: M;
}
type Payload<V> = V extends unknown
  ? Omit<V, keyof Envelope<T.WatchMode>>
  : never;
type VerdictPayload = Payload<T.WatcherVerdict>;
export interface VerdictStamp<M extends T.WatchMode = T.WatchMode> {
  <const P extends VerdictPayload>(payload: P): Envelope<M> & P;
  <const P extends VerdictPayload, M2 extends T.WatchMode>(
    payload: P,
    mode: M2
  ): Envelope<M2> & P;
}
export function verdictFactory<M extends T.WatchMode>(
  clock: WatchClock,
  mode: M
): VerdictStamp<M> {
  let sequence = 0;
  function stamp<const P extends VerdictPayload>(payload: P): Envelope<M> & P;
  function stamp<const P extends VerdictPayload, M2 extends T.WatchMode>(
    payload: P,
    mode: M2
  ): Envelope<M2> & P;
  function stamp<const P extends VerdictPayload>(
    payload: P,
    override?: T.WatchMode
  ): Envelope<T.WatchMode> & P {
    return {
      schemaVersion: 1,
      sequence: (sequence += 1),
      observedAt: clock.observedAt(),
      mode: override ?? mode,
      ...payload,
    };
  }
  return stamp;
}
function blockerVerdict(
  stamp: VerdictStamp,
  blocker: T.MergeBlocker
): T.BlockerVerdict {
  switch (blocker.kind) {
    case "merge-conflicts":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 2, blocker });
    case "review-threads":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 3, blocker });
    case "failing-checks":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 4, blocker });
    case "merge-gate":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 6, blocker });
    default: {
      const exhaustive: never = blocker;
      return exhaustive;
    }
  }
}
export function statusQueryVerdict(
  stamp: VerdictStamp,
  failures: number,
  failure: T.QueryFailure
): T.BlockerVerdict {
  return stamp({
    kind: "BLOCKER",
    terminal: true,
    exitCode: 7,
    blocker: { kind: "status-query", failures, failure },
  });
}
export interface WatchClock {
  now(): number;
  observedAt(): string;
  sleep(seconds: number): Promise<void>;
}
export interface RunDependencies {
  readonly reader: T.GitHubReader;
  readonly clock: WatchClock;
  readonly emit: (verdict: T.ProgressVerdict) => void;
}
const deadlinePassed = (
  started: number,
  options: T.PollingOptions,
  now: number
): boolean => options.timeout > 0 && now - started >= options.timeout;
const DEADLINE = Symbol("deadline");
// Real time, not the injected clock: a hung query must end at the deadline
// even when nothing else is advancing the clock.
async function beforeDeadline<V>(
  work: Promise<V>,
  seconds: number
): Promise<V | typeof DEADLINE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof DEADLINE>((resolve) => {
    timer = setTimeout(resolve, seconds * 1_000, DEADLINE);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
type StepResult<V> =
  | { readonly kind: "terminal"; readonly verdict: V }
  | {
      readonly kind: "sleep";
      readonly seconds: number;
      readonly onDeadline?: () => V;
    }
  | { readonly kind: "continue" };
async function pollUntilTerminal<V>(args: {
  readonly dependencies: RunDependencies;
  readonly options: T.PollingOptions;
  readonly stamp: VerdictStamp;
  readonly step: () => Promise<StepResult<V>>;
  /** When the run began; its --timeout counts from here. */
  readonly started?: number;
  /** The failures waited out; by default every retryable one. */
  readonly retries?: (failure: T.QueryFailure) => boolean;
}): Promise<V | T.BlockerVerdict | T.TimeoutVerdict> {
  let failures = 0;
  const started = args.started ?? args.dependencies.clock.now();
  const retries = args.retries ?? ((failure: T.QueryFailure) => failure.retryable);
  const remaining = (): number =>
    Math.max(0, args.options.timeout - (args.dependencies.clock.now() - started));
  // A step that starts before the deadline must answer by it. A step that
  // starts at the deadline, such as the read after a sleep capped to it, runs
  // to completion (spawnCommand bounds each command), so the verdict reports
  // what that read saw. The flag covers a timer that fires a hair early.
  let sleptToDeadline = false;
  const sleep = async (seconds: number): Promise<void> => {
    const left = args.options.timeout > 0 ? remaining() : Infinity;
    if (left <= seconds) sleptToDeadline = true;
    await args.dependencies.clock.sleep(Math.min(seconds, left));
  };
  const unavailable = (failure: T.QueryFailure): T.TimeoutVerdict =>
    args.stamp({
      kind: "TIMEOUT",
      terminal: true,
      exitCode: 5,
      reason: { kind: "status-unavailable", failure },
    });
  while (true) {
    let result: StepResult<V>;
    try {
      const budget = args.options.timeout > 0 && !sleptToDeadline ? remaining() : 0;
      const outcome =
        budget > 0 ? await beforeDeadline(args.step(), budget) : await args.step();
      if (outcome === DEADLINE)
        return unavailable({
          kind: "command-timeout",
          retryable: true,
          detail: `GitHub did not answer before the ${args.options.timeout}s deadline`,
        });
      result = outcome;
      failures = 0;
    } catch (error) {
      if (!(error instanceof WatcherQueryError)) throw error;
      // A rate limit lifts on GitHub's clock, within the hour. Waiting at the
      // longest backoff, outside the error budget, outlasts it.
      const rateLimited = error.failure.kind === "rate-limited";
      if (!rateLimited) failures += 1;
      if (!retries(error.failure) || failures >= args.options.maxQueryErrors)
        return statusQueryVerdict(args.stamp, Math.max(failures, 1), error.failure);
      const retryInSeconds = rateLimited
        ? MAX_BACKOFF_SECONDS
        : queryBackoffSeconds(args.options.interval, failures);
      args.dependencies.emit(
        args.stamp({
          kind: "RETRY",
          terminal: false,
          failure: error.failure,
          consecutiveFailures: failures,
          retryInSeconds,
        })
      );
      if (deadlinePassed(started, args.options, args.dependencies.clock.now()))
        return unavailable(error.failure);
      await sleep(retryInSeconds);
      continue;
    }
    if (result.kind === "terminal") return result.verdict;
    if (result.kind === "sleep") {
      if (
        result.onDeadline !== undefined &&
        deadlinePassed(started, args.options, args.dependencies.clock.now())
      )
        return result.onDeadline();
      await sleep(result.seconds);
    }
  }
}
// "How is my PR?" wants an answer now, also when that is "GitHub's limit is used up".
const NO_RETRY = (): boolean => false;
// The reads that find what to watch wait out only a rate limit or a hung call.
// Any other failure there, such as no remote or no PR for the branch, is the
// wrong folder or branch, and retrying it only delays the exit-7 verdict.
export async function readRetrying<V>(args: {
  readonly dependencies: RunDependencies;
  readonly options: T.PollingOptions;
  readonly mode: T.WatchMode;
  readonly statusOnly: boolean;
  readonly started?: number;
  readonly read: () => Promise<V>;
}): Promise<{ readonly kind: "READ"; readonly value: V } | T.BlockerVerdict | T.TimeoutVerdict> {
  return pollUntilTerminal({
    dependencies: args.dependencies,
    options: args.options,
    stamp: verdictFactory(args.dependencies.clock, args.mode),
    started: args.started,
    retries: args.statusOnly
      ? NO_RETRY
      : (failure) => failure.kind === "rate-limited" || failure.kind === "command-timeout",
    step: async () => ({ kind: "terminal", verdict: { kind: "READ", value: await args.read() } as const }),
  });
}
/** A wait is printed when this changes, not on every poll. */
function waitKey(
  frontier: T.PrContext,
  headRefOid: string | null,
  reason: T.QueueWaitReason
): string {
  const count =
    reason.kind === "pending-checks"
      ? reason.pending.length
      : reason.kind === "merge-queue"
        ? reason.unmergedCount
        : "";
  return `${reason.kind}:${frontier.number}:${headRefOid}:${count}`;
}
export async function runSimple(args: {
  readonly dependencies: RunDependencies;
  readonly contexts: T.NonEmpty<T.PrContext>;
  readonly mode: T.WatchMode;
  readonly statusOnly: boolean;
  readonly options: T.PollingOptions;
  readonly started?: number;
}): Promise<T.TerminalVerdict> {
  const stamp = verdictFactory(args.dependencies.clock, args.mode);
  const firstReadSettled = settleTracker(args.dependencies.clock);
  let lastTable: string | null = null;
  let lastWaitKey: string | null = null;
  const step = async (): Promise<StepResult<T.TerminalVerdict>> => {
    const rows: T.PrSnapshot[] = [];
    for (const context of args.contexts)
      rows.push(
        await readSnapshot({
          reader: args.dependencies.reader,
          context,
          pendingHistory: "include",
          allowDraft: args.options.allowDraft,
        })
      );
    const complete = nonEmpty(rows);
    if (complete === null) throw new Error("watch context cannot be empty");
    // Every row, or a commit's minute would start only once the rows before it are done.
    const settledRows = new Set(rows.filter(firstReadSettled));
    const settled: Settled = (row) => settledRows.has(row);
    if (args.statusOnly)
      return {
        kind: "terminal",
        verdict: stamp({
          kind: "STATUS",
          terminal: true,
          exitCode: 0,
          reason: "status-only",
          rows: complete,
        }),
      };
    if (args.mode === "queued-stack")
      throw new Error("queued-stack requires status-only in the simple runner");
    // Print the table when it changes, as queued mode does, not every poll.
    const table = JSON.stringify(complete);
    if (args.mode === "stack" && table !== lastTable)
      args.dependencies.emit(
        stamp(
          { kind: "STATUS", terminal: false, reason: "poll", rows: complete },
          args.mode
        )
      );
    lastTable = table;
    const decision =
      args.mode === "single"
        ? classifyPr(complete[0], args.options.allowDraft, settled)
        : selectTierMajorStackDecision(complete, args.options.allowDraft, settled);
    if (decision.kind === "blocker")
      return {
        kind: "terminal",
        verdict: blockerVerdict(stamp, decision.blocker),
      };
    if (decision.kind === "ready" || decision.kind === "merged")
      return {
        kind: "terminal",
        verdict: stamp(
          {
            kind: "READY",
            terminal: true,
            exitCode: 0,
            scope: { kind: "single", pr: decision.pr },
          },
          args.mode
        ),
      };
    if (decision.kind === "clear")
      return {
        kind: "terminal",
        verdict: stamp(
          {
            kind: "READY",
            terminal: true,
            exitCode: 0,
            scope: { kind: "stack", prs: decision.prs },
          },
          args.mode
        ),
      };
    const key = waitKey(decision.frontier, decision.headRefOid, decision.reason);
    if (key !== lastWaitKey)
      args.dependencies.emit(
        stamp({
          kind: "WAITING",
          terminal: false,
          frontier: decision.frontier,
          headRefOid: decision.headRefOid,
          reason: decision.reason,
        })
      );
    lastWaitKey = key;
    return {
      kind: "sleep",
      seconds: args.options.interval,
      onDeadline: () =>
        stamp({
          kind: "TIMEOUT",
          terminal: true,
          exitCode: 5,
          frontier: decision.frontier,
          headRefOid: decision.headRefOid,
          reason: decision.reason,
        }),
    };
  };
  return pollUntilTerminal({
    dependencies: args.dependencies,
    options: args.options,
    stamp,
    step,
    started: args.started,
    ...(args.statusOnly ? { retries: NO_RETRY } : {}),
  });
}
export type QueueWork =
  | {
      readonly kind: "whole-stack-sweep";
      readonly remaining: T.NonEmpty<T.PrContext>;
    }
  | { readonly kind: "frontier-poll"; readonly frontier: T.PrContext };
export interface QueueState {
  readonly queue: T.NonEmpty<T.PrContext>;
  readonly snapshots: ReadonlyMap<T.PrNumber, T.PrSnapshot>;
  readonly work: QueueWork | null;
  readonly nextSweepAt: number;
  readonly frontier: T.PrContext | null;
  readonly lastWaitKey: string | null;
  /** Since when the frontier could land and nobody was asked to merge it. */
  readonly unqueuedSince: number | null;
  readonly startedAt: number;
}
export const createQueueState = (
  queue: T.NonEmpty<T.PrContext>,
  now: number
): QueueState => ({
  queue,
  snapshots: new Map(),
  work: { kind: "whole-stack-sweep", remaining: queue },
  nextSweepAt: now,
  frontier: null,
  lastWaitKey: null,
  unqueuedSince: null,
  startedAt: now,
});
const orderedRows = (state: QueueState): T.PrSnapshot[] =>
  state.queue.flatMap((context) => {
    const row = state.snapshots.get(context.number);
    return row === undefined ? [] : [row];
  });
const activeRows = (state: QueueState): T.PrSnapshot[] =>
  orderedRows(state).filter((row) => row.kind !== "merged");
export function planQueue(state: QueueState, now: number): QueueState {
  if (state.work !== null) return state;
  if (state.snapshots.size === 0 || now >= state.nextSweepAt) {
    const remaining = nonEmpty(
      state.queue.filter(
        (context) => state.snapshots.get(context.number)?.kind !== "merged"
      )
    );
    if (remaining !== null)
      return { ...state, work: { kind: "whole-stack-sweep", remaining } };
  }
  const frontier = activeRows(state)[0]?.context;
  return frontier === undefined
    ? state
    : { ...state, work: { kind: "frontier-poll", frontier } };
}
export interface QueueSnapshotResult {
  readonly state: QueueState;
  readonly completedSweepRows: T.NonEmpty<T.PrSnapshot> | null;
}
export function applyQueueSnapshot(
  state: QueueState,
  snapshot: T.PrSnapshot,
  now: number,
  options: T.PollingOptions
): QueueSnapshotResult {
  if (state.work === null) throw new Error("queue has no read in flight");
  const snapshots = new Map(state.snapshots);
  snapshots.set(snapshot.context.number, snapshot);
  const base = { ...state, snapshots };
  if (state.work.kind === "frontier-poll")
    return { state: { ...base, work: null }, completedSweepRows: null };
  const [head, ...tail] = state.work.remaining;
  if (head.number !== snapshot.context.number)
    throw new Error("snapshot does not match sweep head");
  const remaining = nonEmpty(tail);
  if (remaining !== null)
    return {
      state: { ...base, work: { kind: "whole-stack-sweep", remaining } },
      completedSweepRows: null,
    };
  const rows = nonEmpty(
    state.queue.flatMap((context) => {
      const row = snapshots.get(context.number);
      return row === undefined ? [] : [row];
    })
  );
  if (rows === null || rows.length !== state.queue.length)
    throw new Error("sweep completed without every snapshot");
  return {
    state: { ...base, work: null, nextSweepAt: now + options.sweepInterval },
    completedSweepRows: rows,
  };
}
export type QueueEvaluation =
  | {
      readonly kind: "complete";
      readonly state: QueueState;
      readonly merged: T.NonEmpty<T.MergedPr>;
    }
  | {
      readonly kind: "blocker";
      readonly state: QueueState;
      readonly blocker: T.MergeBlocker;
    }
  | {
      readonly kind: "advance";
      readonly state: QueueState;
      readonly merged: T.PrContext;
      readonly frontier: T.PrContext;
      readonly remaining: number;
    }
  | {
      readonly kind: "timeout";
      readonly state: QueueState;
      readonly frontier: T.PrContext;
      readonly headRefOid: string | null;
      readonly unmergedCount: number;
    }
  | {
      readonly kind: "waiting";
      readonly state: QueueState;
      readonly frontier: T.PrContext;
      readonly headRefOid: string | null;
      readonly reason: T.QueueWaitReason;
      readonly emit: boolean;
    };
export function evaluateQueue(
  state: QueueState,
  now: number,
  options: T.PollingOptions,
  settled: Settled = () => true
): QueueEvaluation {
  const active = activeRows(state);
  if (active.length === 0) {
    const merged = nonEmpty(
      orderedRows(state).flatMap((row) =>
        row.kind === "merged"
          ? [
              {
                kind: "merged-pr" as const,
                context: row.context,
                headRefOid: row.facts.headRefOid,
                mergedAt: row.facts.mergedAt,
              },
            ]
          : []
      )
    );
    if (merged === null) throw new Error("empty queue cannot complete");
    return { kind: "complete", state, merged };
  }
  const rows = nonEmpty(active);
  if (rows === null) throw new Error("active queue cannot be empty");
  const blocker = stackBlocker(rows, options.allowDraft);
  if (blocker !== null) return { kind: "blocker", state, blocker };
  const frontier = rows[0].context;
  if (state.frontier !== null && state.frontier.number !== frontier.number)
    return {
      kind: "advance",
      state: { ...state, frontier, lastWaitKey: null, unqueuedSince: null },
      merged: state.frontier,
      frontier,
      remaining: active.length,
    };
  const row = rows[0];
  const landing = row.kind === "open" ? row.landing : undefined;
  const held = waitReason(row, settled);
  const unqueuedSince =
    landing === "nobody" && (held === null || held.kind === "merge-blocked")
      ? (state.unqueuedSince ?? now)
      : null;
  // A PR leaves the queue a moment before it reads as merged, hence the grace.
  if (unqueuedSince !== null && now - unqueuedSince >= SETTLE_SECONDS)
    return {
      kind: "blocker",
      state,
      blocker: gate(row, "not-queued"),
    };
  if (deadlinePassed(state.startedAt, options, now))
    return {
      kind: "timeout",
      state: { ...state, frontier },
      frontier,
      headRefOid: row.facts.headRefOid,
      unmergedCount: active.length,
    };
  // The merge queue took the PR, so GitHub holds nothing against it.
  const reason =
    landing !== "merge-queue" && held !== null
      ? held
      : { kind: "merge-queue" as const, unmergedCount: active.length };
  const key = waitKey(frontier, row.facts.headRefOid, reason);
  return {
    kind: "waiting",
    state: { ...state, frontier, lastWaitKey: key, unqueuedSince },
    frontier,
    headRefOid: row.facts.headRefOid,
    reason,
    emit: state.lastWaitKey !== key,
  };
}
export async function runQueued(args: {
  readonly dependencies: RunDependencies;
  readonly contexts: T.NonEmpty<T.PrContext>;
  readonly options: T.PollingOptions;
  readonly started?: number;
}): Promise<T.QueueTerminalVerdict> {
  const started = args.started ?? args.dependencies.clock.now();
  let state = createQueueState(args.contexts, started);
  const stamp = verdictFactory(args.dependencies.clock, "queued-stack");
  const settled = settleTracker(args.dependencies.clock);
  args.dependencies.emit(
    stamp({ kind: "QUEUE", terminal: false, queue: args.contexts })
  );
  const step = async (): Promise<StepResult<T.QueueTerminalVerdict>> => {
    state = planQueue(state, args.dependencies.clock.now());
    if (state.work === null) {
      const complete = evaluateQueue(
        state,
        args.dependencies.clock.now(),
        args.options
      );
      if (complete.kind !== "complete")
        throw new Error("queue has no work while active");
      return {
        kind: "terminal",
        verdict: stamp({
          kind: "COMPLETE",
          terminal: true,
          exitCode: 0,
          queue: state.queue,
          merged: complete.merged,
        }),
      };
    }
    const context =
      state.work.kind === "whole-stack-sweep"
        ? state.work.remaining[0]
        : state.work.frontier;
    const snapshot = await readSnapshot({
      reader: args.dependencies.reader,
      context,
      pendingHistory: "omit",
      allowDraft: args.options.allowDraft,
    });
    settled(snapshot);
    const applied = applyQueueSnapshot(
      state,
      snapshot,
      args.dependencies.clock.now(),
      args.options
    );
    state = applied.state;
    if (applied.completedSweepRows !== null)
      args.dependencies.emit(
        stamp({
          kind: "STATUS",
          terminal: false,
          reason: "whole-stack-sweep",
          rows: applied.completedSweepRows,
        })
      );
    if (state.work !== null) return { kind: "continue" };
    const evaluation = evaluateQueue(
      state,
      args.dependencies.clock.now(),
      args.options,
      settled
    );
    state = evaluation.state;
    switch (evaluation.kind) {
      case "complete":
        return {
          kind: "terminal",
          verdict: stamp({
            kind: "COMPLETE",
            terminal: true,
            exitCode: 0,
            queue: state.queue,
            merged: evaluation.merged,
          }),
        };
      case "blocker":
        return {
          kind: "terminal",
          verdict: blockerVerdict(stamp, evaluation.blocker),
        };
      case "advance":
        args.dependencies.emit(
          stamp({
            kind: "ADVANCE",
            terminal: false,
            merged: evaluation.merged,
            frontier: evaluation.frontier,
            remaining: evaluation.remaining,
          })
        );
        return { kind: "continue" };
      case "timeout":
        return {
          kind: "terminal",
          verdict: stamp({
            kind: "TIMEOUT",
            terminal: true,
            exitCode: 5,
            reason: {
              kind: "queued-stack",
              frontier: evaluation.frontier,
              headRefOid: evaluation.headRefOid,
              unmergedCount: evaluation.unmergedCount,
            },
          }),
        };
      case "waiting":
        if (evaluation.emit)
          args.dependencies.emit(
            stamp({
              kind: "WAITING",
              terminal: false,
              frontier: evaluation.frontier,
              headRefOid: evaluation.headRefOid,
              reason: evaluation.reason,
            })
          );
        return { kind: "sleep", seconds: args.options.interval };
      default: {
        const exhaustive: never = evaluation;
        return exhaustive;
      }
    }
  };
  return pollUntilTerminal({
    dependencies: args.dependencies,
    options: args.options,
    stamp,
    step,
    started,
  });
}
