import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GhGitHubReader, WatcherQueryError } from "./github.ts";
import {
  applyQueueSnapshot,
  assessGitHubMerge,
  classifyPr,
  createQueueState,
  evaluateQueue,
  planQueue,
  queryBackoffSeconds,
  readSnapshot,
  runQueued,
  runSimple,
  selectTierMajorStackDecision,
} from "./policy.ts";
import {
  assertMatches,
  fakeReader,
  failedCheck,
  passingCheck,
  pendingCheck,
} from "./fakes.test-helper.ts";
import { renderStatusTable } from "./render.ts";
import type {
  GitHubReader,
  NonEmpty,
  PollingOptions,
  PrContext,
  PrSnapshot,
  ProgressVerdict,
  PullRequestFacts,
  RollupState,
} from "./types.ts";
import { parsePrNumber } from "./types.ts";

const context = (number: number): PrContext => ({
  owner: "owner",
  repo: "repo",
  number: parsePrNumber(number),
});
const options = {
  interval: 10,
  sweepInterval: 300,
  timeout: 0,
  maxQueryErrors: 5,
  allowDraft: false,
} satisfies PollingOptions;

describe("readiness truth table", () => {
  it("covers every specified row and every UNKNOWN rollup value", () => {
    const cases: readonly [
      PullRequestFacts["mergeStateStatus"],
      RollupState,
      "allowed" | "held" | "refused",
    ][] = [
      ["BLOCKED", "FAILURE", "refused"],
      ["BLOCKED", "ERROR", "refused"],
      ["BLOCKED", "PENDING", "held"],
      ["BLOCKED", "SUCCESS", "held"],
      ["BLOCKED", null, "held"],
      ["UNSTABLE", "FAILURE", "allowed"],
      ["UNKNOWN", "ERROR", "allowed"],
      ["UNKNOWN", "EXPECTED", "allowed"],
      ["UNKNOWN", "FAILURE", "allowed"],
      ["UNKNOWN", "PENDING", "allowed"],
      ["UNKNOWN", "SUCCESS", "allowed"],
      ["UNKNOWN", null, "allowed"],
      ["CLEAN", "SUCCESS", "allowed"],
    ];
    for (const [mergeStateStatus, headRollupState, expected] of cases) {
      assert.equal(
        assessGitHubMerge({ mergeStateStatus, headRollupState }).kind,
        expected
      );
    }
  });

  it("turns a clean visible list plus GitHub refusal into an explicit CI blocker", async () => {
    const reader = fakeReader({
      facts: { mergeStateStatus: "BLOCKED" },
      fastPath: { kind: "checks", checks: [passingCheck()] },
      commitRollups: [{ oid: "head", state: "FAILURE" }],
    });
    const snapshot = await readSnapshot({
      reader,
      context: context(1),
      pendingHistory: "include",
      allowDraft: false,
    });
    assert.equal(snapshot.kind, "open");
    assert.equal(snapshot.ci.kind, "ci-github-rejected");
    assertMatches(classifyPr(snapshot), {
      kind: "blocker",
      blocker: { kind: "failing-checks" },
    });
  });
});

describe("snapshot query planning", () => {
  it("does not query commit rollups while queued checks are pending", async () => {
    const reader = fakeReader({
      fastPath: { kind: "checks", checks: [pendingCheck()] },
    });
    const snapshot = await readSnapshot({
      reader,
      context: context(2),
      pendingHistory: "omit",
      allowDraft: false,
    });
    assert.equal(snapshot.kind, "open");
    assert.equal(snapshot.ci.kind, "ci-pending");
    assert.deepEqual(reader.calls, [
      "pullRequest",
      "reviewThreadPage:null",
      "checksFastPath",
    ]);
  });

  it("queries rollups for settled and failed lists", async () => {
    const settled = fakeReader();
    await readSnapshot({
      reader: settled,
      context: context(3),
      pendingHistory: "omit",
      allowDraft: false,
    });
    assert.ok(settled.calls.includes("commitRollups"), settled.calls.join(", "));

    const failed = fakeReader({
      fastPath: { kind: "checks", checks: [failedCheck()] },
    });
    await readSnapshot({
      reader: failed,
      context: context(4),
      pendingHistory: "omit",
      allowDraft: false,
    });
    assert.ok(failed.calls.includes("commitRollups"), failed.calls.join(", "));
  });

  it("reads review threads and checks at the same time", { timeout: 2000 }, async () => {
    const base = fakeReader();
    let started = 0;
    let bothStarted: () => void = () => {};
    const both = new Promise<void>((resolve) => { bothStarted = resolve; });
    const arrive = async () => { if (++started === 2) bothStarted(); await both; };
    const snapshot = await readSnapshot({
      reader: {
        ...base,
        async reviewThreadPage(pr, after) { await arrive(); return base.reviewThreadPage(pr, after); },
        async checksFastPath(pr) { await arrive(); return base.checksFastPath(pr); },
      },
      context: context(1),
      pendingHistory: "include",
      allowDraft: false,
    });
    assertMatches(snapshot, { kind: "open", ci: { kind: "ci-clean" } });
  });

  it("short-circuits merged rows before threads and checks", async () => {
    const reader = fakeReader({
      facts: { state: "MERGED", mergedAt: "2026-07-26T00:00:00Z" },
    });
    assert.equal(
      (
        await readSnapshot({
          reader,
          context: context(5),
          pendingHistory: "include",
          allowDraft: false,
        })
      ).kind,
      "merged"
    );
    assert.deepEqual(reader.calls, ["pullRequest"]);
  });
});

it("scans stacks tier-major so an upstack conflict outranks frontier CI", async () => {
  const frontier = await readSnapshot({
    reader: fakeReader({
      fastPath: { kind: "checks", checks: [failedCheck()] },
      commitRollups: [{ oid: "head", state: "FAILURE" }],
    }),
    context: context(10),
    pendingHistory: "omit",
    allowDraft: false,
  });
  const upstack = await readSnapshot({
    reader: fakeReader({ facts: { mergeable: "CONFLICTING" } }),
    context: context(11),
    pendingHistory: "omit",
    allowDraft: false,
  });
  const decision = selectTierMajorStackDecision([frontier, upstack]);
  assertMatches(decision, {
    kind: "blocker",
    blocker: { kind: "merge-conflicts", pr: { number: 11 } },
  });
});

it("attributes a stack wait to the PR whose checks are pending, not the bottom", async () => {
  const readyBottom = await readSnapshot({
    reader: fakeReader(),
    context: context(20),
    pendingHistory: "omit",
    allowDraft: false,
  });
  const pendingUpstack = await readSnapshot({
    reader: fakeReader({
      fastPath: { kind: "checks", checks: [pendingCheck("upstack-build")] },
    }),
    context: context(21),
    pendingHistory: "omit",
    allowDraft: false,
  });
  const decision = selectTierMajorStackDecision([readyBottom, pendingUpstack]);
  assertMatches(decision, {
    kind: "waiting",
    frontier: { number: 21 },
    reason: { kind: "pending-checks", pending: [{ name: "upstack-build" }] },
  });
});

it("waits on a draft while checks are pending, then reports the draft gate", async () => {
  const pending = await readSnapshot({
    reader: fakeReader({
      facts: { isDraft: true },
      fastPath: { kind: "checks", checks: [pendingCheck()] },
    }),
    context: context(12),
    pendingHistory: "omit",
    allowDraft: false,
  });
  assert.equal(classifyPr(pending).kind, "waiting");

  const settled = await readSnapshot({
    reader: fakeReader({ facts: { isDraft: true } }),
    context: context(12),
    pendingHistory: "omit",
    allowDraft: false,
  });
  assertMatches(classifyPr(settled), {
    kind: "blocker",
    blocker: { kind: "merge-gate", reason: "draft-pr" },
  });
});

describe("mergeability GitHub has not computed yet", () => {
  const unknown = { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" } as const;
  const snapshot = (number: number, facts = {}) =>
    readSnapshot({
      reader: fakeReader({ facts }),
      context: context(number),
      pendingHistory: "omit",
      allowDraft: false,
    });

  it("waits in single mode and reports READY once GitHub answers", async () => {
    let reads = 0;
    const base = fakeReader();
    const emitted: ProgressVerdict[] = [];
    const sleeps: number[] = [];
    let now = 0;
    const result = await runSimple({
      dependencies: {
        reader: {
          ...base,
          async pullRequest(pr: PrContext) {
            reads += 1;
            const facts = await base.pullRequest(pr);
            return reads === 1 ? { ...facts, ...unknown } : facts;
          },
        },
        clock: {
          now: () => now,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          async sleep(seconds) { sleeps.push(seconds); now += seconds; },
        },
        emit: (verdict) => emitted.push(verdict),
      },
      contexts: [context(1)], mode: "single", statusOnly: false, options: { ...options, interval: 60 },
    });
    assertMatches(emitted, [{ kind: "WAITING", reason: { kind: "mergeability-unknown" } }]);
    assert.deepEqual(sleeps, [60]);
    assertMatches(result, { kind: "READY", scope: { pr: { proof: { mergeability: "clear" } } } });
  });

  it("waits on the unknown PR in --stack mode instead of clearing the stack", async () => {
    const decision = selectTierMajorStackDecision([await snapshot(60), await snapshot(61, unknown)]);
    assertMatches(decision, {
      kind: "waiting",
      frontier: { number: 61 },
      reason: { kind: "mergeability-unknown" },
    });
  });

  it("does not call an unknown queued frontier blocker-free", async () => {
    let state = createQueueState([context(62)], 0);
    state = applyQueueSnapshot(state, await snapshot(62, unknown), 0, options).state;
    assertMatches(evaluateQueue(state, 0, options), {
      kind: "waiting",
      reason: { kind: "mergeability-unknown" },
    });
  });

  it("does not show unknown mergeability as clear in the status table", async () => {
    const table = renderStatusTable([await snapshot(63, unknown)]);
    assert.doesNotMatch(table, /\| ✅ \|\n$/);
    assert.match(table, /\| ⏳ mergeability unknown \|\n$/);
  });
});

describe("a PR whose branch is behind its base", () => {
  // With "require branches to be up to date" on, GitHub holds the merge and reports BEHIND.
  const behind = { mergeStateStatus: "BEHIND" } as const;
  const snapshot = (number: number) =>
    readSnapshot({
      reader: fakeReader({ facts: behind }),
      context: context(number),
      pendingHistory: "omit",
      allowDraft: false,
    });

  it("is a merge-gate blocker, not READY, on one PR and on a stack", async () => {
    const expected = { kind: "blocker", blocker: { kind: "merge-gate", reason: "behind-base" } };
    assertMatches(classifyPr(await snapshot(70)), expected);
    assertMatches(selectTierMajorStackDecision([await snapshot(71)]), expected);
  });

  it("is a blocker for a queued frontier instead of a wait for the queue", async () => {
    const state = applyQueueSnapshot(createQueueState([context(72)], 0), await snapshot(72), 0, options).state;
    assertMatches(evaluateQueue(state, 0, options), {
      kind: "blocker",
      blocker: { kind: "merge-gate", reason: "behind-base" },
    });
  });

  it("does not show as clear in the status table", async () => {
    assert.match(renderStatusTable([await snapshot(73)]), /\| ⚠️ behind base \|\n$/);
  });
});

describe("a PR whose base requires an approving review", () => {
  // Branch protection holds the merge, so GitHub reports BLOCKED with green checks.
  const unapproved = { reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED" } as const;
  const snapshot = (number: number, facts = {}) =>
    readSnapshot({
      reader: fakeReader({ facts }),
      context: context(number),
      pendingHistory: "omit",
      allowDraft: false,
    });

  it("waits for the approval in single mode, and reports READY once it is in", async () => {
    let reads = 0;
    const base = fakeReader();
    const emitted: ProgressVerdict[] = [];
    let now = 0;
    const result = await runSimple({
      dependencies: {
        reader: {
          ...base,
          async pullRequest(pr: PrContext) {
            reads += 1;
            const facts = await base.pullRequest(pr);
            return reads === 1 ? { ...facts, ...unapproved } : facts;
          },
        },
        clock: { now: () => now, observedAt: () => "2026-07-26T00:00:00.000Z", async sleep(seconds) { now += seconds; } },
        emit: (verdict) => emitted.push(verdict),
      },
      contexts: [context(1)], mode: "single", statusOnly: false, options: { ...options, interval: 60 },
    });
    assertMatches(emitted, [{ kind: "WAITING", reason: { kind: "review-required" } }]);
    assertMatches(result, { kind: "READY", scope: { pr: { proof: { gate: { reviewDecision: "APPROVED" } } } } });
  });

  it("is READY with no review rule, and waits in --stack mode and on a queued frontier", async () => {
    assertMatches(classifyPr(await snapshot(70, { reviewDecision: null })), { kind: "ready" });
    assertMatches(selectTierMajorStackDecision([await snapshot(71), await snapshot(72, unapproved)]), {
      kind: "waiting",
      frontier: { number: 72 },
      reason: { kind: "review-required" },
    });
    let state = createQueueState([context(73)], 0);
    state = applyQueueSnapshot(state, await snapshot(73, unapproved), 0, options).state;
    assertMatches(evaluateQueue(state, 0, options), { kind: "waiting", reason: { kind: "review-required" } });
  });

  it("shows the missing approval in the status table", async () => {
    assert.match(renderStatusTable([await snapshot(74, unapproved)]), /\| ⏳ review required \|\n$/);
  });
});

describe("a PR with no checks", () => {
  // gh pr checks exits 1 when a branch has no checks, and the rollup is null.
  const noChecks = () =>
    fakeReader({
      fastPath: { kind: "unusable", exitCode: 1, stderr: "no checks reported on the 'feature' branch\n" },
    });
  const run = async (reader: GitHubReader, mode: "single" | "queued-stack", statusOnly = false) => {
    let now = 0;
    const emitted: ProgressVerdict[] = [];
    const dependencies = {
      reader,
      clock: {
        now: () => now,
        observedAt: () => "2026-07-26T00:00:00.000Z",
        async sleep(seconds: number) { now += seconds; },
      },
      emit: (verdict: ProgressVerdict) => emitted.push(verdict),
    };
    const result = mode === "queued-stack" && !statusOnly
      ? await runQueued({ dependencies, contexts: [context(1)], options: { ...options, timeout: 600 } })
      : await runSimple({ dependencies, contexts: [context(1)], mode, statusOnly, options });
    return { result, emitted, now };
  };

  it("waits a minute for checks to show up, then reports READY", async () => {
    const { result, emitted, now } = await run(noChecks(), "single");
    assert.ok(emitted.every((verdict) => verdict.kind === "WAITING" && verdict.reason.kind === "no-checks"));
    assert.ok(emitted.length > 0);
    assertMatches(result, { kind: "READY", exitCode: 0 });
    assert.equal(now, 60);
  });

  it("waits on a queued frontier the same way, then on the merge queue", async () => {
    const { emitted } = await run(noChecks(), "queued-stack");
    assertMatches(emitted.slice(0, 2), [
      { kind: "QUEUE" },
      { kind: "STATUS" },
    ]);
    assert.ok(emitted.some((verdict) => verdict.kind === "WAITING" && verdict.reason.kind === "no-checks"));
    assert.ok(emitted.some((verdict) => verdict.kind === "WAITING" && verdict.reason.kind === "merge-queue"));
  });

  it("shows no checks in one --status-only pass", async () => {
    const { result, now } = await run(noChecks(), "single", true);
    assertMatches(result, { kind: "STATUS", exitCode: 0 });
    assert.equal(now, 0);
    assert.match(renderStatusTable((result as { rows: NonEmpty<PrSnapshot> }).rows), /\| no checks \|/);
  });
});

it("waits out a GitHub rate limit instead of spending the query-error budget", async () => {
  let limited = options.maxQueryErrors + 1;
  const real = fakeReader();
  const facts = JSON.stringify({
    mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED", headRefOid: "head",
    headRefName: "feature", baseRefName: "main", state: "OPEN", mergedAt: null, isDraft: false,
  });
  const gh = new GhGitHubReader(async () =>
    limited-- > 0
      ? { code: 1, stdout: "", stderr: "GraphQL: API rate limit exceeded for user ID 1.\n" }
      : { code: 0, stdout: facts, stderr: "" }
  );
  const emitted: ProgressVerdict[] = [];
  let now = 0;
  const result = await runSimple({
    dependencies: {
      reader: { ...real, pullRequest: (pr) => gh.pullRequest(pr) },
      clock: { now: () => now, observedAt: () => "2026-07-26T00:00:00.000Z", async sleep(seconds) { now += seconds; } },
      emit: (verdict) => verdict.kind === "RETRY" && emitted.push(verdict),
    },
    contexts: [context(1)], mode: "single", statusOnly: false, options,
  });
  assertMatches(result, { kind: "READY" });
  assert.equal(emitted.length, options.maxQueryErrors + 1);
  for (const verdict of emitted)
    assertMatches(verdict, { kind: "RETRY", failure: { kind: "rate-limited" }, retryInSeconds: 300 });
});

it("prints the --stack status table only when it changes", async () => {
  let now = 0;
  const pending = fakeReader({ fastPath: { kind: "checks", checks: [pendingCheck()] } });
  const passed = fakeReader();
  const emitted: ProgressVerdict[] = [];
  const result = await runSimple({
    dependencies: {
      reader: { ...pending, checksFastPath: (pr) => (now < 30 ? pending : passed).checksFastPath(pr) },
      clock: { now: () => now, observedAt: () => "2026-07-26T00:00:00.000Z", async sleep(seconds) { now += seconds; } },
      emit: (verdict) => emitted.push(verdict),
    },
    contexts: [context(1), context(2)], mode: "stack", statusOnly: false, options,
  });
  assertMatches(result, { kind: "READY" });
  assert.deepEqual(
    emitted.map((verdict) => verdict.kind),
    ["STATUS", "WAITING", "WAITING", "WAITING", "STATUS", "WAITING", "WAITING", "WAITING"]
  );
});

describe("queued-stack cadence", () => {
  async function openSnapshot(pr: PrContext) {
    return readSnapshot({
      reader: fakeReader(),
      context: pr,
      pendingHistory: "omit",
      allowDraft: false,
    });
  }

  it("drops a sweep head only after its snapshot succeeds", async () => {
    const queue = [
      context(20),
      context(21),
      context(22),
    ] satisfies NonEmpty<PrContext>;
    let state = createQueueState(queue, 0);
    const first = await openSnapshot(queue[0]);
    state = applyQueueSnapshot(state, first, 0, options).state;
    assertMatches(state.work, {
      kind: "whole-stack-sweep",
      remaining: [{ number: 21 }, { number: 22 }],
    });
    const second = await openSnapshot(queue[1]);
    state = applyQueueSnapshot(state, second, 60, options).state;
    assertMatches(state.work, {
      kind: "whole-stack-sweep",
      remaining: [{ number: 22 }],
    });
  });

  it("resumes the sweep at the PR whose read failed", async () => {
    const middle = context(21);
    const base = fakeReader();
    let failNext = true;
    const timeline: string[] = [];
    const reader = {
      ...base,
      async pullRequest(pr: PrContext) {
        if (pr.number === middle.number && failNext) {
          failNext = false;
          timeline.push(`fail:${pr.number}`);
          throw new WatcherQueryError({
            kind: "command-exit",
            retryable: true,
            detail: "rate limited",
            code: 1,
          });
        }
        timeline.push(`read:${pr.number}`);
        return base.pullRequest(pr);
      },
    } satisfies GitHubReader;
    let now = 0;
    let sleeps = 0;
    const running = runQueued({
      dependencies: {
        reader,
        clock: {
          now: () => now,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          async sleep(seconds) {
            timeline.push("sleep");
            now += seconds;
            sleeps += 1;
            if (sleeps === 2) throw new Error("stop after resume proof");
          },
        },
        emit(verdict) {
          timeline.push(`emit:${verdict.kind}`);
        },
      },
      contexts: [context(20), middle, context(22)],
      options,
    });
    await assert.rejects(running, { message: "stop after resume proof" });
    assert.deepEqual(timeline, [
      "emit:QUEUE",
      "read:20",
      "fail:21",
      "emit:RETRY",
      "sleep",
      "read:21",
      "read:22",
      "emit:STATUS",
      "emit:WAITING",
      "sleep",
    ]);
  });

  it("emits a completed sweep only after its final successful snapshot", async () => {
    const queue = [context(30), context(31)] satisfies NonEmpty<PrContext>;
    let state = createQueueState(queue, 0);
    const first = applyQueueSnapshot(
      state,
      await openSnapshot(queue[0]),
      0,
      options
    );
    assert.equal(first.completedSweepRows, null);
    state = first.state;
    const second = applyQueueSnapshot(
      state,
      await openSnapshot(queue[1]),
      5,
      options
    );
    assert.deepEqual(
      second.completedSweepRows?.map((row) => Number(row.context.number)),
      [30, 31]
    );
    assert.equal(second.state.nextSweepAt, 305);
  });

  it("ADVANCE continues directly to the new frontier without sleeping", async () => {
    const one = context(40);
    const two = context(41);
    const base = fakeReader();
    const reads = new Map<number, number>();
    const timeline: string[] = [];
    const reader = {
      ...base,
      async pullRequest(pr: PrContext) {
        timeline.push(`read:${pr.number}`);
        const facts = await base.pullRequest(pr);
        const count = (reads.get(pr.number) ?? 0) + 1;
        reads.set(pr.number, count);
        return pr.number === one.number && count > 1
          ? {
              ...facts,
              state: "MERGED" as const,
              mergedAt: "2026-07-26T00:00:00Z",
            }
          : facts;
      },
    } satisfies GitHubReader;
    let now = 0;
    let sleeps = 0;
    const emitted: ProgressVerdict[] = [];
    const running = runQueued({
      dependencies: {
        reader,
        clock: {
          now: () => now,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          async sleep(seconds) {
            timeline.push("sleep");
            now += seconds;
            sleeps += 1;
            if (sleeps === 2) throw new Error("stop after advance proof");
          },
        },
        emit(verdict) {
          emitted.push(verdict);
          timeline.push(`emit:${verdict.kind}`);
        },
      },
      contexts: [one, two],
      options,
    });
    await assert.rejects(running, { message: "stop after advance proof" });
    assert.ok(emitted.some((event) => event.kind === "ADVANCE"));
    const firstSleep = timeline.indexOf("sleep");
    assert.deepEqual(timeline.slice(firstSleep, firstSleep + 5), [
      "sleep",
      "read:40",
      "emit:ADVANCE",
      "read:41",
      "emit:WAITING",
    ]);
  });

  it("deduplicates identical waits and schedules the next due sweep", async () => {
    const queue = [context(50)] satisfies NonEmpty<PrContext>;
    let state = createQueueState(queue, 0);
    state = applyQueueSnapshot(
      state,
      await openSnapshot(queue[0]),
      0,
      options
    ).state;
    const first = evaluateQueue(state, 0, options);
    assert.equal(first.kind, "waiting");
    assert.equal(first.emit, true);
    const second = evaluateQueue(first.state, 10, options);
    assert.equal(second.kind, "waiting");
    assert.equal(second.emit, false);
    assert.equal(planQueue(second.state, 300).work?.kind, "whole-stack-sweep");
  });
});

it("uses the specified retry floor and cap", () => {
  assert.equal(queryBackoffSeconds(1, 1), 60);
  assert.equal(queryBackoffSeconds(1, 2), 120);
  assert.equal(queryBackoffSeconds(60, 4), 300);
});


describe("polling deadline sleeps", () => {
  for (const mode of ["single", "queued-stack", "query-retry"] as const) {
    it(`caps ${mode} sleeps at the configured deadline`, async () => {
      let now = 0;
      const sleeps: number[] = [];
      const pending = fakeReader({ fastPath: { kind: "checks", checks: [pendingCheck()] } });
      const reader = mode === "query-retry"
        ? { ...pending, async pullRequest(): Promise<PullRequestFacts> {
          throw new WatcherQueryError({ kind: "command-exit", retryable: true, code: 1, detail: "temporary failure" });
        } }
        : pending;
      const dependencies = {
        reader,
        clock: {
          now: () => now,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          async sleep(seconds: number) { sleeps.push(seconds); now += seconds; },
        },
        emit() {},
      };
      const polling = { ...options, interval: 60, timeout: 5 };
      const result = mode === "queued-stack"
        ? await runQueued({ dependencies, contexts: [context(1)], options: polling })
        : await runSimple({ dependencies, contexts: [context(1)], mode: "single", statusOnly: false, options: polling });
      assert.equal(result.kind, "TIMEOUT");
      assert.deepEqual(sleeps, [5]);
      assert.equal(now, 5);
    });
  }
  it("ends at --timeout when a GitHub query never answers", { timeout: 3000 }, async () => {
    const started = performance.now();
    const result = await runSimple({
      dependencies: {
        reader: { ...fakeReader(), pullRequest: () => new Promise<PullRequestFacts>(() => {}) },
        clock: {
          now: () => performance.now() / 1000,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          sleep: (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
        },
        emit() {},
      },
      contexts: [context(1)], mode: "single", statusOnly: false,
      options: { ...options, timeout: 0.2 },
    });
    assertMatches(result, { kind: "TIMEOUT", exitCode: 5, reason: { kind: "status-unavailable" } });
    assert.ok(performance.now() - started < 1000);
  });
  it("preserves the polling interval when the deadline is disabled", async () => {
    let now = 0;
    let reads = 0;
    const sleeps: number[] = [];
    const pending = fakeReader({ fastPath: { kind: "checks", checks: [pendingCheck()] } });
    const passed = fakeReader({ fastPath: { kind: "checks", checks: [passingCheck()] } });
    const result = await runSimple({
      dependencies: {
        reader: {
          ...pending,
          async checksFastPath(pr) {
            reads += 1;
            return reads === 1 ? pending.checksFastPath(pr) : passed.checksFastPath(pr);
          },
        },
        clock: {
          now: () => now,
          observedAt: () => "2026-07-26T00:00:00.000Z",
          async sleep(seconds) { sleeps.push(seconds); now += seconds; },
        },
        emit() {},
      },
      contexts: [context(1)], mode: "single", statusOnly: false,
      options: { ...options, interval: 60, timeout: 0 },
    });
    assert.equal(result.kind, "READY");
    assert.deepEqual(sleeps, [60]);
  });

});
