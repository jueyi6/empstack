import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type CliRuntime, main, parseArgs } from "./cli.ts";
import {
  type GhAnswer,
  assertMatches,
  fakeGh,
  fakeReader,
  ghCheck,
  ghThread,
  passingCheck,
  pendingCheck,
} from "./fakes.test-helper.ts";
import { GhGitHubReader, WatcherQueryError, spawnCommand } from "./github.ts";
import { renderJson, renderPretty } from "./render.ts";
import type { GitHubReader, WatcherVerdict } from "./types.ts";
import { parsePrNumber } from "./types.ts";

const silentIo = { stdout: () => {}, stderr: () => {} };

function testRuntime(reader: GitHubReader): {
  readonly runtime: CliRuntime;
  readonly stdout: string[];
  readonly stderr: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    runtime: {
      reader,
      clock: {
        now: () => 0,
        observedAt: () => "2026-07-26T00:00:00.000Z",
        async sleep() {
          throw new Error("test unexpectedly slept");
        },
      },
      stdout: (value) => stdout.push(value),
      stderr: (value) => stderr.push(value),
    },
  };
}

// main() on a clock that only its own sleeps move, against a gh whose answers depend on that clock.
async function watch(argv: readonly string[], answer: (now: number, pr: number) => GhAnswer) {
  let now = 0;
  const calls: string[] = [];
  const harness = testRuntime(new GhGitHubReader(fakeGh((pr) => answer(now, pr), calls)));
  const clock = {
    ...harness.runtime.clock,
    now: () => now,
    async sleep(seconds: number) {
      now += seconds;
      if (now > 200_000) throw new Error("watch-pr never ends");
    },
  };
  const code = await main(["--owner", "o", "--repo", "r", ...argv], { ...harness.runtime, clock });
  const last = harness.stdout.at(-1) ?? "";
  return { code, now, calls, out: harness.stdout, last };
}
const PR = ["--pr", "1"];
const PRETTY = [...PR, "--pretty"];

describe("READY only when GitHub's merge state allows it", () => {
  it("waits, then times out naming the state, while GitHub reports BLOCKED with green checks", async () => {
    const blocked = () => ({ view: { mergeStateStatus: "BLOCKED" } });
    const { code, now, last } = await watch(PRETTY, blocked);
    assert.equal(code, 5, last);
    assert.equal(now, 3600);
    assert.match(last, /^TIMEOUT: GitHub holds the merge \(mergeStateStatus=BLOCKED\)/);
    assert.match((await watch([...PRETTY, "--status-only"], blocked)).last, /\| ✅ \| ✅ \| ⏳ blocked by a base branch rule \|\n$/);
    assertMatches(JSON.parse((await watch([...PR, "--stack"], blocked)).last), { kind: "TIMEOUT", reason: { kind: "merge-blocked" } });
  });

  it("stays a wait when an owner's Code Review Gate is what blocks, and counts for nothing when it blocks nothing", async () => {
    const gate = (mergeStateStatus: string) => () => ({
      view: { mergeStateStatus },
      checks: [ghCheck("ci"), ghCheck("Code Review Gate", "PENDING")],
      rollup: "PENDING" as const,
    });
    assertMatches(JSON.parse((await watch(PR, gate("BLOCKED"))).last), { kind: "TIMEOUT", reason: { kind: "merge-blocked" } });
    assert.equal((await watch(PR, gate("CLEAN"))).code, 0);
  });

  it("waits while mergeStateStatus is UNKNOWN beside MERGEABLE", async () => {
    const { code, last } = await watch(PRETTY, (now) => ({ view: { mergeStateStatus: now < 90 ? "UNKNOWN" : "BEHIND" } }));
    assert.equal(code, 6, last);
    assert.match(last, /^BLOCKER: behind-base/);
  });

  it("waits while the commit's own rollup is not finished", async () => {
    for (const state of ["PENDING", "EXPECTED"] as const) {
      const { code, now } = await watch(PR, (now) => ({ rollup: now < 300 ? state : "SUCCESS" }));
      assert.equal(code, 0);
      assert.equal(now, 300);
    }
  });

  it("does not trust one quick check in the first minute of a commit", async () => {
    const quick = [ghCheck("cla-bot")];
    const { code, last } = await watch(PRETTY, (now) => ({ checks: now < 20 ? quick : [...quick, ghCheck("test", "FAILURE")] }));
    assert.equal(code, 4, last);
    // A push while watching starts the minute over.
    const pushed = await watch([...PR, "--interval", "30"], (now) =>
      now < 60
        ? { checks: [ghCheck("ci", "IN_PROGRESS")] }
        : { view: { headRefOid: "pushed" }, checks: now < 90 ? quick : [...quick, ghCheck("test", "FAILURE")] }
    );
    assert.equal(pushed.code, 4, pushed.last);
  });

  it("does not take the gap between two jobs, or a slow start of CI, for the end of the checks", async () => {
    const build = (now: number) => ghCheck("build", now < 300 ? "IN_PROGRESS" : "SUCCESS");
    const gap = await watch([...PRETTY, "--interval", "10"], (now) => ({ checks: now < 305 ? [build(now)] : [build(now), ghCheck("test", "FAILURE")] }));
    assert.equal(gap.code, 4, gap.last);
    const alone = await watch(PRETTY, (now) => ({ checks: [build(now)] }));
    assert.deepEqual([alone.code, alone.now], [0, 360], alone.last);
    // The PR had CI before, so a new commit without any gets five minutes.
    for (const previousRollup of ["SUCCESS", "FAILURE", "PENDING"] as const) {
      const slow = await watch(PRETTY, (now) => ({ previousRollup, ...(now < 90 ? { checks: [], rollup: null } : { checks: [ghCheck("test", "FAILURE")] }) }));
      assert.equal(slow.code, 4, `${previousRollup} before: ${slow.last}`);
    }
    const never = await watch(PRETTY, () => ({ checks: [], rollup: null, previousRollup: "SUCCESS" }));
    assert.deepEqual([never.code, never.now], [0, 300], never.last);
  });

  it("says that no checks were reported instead of that none failed", async () => {
    const none = await watch(PRETTY, () => ({ checks: [], rollup: null }));
    assert.equal(none.code, 0);
    assert.match(none.last, /^READY: .*, no checks were reported on this commit, no approval missing/);
    assert.doesNotMatch(none.last, /no failing/);
    assertMatches(JSON.parse((await watch(PR, () => ({ checks: [], rollup: null }))).last), { scope: { pr: { proof: { ci: { kind: "ci-none" } } } } });
    const earlier = await watch(PRETTY, () => ({ checks: [], rollup: null, previousRollup: "SUCCESS" }));
    assert.match(earlier.last, /no checks were reported on this commit \(an earlier commit of the PR had passing ones\)/);
    const stack = await watch(["--pr", "1", "--stack", "--pretty"], (_, pr) => ({
      open: [[1, "main"], [2, "feature-1"]],
      ...(pr === 2 ? { checks: [], rollup: null } : {}),
    }));
    assert.match(stack.last, /^READY: .*no failing or pending checks \(none were reported on #2\)/);
  });

  it("shows a conflict in the table before a draft or a missing approval", async () => {
    for (const view of [{ isDraft: true }, { reviewDecision: "REVIEW_REQUIRED" }]) {
      const { last } = await watch([...PRETTY, "--status-only"], () => ({ view: { ...view, mergeable: "CONFLICTING" } }));
      assert.match(last, /\| ⚠️ conflict \|\n$/);
    }
  });
});

describe("a queued stack and who merges it", () => {
  const QUEUED = ["--queued-stack", "--stack-prs", "1,2"];
  const kinds = (out: readonly string[]) => out.map((line) => JSON.parse(line)).filter((v) => v.kind === "WAITING").map((v) => v.reason.kind);

  it("ends when the PR that could land is in no merge queue and has no auto-merge", async () => {
    for (const mergeStateStatus of ["CLEAN", "BLOCKED"]) {
      const { code, now, last } = await watch([...QUEUED, "--pretty"], () => ({ view: { mergeStateStatus } }));
      assert.equal(code, 6, last);
      assert.ok(now <= 180, `ended after ${now} s`);
      assert.match(last, new RegExp(`^BLOCKER: not-queued\npr=1\nhead=head-1\nmergeStateStatus=${mergeStateStatus}\naction=`));
    }
  });

  it("ends when the queue throws the PR out", async () => {
    const { code, now, last } = await watch(QUEUED, (now) => ({ landing: now < 600 ? "queue" : "none" }));
    assert.equal(code, 6, last);
    assert.equal(now, 660);
    assertMatches(JSON.parse(last), { blocker: { kind: "merge-gate", reason: "not-queued", pr: { number: 1 } } });
  });

  it("goes on while a queue or auto-merge has the PR, and through the moment between the queue and the merge", async () => {
    const merged = { view: { state: "MERGED", mergedAt: "now" } };
    for (const landing of ["queue", "auto", "old"] as const) {
      const { code, last, out } = await watch(QUEUED, (now, pr) =>
        now >= pr * 600 ? merged : { landing: landing !== "old" && now >= pr * 600 - 30 ? "none" : landing }
      );
      assert.equal(code, 0, `${landing}: ${last}`);
      assertMatches(JSON.parse(last), { kind: "COMPLETE" });
      assert.ok(!out.some((line) => line.includes('"RETRY"')), landing);
    }
  });

  it("reads BLOCKED as the queue's business while the PR is in it, and as a wait under auto-merge", async () => {
    const view = { mergeStateStatus: "BLOCKED" };
    assert.deepEqual(kinds((await watch(QUEUED, () => ({ view, landing: "queue" }))).out), ["merge-queue"]);
    assert.deepEqual(kinds((await watch(QUEUED, () => ({ view, landing: "auto" }))).out), ["checks-may-follow", "merge-blocked"]);
  });
});

it("writes a wait again only when it changes: fewer checks pending, or a new commit", async () => {
  const pending = (...names: string[]) => names.map((name) => ghCheck(name, "IN_PROGRESS"));
  const same = await watch(PR, () => ({ checks: pending("a", "b") }));
  assert.equal(same.now, 3600);
  assert.deepEqual(same.out.map((line) => JSON.parse(line).kind), ["WAITING", "TIMEOUT"]);
  const changing = await watch(PR, (now) => ({
    view: { headRefOid: now < 1200 ? "one" : "two" },
    checks: now < 600 ? pending("a", "b") : pending("b"),
  }));
  assert.deepEqual(
    changing.out.slice(0, -1).map((line) => JSON.parse(line)).map((v) => [v.headRefOid, v.reason.pending.length]),
    [["one", 2], ["one", 1], ["two", 1]]
  );
});

describe("what gh answers, and the verdict on it", () => {
  const failed = (state: string): GhAnswer => ({ checks: [ghCheck("lint"), ghCheck("test", state)] });
  const cases: readonly [string, readonly string[], GhAnswer, number, RegExp][] = [
    ["all green", [], {}, 0, /^READY: no merge conflicts, no unresolved review threads, no failing or pending checks, no approval missing\nhead=head-1\nmergeStateStatus=CLEAN\nreviewDecision=APPROVED\nisDraft=false\n$/],
    ["no review rule", [], { view: { reviewDecision: "" } }, 0, /^READY/],
    ["threads that are all resolved", [], { threads: [ghThread(1, { isResolved: true })] }, 0, /^READY/],
    ["a skipped check", [], failed("SKIPPED"), 0, /^READY/],
    ["a failed check", [], failed("FAILURE"), 4, /^BLOCKER: failing-checks\npr=1\nhead=head-1\nfailed=1\ntest FAILURE  https:\/\/ci\.example\/test\n$/],
    ["a cancelled check", [], failed("CANCELLED"), 4, /\ntest CANCELLED /],
    ["a check that is still running", [], failed("IN_PROGRESS"), 5, /^TIMEOUT: checks still pending\nhead=head-1\n$/],
    ["a red rollup that no listed check explains", [], { view: { mergeStateStatus: "BLOCKED" }, rollup: "FAILURE" }, 4, /\nfailed=0\nmergeStateStatus=BLOCKED\nheadRollupState=FAILURE\n$/],
    ["a red rollup of an earlier commit while a reviewer is awaited", [], { view: { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }, previousRollup: "FAILURE" }, 5, /^TIMEOUT: a reviewer/],
    ["DIRTY", [], { view: { mergeStateStatus: "DIRTY" } }, 2, /^BLOCKER: merge-conflicts\n/],
    ["an unresolved thread", [], { threads: [ghThread(1)] }, 3, /^BLOCKER: review-threads\n/],
    ["an unresolved thread after the first 100", [], { threads: [...Array.from({ length: 100 }, (_, i) => ghThread(i, { isResolved: true })), ghThread(100)] }, 3, /\nunresolved=1\nPRRT_100 /],
    ["a conflict beside a thread and a red check", [], { ...failed("FAILURE"), threads: [ghThread(1)], view: { mergeable: "CONFLICTING" } }, 2, /^BLOCKER: merge-conflicts/],
    ["a thread beside a red check", [], { ...failed("FAILURE"), threads: [ghThread(1)] }, 3, /^BLOCKER: review-threads/],
    ["changes requested", [], { view: { reviewDecision: "CHANGES_REQUESTED" } }, 6, /^BLOCKER: changes-requested/],
    ["closed", [], { view: { state: "CLOSED" } }, 6, /^BLOCKER: closed-without-merge/],
    ["a draft", [], { view: { isDraft: true, mergeStateStatus: "DRAFT" } }, 6, /^BLOCKER: draft-pr/],
    ["a draft with --allow-draft", ["--allow-draft"], { view: { isDraft: true, mergeStateStatus: "DRAFT" } }, 0, /^READY: [^]*\nisDraft=true\nnote=draft allowed/],
    ["a missing approval", [], { view: { reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED" } }, 5, /^TIMEOUT: a reviewer's approval is still required\n/],
    ["mergeability never computed", [], { view: { mergeable: "UNKNOWN" } }, 5, /^TIMEOUT: GitHub never finished computing mergeability\n/],
  ];
  for (const [name, argv, answer, code, first] of cases)
    it(name, async () => {
      const result = await watch([...PRETTY, ...argv], () => answer);
      assert.match(result.last, first);
      assert.equal(result.code, code);
      // A stack of the one PR gives the same exit code.
      assert.equal((await watch([...PR, "--stack", ...argv], () => answer)).code, code);
    });

  it("a stack that lands, and one that does not within the time", async () => {
    const argv = ["--queued-stack", "--stack-prs", "1,2", "--pretty"];
    const landed = await watch(argv, (now, pr) => (now >= pr * 300 ? { view: { state: "MERGED", mergedAt: "now" } } : { landing: "queue" }));
    assert.equal(landed.code, 0);
    assert.ok(landed.out.includes("ADVANCE: merged #1; next=#2; remaining=1\n"));
    assert.equal(landed.last, "COMPLETE: queued stack merged (2 PRs)\n");
    const stuck = await watch(argv, () => ({ landing: "queue" }));
    assert.equal(stuck.code, 5);
    assert.equal(stuck.last, "TIMEOUT: queued stack still has 2 PRs unmerged; frontier=#1\n");
  });

  it("gives up after five failed reads in a row, and counts anew after a good one", async () => {
    const fails = "HTTP 502: Bad Gateway (https://api.github.com/graphql)";
    const down = await watch(PRETTY, () => ({ fails }));
    assert.equal(down.code, 7);
    assert.equal(down.out.filter((line) => line.startsWith("RETRY")).length, 4);
    assert.match(down.last, /^BLOCKER: status-query\nfailures=5\ndetail=HTTP 502/);
    // Four failed reads take 60 + 120 + 240 + 300 s, a good one follows, and four more fail.
    const flaky = await watch(PR, (now) => (now < 720 || (now >= 780 && now < 1500) ? { fails } : now < 780 ? { checks: [ghCheck("ci", "QUEUED")] } : {}));
    assert.equal(flaky.code, 0, flaky.last);
  });
});

describe("what a verdict names", () => {
  const cases: readonly [string, number, GhAnswer][] = [
    ["READY", 0, {}],
    ["review-required", 5, { view: { reviewDecision: "REVIEW_REQUIRED" } }],
    ["merge-conflicts", 2, { view: { mergeable: "CONFLICTING" } }],
    ["review-threads", 3, { threads: [ghThread(7)] }],
    ["failing-checks", 4, { checks: [ghCheck("ci", "FAILURE")] }],
    ["draft-pr", 6, { view: { isDraft: true } }],
  ];
  for (const [name, code, answer] of cases)
    it(`the commit it is about: ${name}`, async () => {
      const json = await watch(PR, () => answer);
      assert.equal(json.code, code, json.last);
      const verdict = JSON.parse(json.last);
      const about = verdict.blocker ?? verdict.scope?.pr ?? verdict;
      assert.equal(about.headRefOid, "head-1");
      const pretty = await watch(PRETTY, () => answer);
      assert.match(pretty.last, /\bhead=head-1\b/);
      if (code === 5) assert.match(pretty.out[0], /^WAITING: frontier=#1 head=head-1;/);
    });

  it("a review thread's comment id and link", async () => {
    // Past 2^31, where GraphQL's databaseId ends.
    const threads = [ghThread(3456789012), ghThread(8, { isResolved: true })];
    const { last } = await watch(PR, () => ({ threads }));
    const url = "https://github.com/o/r/pull/1#discussion_r3456789012";
    assertMatches(JSON.parse(last), { blocker: { threads: [{ id: "PRRT_3456789012", firstComment: { commentId: 3456789012, url } }] } });
    const pretty = await watch(PRETTY, () => ({ threads }));
    assert.match(pretty.last, /\nunresolved=1\nPRRT_3456789012 comment=3456789012 https:\S+#discussion_r3456789012 a\.ts 3 someone .* please fix\n$/);
  });

  it("whether GitHub would merge without the red check", async () => {
    const red = (mergeStateStatus: string) => () => ({
      view: { mergeStateStatus },
      checks: [ghCheck("test"), ghCheck("codecov/patch", "FAILURE")],
    });
    const optional = await watch(PRETTY, red("UNSTABLE"));
    assert.equal(optional.code, 4);
    assert.match(optional.last, /\nfailed=1\noptional=GitHub would merge without the failed checks .*\ncodecov\/patch FAILURE /);
    assertMatches(JSON.parse((await watch(PR, red("UNSTABLE"))).last), { blocker: { requiredForMerge: false } });
    assertMatches(JSON.parse((await watch(PR, red("BLOCKED"))).last), { blocker: { requiredForMerge: null } });
    assert.doesNotMatch((await watch(PRETTY, red("BLOCKED"))).last, /optional/);
  });

  it("nothing of a red optional check while a queue lands the PR anyway", async () => {
    const queued = (landing: "queue" | "none") =>
      watch(["--queued-stack", "--stack-prs", "1"], (now) =>
        now >= 600
          ? { view: { state: "MERGED", mergedAt: "now" } }
          : { view: { mergeStateStatus: "UNSTABLE" }, checks: [ghCheck("codecov/patch", "FAILURE")], landing }
      );
    assert.equal((await queued("queue")).code, 0);
    assert.equal((await queued("none")).code, 4);
  });
});

describe("checks read through GraphQL, for a gh without `pr checks --json`", () => {
  const run = (conclusion: string | null, startedAt: string | null, { name = "test", event = "pull_request", app = "github-actions" } = {}) => ({
    __typename: "CheckRun", name, conclusion, startedAt, detailsUrl: "https://ci.example/1",
    status: conclusion === null ? "QUEUED" : "COMPLETED",
    checkSuite: { app: { slug: app }, workflowRun: { event, workflow: { name: "CI" } } },
  });
  const read = (nodes: readonly object[]) => watch(PR, () => ({ checks: "unsupported", nodes }));
  const [early, late] = ["2026-07-26T00:00:00Z", "2026-07-26T01:00:00Z"];

  it("lets a re-run replace the run before it, in either order", async () => {
    for (const nodes of [
      [run("FAILURE", early), run("SUCCESS", late)],
      [run("SUCCESS", late), run("FAILURE", early)],
    ]) {
      const { code, last } = await read(nodes);
      assert.equal(code, 0, last);
      assert.equal(JSON.parse(last).scope.pr.proof.ci.all.length, 1);
      assert.doesNotMatch(last, /"run":/);
    }
    assert.equal((await read([run("SUCCESS", early), run("FAILURE", late)])).code, 4);
    // A re-run still in the queue has no start time.
    for (const nodes of [[run(null, null), run("FAILURE", early)], [run("FAILURE", early), run(null, null)]])
      assertMatches(JSON.parse((await read(nodes)).last), { kind: "TIMEOUT", reason: { kind: "pending-checks" } });
  });

  it("keeps the failure of another trigger, job or status", async () => {
    for (const other of [{ event: "push" }, { name: "lint" }, { app: "circleci" }])
      assert.equal((await read([run("FAILURE", early, other), run("SUCCESS", late)])).code, 4);
    const status = (context: string, state: string, createdAt: string) => ({ __typename: "StatusContext", context, state, createdAt, targetUrl: null });
    assert.equal((await read([status("test", "FAILURE", early), run("SUCCESS", late)])).code, 4);
    assert.equal((await read([status("test", "FAILURE", early), status("test", "SUCCESS", late)])).code, 0);
  });

  it("reads past the first 100 checks", async () => {
    const many = Array.from({ length: 100 }, (_, index) => run("SUCCESS", early, { name: `job-${index}` }));
    assert.equal((await read([...many, run("FAILURE", late)])).code, 4);
  });
});

describe("a PR that is not open", () => {
  it("is not called READY in the readable output once merged", async () => {
    const merged = { view: { state: "MERGED", mergedAt: "2026-07-26T00:00:00Z" } };
    const one = await watch(PRETTY, () => merged);
    assert.equal(one.code, 0);
    assert.match(one.last, /^MERGED: #1 already merged/);
    const open = [[1, "main"], [2, "feature-1"]] as const;
    const stack = await watch(["--pr", "1", "--stack", "--pretty"], (now, pr) => ({ open, ...(pr === 1 && now > 0 ? merged : {}) }));
    assert.match(stack.last, /^READY: [^]*\nhead #2=head-2\nalready merged=#1\n$/);
  });

  it("does not speak of a queue to someone who watches one PR", async () => {
    for (const [view, reason] of [
      [{ state: "CLOSED" }, "closed-without-merge"],
      [{ isDraft: true }, "draft-pr"],
      [{ reviewDecision: "CHANGES_REQUESTED" }, "changes-requested"],
    ] as const) {
      const { code, last } = await watch(PRETTY, () => ({ view }));
      assert.equal(code, 6);
      assert.match(last, new RegExp(`^BLOCKER: ${reason}\npr=1\n`));
      assert.doesNotMatch(last, /queue/);
    }
  });
});

describe("parseArgs", () => {
  it("uses the specified defaults", () => {
    assertMatches(parseArgs([], silentIo), {
      owner: null,
      repo: null,
      pr: null,
      mode: "single",
      stackPrs: [],
      statusOnly: false,
      pretty: false,
      polling: {
        interval: 60,
        sweepInterval: 300,
        timeout: 3600,
        maxQueryErrors: 5,
        allowDraft: false,
      },
    });
  });

  it("parses a frozen queued stack bottom-to-top", () => {
    const parsed = parseArgs(
      [
        "--queued-stack",
        "--stack-prs",
        "#10, 11,#12",
        "--interval",
        "2.5",
        "--sweep-interval",
        "30",
        "--timeout",
        "0",
        "--max-query-errors",
        "3",
        "--allow-draft",
        "--pretty",
      ],
      silentIo
    );
    assert.equal(parsed.mode, "queued-stack");
    assert.deepEqual(parsed.stackPrs.map(Number), [10, 11, 12]);
    assert.deepEqual(parsed.polling, {
      interval: 2.5,
      sweepInterval: 30,
      timeout: 0,
      maxQueryErrors: 3,
      allowDraft: true,
    });
    assert.equal(parsed.pretty, true);
  });

  it("takes --owner and --repo with --stack-prs in place of --pr", () => {
    const parsed = parseArgs(
      ["--owner", "o", "--repo", "r", "--queued-stack", "--stack-prs", "4,5"],
      silentIo
    );
    assert.deepEqual(parsed.stackPrs.map(Number), [4, 5]);
  });

  it("rejects every invalid mode and numeric shape as usage", async () => {
    const invalid = [
      ["--unknown"],
      ["--interval", "0"],
      ["--sweep-interval", "-1"],
      ["--timeout", "-1"],
      ["--interval", "3000000"],
      ["--sweep-interval", "3000000"],
      ["--timeout", "3000000"],
      ["--max-query-errors", "1.5"],
      ["--stack", "--queued-stack"],
      ["--stack-prs", "1,2"],
      ["--queued-stack", "--stack-prs", "1,1"],
      ["--owner", "owner", "--pr", "1"],
      ["--repo", "repo", "--pr", "1"],
      ["--owner", "owner", "--repo", "repo"],
      ["--owner", "owner", "--repo", "repo", "--stack"],
    ];
    for (const argv of invalid) {
      const harness = testRuntime(fakeReader());
      assert.equal(await main(argv, harness.runtime), 64);
      assert.deepEqual(harness.stdout, []);
      assert.match(harness.stderr.join(""), /error:/);
    }
  });
});

describe("rendering", () => {
  const context = {
    owner: "owner",
    repo: "repo",
    number: parsePrNumber(1),
  };
  const status = {
    schemaVersion: 1,
    sequence: 1,
    observedAt: "2026-07-26T00:00:00.000Z",
    mode: "single",
    kind: "STATUS",
    terminal: true,
    exitCode: 0,
    reason: "status-only",
    rows: [
      {
        kind: "merged",
        context,
        facts: {
          context,
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          reviewDecision: "APPROVED",
          headRefOid: "head",
          headRefName: "feature",
          baseRefName: "main",
          state: "MERGED",
          mergedAt: "now",
          isDraft: false,
        },
      },
    ],
  } satisfies WatcherVerdict;

  it("emits compact valid JSON by default", () => {
    const rendered = renderJson(status);
    assert.match(rendered, /\n$/);
    assert.deepEqual(JSON.parse(rendered), status);
  });

  it("renders the Markdown table from the same verdict only", () => {
    const rendered = renderPretty(status);
    assert.ok(rendered.includes("| PR | CI | Review | Merge |"), rendered);
    assert.ok(
      rendered.includes(
        "| [#1](https://github.com/owner/repo/pull/1) | \u2014 | \u2014 | ✅ merged |"
      ),
      rendered
    );
  });
});

describe("main", () => {
  it("returns EX_USAGE 64 and writes usage errors only to stderr", async () => {
    const harness = testRuntime(fakeReader());
    assert.equal(await main(["--interval", "0"], harness.runtime), 64);
    assert.deepEqual(harness.stdout, []);
    assert.match(
      harness.stderr.join(""),
      /option '--interval <seconds>' argument '0' is invalid/
    );
  });

  it("bypasses the queue machine for queued-stack status-only", async () => {
    const reader = fakeReader();
    const harness = testRuntime(reader);
    const code = await main(
      [
        "--owner",
        "owner",
        "--repo",
        "repo",
        "--queued-stack",
        "--stack-prs",
        "1",
        "--status-only",
      ],
      harness.runtime
    );
    assert.equal(code, 0);
    assert.equal(harness.stdout.length, 1);
    const verdict: unknown = JSON.parse(harness.stdout[0]);
    assertMatches(verdict, {
      kind: "STATUS",
      terminal: true,
      exitCode: 0,
      mode: "queued-stack",
    });
    assert.doesNotMatch(harness.stdout[0], /"kind":"QUEUE"/);
  });

  it("returns exit 4 for a hidden GitHub-side CI refusal", async () => {
    const reader = fakeReader({
      facts: { mergeStateStatus: "BLOCKED" },
      fastPath: { kind: "checks", checks: [passingCheck()] },
      commitRollups: [{ oid: "head", state: "FAILURE" }],
    });
    const harness = testRuntime(reader);
    const code = await main(
      ["--owner", "owner", "--repo", "repo", "--pr", "1"],
      harness.runtime
    );
    assert.equal(code, 4);
    assert.equal(harness.stdout.length, 1);
    assertMatches(JSON.parse(harness.stdout[0]), {
      kind: "BLOCKER",
      exitCode: 4,
      blocker: {
        kind: "failing-checks",
        ci: { kind: "ci-github-rejected" },
      },
    });
  });

  it("prints an exit-7 JSON verdict when gh or git is not installed", async () => {
    const missing = new GhGitHubReader((argv) =>
      spawnCommand([`watch-pr-test-missing-${argv[0]}`, ...argv.slice(1)])
    );
    for (const argv of [
      ["--owner", "owner", "--repo", "repo", "--pr", "1"],
      ["--pr", "1"],
    ]) {
      const harness = testRuntime(missing);
      assert.equal(await main(argv, harness.runtime), 7);
      assert.equal(harness.stdout.length, 1);
      assertMatches(JSON.parse(harness.stdout[0]), {
        kind: "BLOCKER",
        exitCode: 7,
        blocker: { kind: "status-query", failure: { retryable: false } },
      });
    }
  });

  it("leaves no hung gh running once --timeout ends the run", { timeout: 6000 }, async () => {
    let hung: Promise<unknown> = Promise.resolve();
    const reader = new GhGitHubReader((argv) => {
      // A child that would stay up for 8 s, standing in for a gh that never answers.
      hung = spawnCommand([process.execPath, "-e", "setTimeout(() => {}, 8000)", ...argv]);
      return hung as ReturnType<typeof spawnCommand>;
    });
    const harness = testRuntime(reader);
    const argv = ["--owner", "owner", "--repo", "repo", "--pr", "1", "--timeout", "0.3"];
    assert.equal(await main(argv, harness.runtime), 5);
    const settled = await Promise.race([
      hung.then(() => "ended", () => "ended"),
      new Promise((resolve) => setTimeout(resolve, 2000, "still running")),
    ]);
    assert.equal(settled, "ended");
  });

  it("leaves no hung gh running when --timeout ends the run while it finds the stack", { timeout: 6000 }, async () => {
    let hung: Promise<unknown> = Promise.resolve();
    const reader = new GhGitHubReader((argv) => {
      hung = spawnCommand([process.execPath, "-e", "setTimeout(() => {}, 8000)", ...argv]);
      return hung as ReturnType<typeof spawnCommand>;
    });
    const harness = testRuntime(reader);
    const argv = ["--owner", "owner", "--repo", "repo", "--pr", "1", "--stack", "--timeout", "0.3"];
    assert.equal(await main(argv, harness.runtime), 5);
    const settled = await Promise.race([
      hung.then(() => "ended", () => "ended"),
      new Promise((resolve) => setTimeout(resolve, 2000, "still running")),
    ]);
    assert.equal(settled, "ended");
  });

  it("waits out a rate limit while it finds the PR, then watches it", async () => {
    const reader = fakeReader();
    let limited = 1;
    const currentPr: GitHubReader["currentPr"] = async (pr) => {
      if (limited-- > 0)
        throw new WatcherQueryError({ kind: "rate-limited", retryable: true, detail: "API rate limit exceeded" });
      return reader.currentPr(pr);
    };
    const harness = testRuntime({ ...reader, currentPr });
    let now = 0;
    const runtime = { ...harness.runtime, clock: { ...harness.runtime.clock, now: () => now, sleep: async (seconds: number) => void (now += seconds) } };
    assert.equal(await main(["--pr", "1"], runtime), 0);
    assert.deepEqual(harness.stdout.map((line) => JSON.parse(line).kind), ["RETRY", "WAITING", "READY"]);
    assert.equal(now, 360);
  });

  it("ends at once with exit 7 when the folder has no remote or the branch no PR", async () => {
    for (const stderr of ['no pull requests found for branch "feature"', "no git remotes found"]) {
      // testRuntime's sleep throws, so a retry fails the test.
      const harness = testRuntime(new GhGitHubReader(async () => ({ code: 1, stdout: "", stderr })));
      assert.equal(await main([], harness.runtime), 7, stderr);
      assert.deepEqual(harness.stdout.map((line) => JSON.parse(line).kind), ["BLOCKER"], stderr);
    }
  });

  describe("--timeout covers finding the PR and watching it together", () => {
    const rateLimited = (times: number): GitHubReader["currentPr"] => async (pr) => {
      if (times-- > 0)
        throw new WatcherQueryError({ kind: "rate-limited", retryable: true, detail: "API rate limit exceeded" });
      return fakeReader().currentPr(pr);
    };
    const run = async (currentPr: GitHubReader["currentPr"]) => {
      const reader = fakeReader({ fastPath: { kind: "checks", checks: [pendingCheck()] } });
      const harness = testRuntime({ ...reader, currentPr });
      let now = 0;
      const clock = { ...harness.runtime.clock, now: () => now, sleep: async (seconds: number) => void (now += seconds) };
      const code = await main(["--timeout", "400"], { ...harness.runtime, clock });
      return { code, now, last: JSON.parse(harness.stdout.at(-1) ?? "") };
    };

    it("a rate limit while finding the PR uses up part of it", async () => {
      const { code, now, last } = await run(rateLimited(1));
      assert.equal(code, 5);
      assertMatches(last, { kind: "TIMEOUT", reason: { kind: "pending-checks" } });
      assert.equal(now, 400);
    });

    it("a rate limit that outlasts it ends the run with exit 5", async () => {
      const { code, now, last } = await run(rateLimited(Infinity));
      assert.equal(code, 5);
      assertMatches(last, { kind: "TIMEOUT", reason: { kind: "status-unavailable" } });
      assert.equal(now, 400);
    });
  });

  it("ends --status-only at once on a gh failure that retrying cannot fix", async () => {
    for (const [code, stderr] of [
      [4, "To get started with GitHub CLI, please run:  gh auth login"],
      [1, "GraphQL: Could not resolve to a PullRequest with the number of 1. (repository.pullRequest)"],
    ] as const) {
      const harness = testRuntime(
        new GhGitHubReader(async () => ({ code, stdout: "", stderr }))
      );
      const argv = ["--owner", "owner", "--repo", "repo", "--pr", "1", "--status-only"];
      assert.equal(await main(argv, harness.runtime), 7);
      assertMatches(JSON.parse(harness.stdout.at(-1) ?? ""), {
        kind: "BLOCKER",
        exitCode: 7,
        blocker: { kind: "status-query", failures: 1 },
      });
    }
  });

  it("answers --status-only at once when GitHub's rate limit is hit or a read fails", async () => {
    for (const [fails, action] of [
      ["GraphQL: API rate limit exceeded for user ID 1.", /^action=GitHub's API limit is used up/m],
      ["HTTP 502: Bad Gateway (https://api.github.com/graphql)", /^action=verify current PR context/m],
    ] as const) {
      // --stack lists the open PRs first, and that read must not wait either.
      for (const argv of [PRETTY, [...PRETTY, "--stack"]]) {
        const { code, now, out } = await watch([...argv, "--status-only"], () => ({ fails }));
        assert.equal(now, 0, `answered after ${now} s`);
        assert.equal(code, 7);
        assert.equal(out.length, 1);
        assert.match(out[0], /^BLOCKER: status-query\nfailures=1\n/);
        assert.match(out[0], action);
      }
    }
  });

  it("shows help without touching the reader", async () => {
    const reader = fakeReader();
    const harness = testRuntime(reader);
    assert.equal(await main(["--help"], harness.runtime), 0);
    assert.match(harness.stdout.join(""), /JSON \(NDJSON while polling\)/);
    assert.deepEqual(reader.calls, []);
  });

  it("watches a PR on a GitHub Enterprise host", async () => {
    // A fake gh that answers only for the host the PR lives on.
    const host = "ghe.example.com";
    const reader = new GhGitHubReader(async (argv) => {
      const line = argv.join(" ");
      const ok = (value: unknown) => ({ code: 0, stdout: `${JSON.stringify(value)}\n`, stderr: "" });
      if (line === "gh pr view --json number,url")
        return ok({ number: 7, url: `https://${host}/team/app/pull/7` });
      if (line.startsWith(`gh pr view 7 --repo ${host}/team/app `))
        return ok({
          mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED", headRefOid: "head",
          headRefName: "feature", baseRefName: "main", state: "OPEN", mergedAt: null, isDraft: false,
        });
      if (line.startsWith(`gh pr checks 7 --repo ${host}/team/app `))
        return ok([{ name: "ci", state: "SUCCESS", bucket: "pass", description: "", link: "", workflow: "" }]);
      if (line.startsWith(`gh api graphql --hostname ${host} `)) {
        const pullRequest = line.includes("ReviewThreads")
          ? { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } }
          : { commits: { nodes: [{ commit: { oid: "head", statusCheckRollup: { state: "SUCCESS" } } }] } };
        return ok({ data: { repository: { pullRequest } } });
      }
      return { code: 1, stdout: "", stderr: "GraphQL: Could not resolve to a Repository with the name 'team/app'.\n" };
    });
    const harness = testRuntime(reader);
    assert.equal(await main(["--status-only", "--pretty"], harness.runtime), 0, harness.stdout.join(""));
    assert.match(harness.stdout.join(""), /\[#7\]\(https:\/\/ghe\.example\.com\/team\/app\/pull\/7\) \| ✅ \|/);
  });

  // PowerShell and cmd.exe cannot run the extensionless launcher. Given its
  // path without an extension, both pick watch-pr.cmd beside it.
  it("runs from cmd.exe through watch-pr.cmd", { skip: process.platform !== "win32" }, () => {
    const child = spawnSync("cmd.exe", ["/d", "/c", ".\\watch-pr.cmd", "--help"], {
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(child.status, 0, child.stderr);
    assert.match(child.stdout, /^Usage: watch-pr/);
  });
});
