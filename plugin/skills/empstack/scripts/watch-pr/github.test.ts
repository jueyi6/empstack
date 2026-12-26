import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import {
  GhGitHubReader,
  WatcherQueryError,
  buildReviewThreads,
  discoverStack,
  mapRollupNode,
  orderStack,
  parseFastCheck,
  parsePullRequest,
  parseReviewThreadPage,
  resolveChecks,
  resolveContext,
  resolveReviewThreads,
  spawnCommand,
} from "./github.ts";
import {
  assertMatches,
  fakeReader,
  failedCheck,
  passingCheck,
  pendingCheck,
} from "./fakes.test-helper.ts";
import { parsePrNumber } from "./types.ts";

const context = {
  owner: "owner",
  repo: "repo",
  number: parsePrNumber(42),
};

describe("checks fallback chain", () => {
  it("uses a non-empty fast-path result without a rollup query", async () => {
    const reader = fakeReader({
      fastPath: { kind: "checks", checks: [passingCheck("fast")] },
    });
    const read = await resolveChecks(reader, context);
    assert.equal(read.source, "gh-pr-checks");
    assert.deepEqual(read.checks.map((check) => check.name), ["fast"]);
    assert.deepEqual(reader.calls, ["checksFastPath"]);
  });

  it("paginates GraphQL when the fast path is unusable", async () => {
    const reader = fakeReader({
      fastPath: { kind: "unusable", exitCode: 8, stderr: "" },
      rollupPages: [
        { checks: [passingCheck("first")], endCursor: "next" },
        { checks: [failedCheck("second")], endCursor: null },
      ],
    });
    const read = await resolveChecks(reader, context);
    assert.equal(read.source, "graphql-rollup");
    assert.deepEqual(read.checks.map((check) => check.name), ["first", "second"]);
    assert.deepEqual(reader.calls, [
      "checksFastPath",
      "checkRollupPage:null",
      "checkRollupPage:next",
    ]);
  });

  it("falls back when valid fast-path JSON represented an empty list", async () => {
    const reader = fakeReader({
      fastPath: { kind: "checks", checks: [] },
      rollupPages: [{ checks: [pendingCheck("fallback")], endCursor: null }],
    });
    assert.equal(
      (await resolveChecks(reader, context)).checks[0].name,
      "fallback"
    );
    assert.deepEqual(reader.calls, ["checksFastPath", "checkRollupPage:null"]);
  });

  it("returns no checks when the GraphQL rollup has none either", async () => {
    const reader = fakeReader({
      fastPath: {
        kind: "unusable",
        exitCode: 1,
        stderr: "no checks reported on the 'feature' branch",
      },
    });
    assert.deepEqual(await resolveChecks(reader, context), {
      source: "graphql-rollup",
      checks: [],
    });
    assert.deepEqual(reader.calls, ["checksFastPath", "checkRollupPage:null"]);
  });
});

describe("rollup node mapping", () => {
  it("maps terminal and non-terminal CheckRun states fail closed", () => {
    const cases = [
      ["IN_PROGRESS", null, "pending", "PENDING"],
      ["COMPLETED", "SUCCESS", "passed", "SUCCESS"],
      ["COMPLETED", "NEUTRAL", "skipped", "NEUTRAL"],
      ["COMPLETED", "SKIPPED", "skipped", "SKIPPED"],
      ["COMPLETED", "ACTION_REQUIRED", "failed", "ACTION_REQUIRED"],
      ["COMPLETED", "TIMED_OUT", "failed", "TIMED_OUT"],
      ["COMPLETED", "CANCELLED", "failed", "CANCELLED"],
      ["COMPLETED", "FUTURE_VALUE", "failed", "FUTURE_VALUE"],
      ["COMPLETED", null, "failed", "FAILURE"],
    ] as const;
    for (const [status, conclusion, kind, reportedState] of cases) {
      assertMatches(
        mapRollupNode({
          __typename: "CheckRun",
          name: "ci",
          status,
          conclusion,
        }),
        { kind, reportedState }
      );
    }
  });

  it("classifies an in-progress Code Review Gate from the rollup as the gate", () => {
    assertMatches(
      mapRollupNode({
        __typename: "CheckRun",
        name: "Code Review Gate",
        status: "IN_PROGRESS",
        conclusion: null,
      }),
      { kind: "code-review-gate" }
    );
    assertMatches(
      mapRollupNode({
        __typename: "StatusContext",
        context: "Code Review Gate",
        state: "PENDING",
      }),
      { kind: "code-review-gate" }
    );
  });

  it("classifies a Code Review Gate waiting on an owner approval as the gate", () => {
    assertMatches(
      mapRollupNode({
        __typename: "CheckRun",
        name: "Code Review Gate",
        status: "COMPLETED",
        conclusion: "ACTION_REQUIRED",
        description: "1 of 2 policies",
      }),
      {
        kind: "code-review-gate",
        reportedState: "ACTION_REQUIRED",
      }
    );
  });

  it("classifies a fast-path Code Review Gate waiting on an owner approval as the gate", () => {
    assertMatches(
      parseFastCheck({
        name: "Code Review Gate",
        state: "ACTION_REQUIRED",
        bucket: "fail",
      }),
      {
        kind: "code-review-gate",
        reportedState: "ACTION_REQUIRED",
      }
    );
    assertMatches(
      parseFastCheck({ name: "ci", state: "ACTION_REQUIRED", bucket: "fail" }),
      { kind: "failed", reportedState: "ACTION_REQUIRED" }
    );
  });

  it("reads a finished check gh files under pending as failed, as the rollup path does", () => {
    for (const state of ["STARTUP_FAILURE", "STALE", "SOMETHING_NEW"])
      assertMatches(
        parseFastCheck({ name: "ci", state, bucket: "pending" }),
        { kind: "failed", reportedState: state }
      );
    for (const state of ["QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED", "EXPECTED"])
      assertMatches(
        parseFastCheck({ name: "ci", state, bucket: "pending" }),
        { kind: "pending", reportedState: state }
      );
  });

  it("maps StatusContext states and drops unknown typenames", () => {
    assertMatches(
      mapRollupNode({
        __typename: "StatusContext",
        context: "ci",
        state: "EXPECTED",
      }),
      { kind: "pending", reportedState: "PENDING" }
    );
    assertMatches(
      mapRollupNode({
        __typename: "StatusContext",
        context: "ci",
        state: "FUTURE_VALUE",
      }),
      { kind: "failed", reportedState: "FUTURE_VALUE" }
    );
    assert.equal(mapRollupNode({ __typename: "FutureNode" }), null);
  });
});

describe("closed enum parsing", () => {
  const rawPullRequest = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    headRefOid: "head",
    headRefName: "feature",
    baseRefName: "main",
    state: "OPEN",
    mergedAt: null,
    isDraft: false,
  };

  it("accepts mergeStateStatus CONFLICTING", () => {
    assert.equal(
      parsePullRequest(
        { ...rawPullRequest, mergeStateStatus: "CONFLICTING" },
        context
      ).mergeStateStatus,
      "CONFLICTING"
    );
  });

  it("reads gh's empty reviewDecision as no decision rather than a parse failure", () => {
    assert.equal(
      parsePullRequest({ ...rawPullRequest, reviewDecision: "" }, context)
        .reviewDecision,
      null
    );
  });

  it("still rejects an unknown reviewDecision", () => {
    assert.throws(() =>
      parsePullRequest({ ...rawPullRequest, reviewDecision: "MAYBE" }, context),
      WatcherQueryError
    );
  });

  it("rejects unknown enum values as retryable errors carrying the raw value", () => {
    assert.throws(
      () =>
        parsePullRequest(
          { ...rawPullRequest, mergeStateStatus: "FUTURE_STATE" },
          context
        ),
      (error) => {
        assert.ok(error instanceof WatcherQueryError);
        assertMatches(error.failure, {
          kind: "missing-key",
          retryable: true,
          rawValue: '"FUTURE_STATE"',
        });
        return true;
      }
    );
  });
});

it("annotates Bugbot threads with distinct review-pass counts", () => {
  const response = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: "one",
                isResolved: false,
                comments: {
                  nodes: [
                    {
                      url: "https://github.com/o/r/pull/1#discussion_r1",
                      body: "RUN_ID: run-1",
                      createdAt: "now",
                      path: "a.ts",
                      line: 1,
                      author: { login: "bugbot" },
                    },
                  ],
                },
              },
              {
                id: "two",
                isResolved: false,
                comments: {
                  nodes: [
                    {
                      url: "https://github.com/o/r/pull/1#discussion_r1",
                      body: "CURSOR_AUTOMATION_ID: run-2 severity high",
                      createdAt: "now",
                      path: null,
                      line: null,
                      author: { login: "cursor" },
                    },
                  ],
                },
              },
              {
                id: "resolved",
                isResolved: true,
                comments: {
                  nodes: [
                    {
                      url: "https://github.com/o/r/pull/1#discussion_r1",
                      body: "RUN_ID: run-3",
                      createdAt: "now",
                      path: null,
                      line: null,
                      author: { login: "bugbot" },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const threads = buildReviewThreads(parseReviewThreadPage(response).threads);
  assert.equal(threads.length, 2);
  assert.deepEqual(threads.map((thread) => thread.isBugbot), [true, true]);
  assert.deepEqual(threads.map((thread) => thread.bugbotReviewPasses), [3, 3]);
});

describe("review thread pagination", () => {
  const thread = (id: string, resolved = false) => ({
    id,
    firstComment: {
      commentId: 1,
      url: "",
      authorLogin: "someone",
      body: "please fix",
      path: "a.ts",
      line: 1,
      createdAt: "now",
    },
    resolved,
  });

  it("keeps walking pages until the cursor is exhausted", async () => {
    const reader = fakeReader({
      threadPages: [
        { threads: [thread("one")], endCursor: "next" },
        { threads: [thread("two")], endCursor: "last" },
        { threads: [thread("three")], endCursor: null },
      ],
    });
    const threads = await resolveReviewThreads(reader, context);
    assert.deepEqual(threads.map((item) => item.id), ["one", "two", "three"]);
    assert.deepEqual(reader.calls, [
      "reviewThreadPage:null",
      "reviewThreadPage:next",
      "reviewThreadPage:last",
    ]);
  });

  it("sees an unresolved thread that sits past the first page", async () => {
    const reader = fakeReader({
      threadPages: [
        { threads: [thread("early", true)], endCursor: "next" },
        { threads: [thread("late")], endCursor: null },
      ],
    });
    const threads = await resolveReviewThreads(reader, context);
    assert.deepEqual(threads.map((item) => item.id), ["late"]);
  });

  it("stops after a single page when the cursor is exhausted", async () => {
    const reader = fakeReader({
      threadPages: [{ threads: [thread("only")], endCursor: null }],
    });
    assert.equal((await resolveReviewThreads(reader, context)).length, 1);
    assert.deepEqual(reader.calls, ["reviewThreadPage:null"]);
  });

  it("counts Bugbot review passes across every page", async () => {
    const bugbot = (id: string, runId: string) => ({
      id,
      firstComment: {
        commentId: 1,
        url: "",
        authorLogin: "bugbot",
        body: `RUN_ID: ${runId}`,
        path: "a.ts",
        line: 1,
        createdAt: "now",
      },
      resolved: false,
    });
    const reader = fakeReader({
      threadPages: [
        { threads: [bugbot("one", "run-1")], endCursor: "next" },
        { threads: [bugbot("two", "run-2")], endCursor: null },
      ],
    });
    const threads = await resolveReviewThreads(reader, context);
    assert.deepEqual(threads.map((item) => item.bugbotReviewPasses), [2, 2]);
  });

  it("drops resolved threads from later pages too", async () => {
    const reader = fakeReader({
      threadPages: [
        { threads: [thread("one")], endCursor: "next" },
        { threads: [thread("two", true)], endCursor: null },
      ],
    });
    assert.deepEqual(
      (await resolveReviewThreads(reader, context)).map((item) => item.id),
      ["one"]
    );
  });

  it("rejects a page that omits pageInfo instead of assuming one page", async () => {
    const response = {
      data: {
        repository: {
          pullRequest: { reviewThreads: { nodes: [] } },
        },
      },
    };
    assert.throws(() => parseReviewThreadPage(response), WatcherQueryError);
  });
});

describe("context and stack discovery", () => {
  it("returns a fully explicit context without any reader call", async () => {
    const reader = fakeReader();
    assert.deepEqual(
      await resolveContext({
        reader,
        owner: "explicit",
        repo: "repo",
        pr: context.number,
      }),
      { owner: "explicit", repo: "repo", number: context.number }
    );
    assert.deepEqual(reader.calls, []);
  });

  it("asks gh for an explicit number's repository, not origin, in a fork clone", async () => {
    // gh picks the upstream remote, or `gh repo set-default`, over a fork's origin.
    const reader = new GhGitHubReader(async (argv) =>
      argv[0] === "git"
        ? { code: 0, stdout: "https://github.com/contributor/repo.git\n", stderr: "" }
        : argv.join(" ") === "gh pr view 42 --json number,url"
          ? { code: 0, stdout: '{"number":42,"url":"https://github.com/upstream/repo/pull/42"}\n', stderr: "" }
          : { code: 2, stdout: "", stderr: `unexpected: ${argv.join(" ")}` }
    );
    assert.deepEqual(
      await resolveContext({ reader, owner: null, repo: null, pr: context.number }),
      { owner: "upstream", repo: "repo", number: context.number }
    );
  });

  it("orders the connected stack bottom-to-top", () => {
    const ordered = orderStack(context, [
      {
        number: parsePrNumber(41),
        headRefName: "base-feature",
        isCrossRepository: false,
        baseRefName: "main",
      },
      {
        number: context.number,
        headRefName: "feature",
        isCrossRepository: false,
        baseRefName: "base-feature",
      },
      {
        number: parsePrNumber(43),
        headRefName: "upstack",
        isCrossRepository: false,
        baseRefName: "feature",
      },
    ]);
    assert.deepEqual(ordered.map((item) => Number(item.number)), [41, 42, 43]);
  });
  it("does not use a fork's same-named head as a stack parent", () => {
    const ordered = orderStack(context, [
      { number: parsePrNumber(41), headRefName: "base-feature", baseRefName: "main", isCrossRepository: true },
      { number: context.number, headRefName: "feature", baseRefName: "base-feature", isCrossRepository: false },
    ]);
    assert.deepEqual(ordered.map((item) => Number(item.number)), [42]);
  });

  it("does not attach upstream branch children to a fork head", () => {
    const ordered = orderStack(context, [
      { number: context.number, headRefName: "feature", baseRefName: "main", isCrossRepository: true },
      { number: parsePrNumber(43), headRefName: "upstack", baseRefName: "feature", isCrossRepository: false },
    ]);
    assert.deepEqual(ordered.map((item) => Number(item.number)), [42]);
  });

  it("terminates when an unrelated fork opens main against main", () => {
    // Bound the subprocess so this regression reports a failure instead of hanging the suite.
    const program = `import { orderStack } from ${JSON.stringify(new URL("./github.ts", import.meta.url).href)};
      console.log(JSON.stringify(orderStack(${JSON.stringify(context)}, [
        { number: 41, headRefName: "main", baseRefName: "main", isCrossRepository: true },
        { number: 42, headRefName: "feature", baseRefName: "main", isCrossRepository: false }
      ])));`;
    const child = spawnSync(process.execPath, ["-e", program], { encoding: "utf8", timeout: 2000 });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0);
    assert.deepEqual(JSON.parse(child.stdout).map((item: { number: number }) => item.number), [42]);
  });

  it("terminates when two PRs name each other as base", () => {
    const program = `import { orderStack } from ${JSON.stringify(new URL("./github.ts", import.meta.url).href)};
      console.log(JSON.stringify(orderStack(${JSON.stringify(context)}, [
        { number: 41, headRefName: "b", baseRefName: "a", isCrossRepository: false },
        { number: 42, headRefName: "a", baseRefName: "b", isCrossRepository: false }
      ])));`;
    const child = spawnSync(process.execPath, ["-e", program], { encoding: "utf8", timeout: 2000 });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0);
    assert.deepEqual(JSON.parse(child.stdout).map((item: { number: number }) => item.number), [41, 42]);
  });

  it("kills a command that does not answer within its time limit", { timeout: 5000 }, async () => {
    await assert.rejects(
      spawnCommand([process.execPath, "-e", "setTimeout(() => {}, 8000)"], 0.3),
      (error) => {
        assert.ok(error instanceof WatcherQueryError);
        assertMatches(error.failure, { kind: "command-timeout", retryable: true });
        return true;
      }
    );
  });

  it("reports a missing gh or git as a query failure that retrying cannot fix", async () => {
    await assert.rejects(spawnCommand(["watch-pr-test-no-such-command"]), (error) => {
      assert.ok(error instanceof WatcherQueryError);
      assertMatches(error.failure, { kind: "command-unavailable", retryable: false });
      return true;
    });
  });

  it("marks gh failures that retrying cannot fix as permanent, and others as retryable", async () => {
    const cases = [
      [4, "To get started with GitHub CLI, please run:  gh auth login", false],
      [1, "GraphQL: Could not resolve to a PullRequest with the number of 999. (repository.pullRequest)", false],
      [1, "GraphQL: Could not resolve to a Repository with the name 'owner/nope'. (repository)", false],
      [1, "HTTP 403: GitHub GraphQL is not available from Claude Code sessions (https://api.github.com/graphql)", false],
      [1, "HTTP 401: Bad credentials (https://api.github.com/graphql)", false],
      [1, "HTTP 502: Bad Gateway (https://api.github.com/graphql)", true],
    ] as const;
    for (const [code, stderr, retryable] of cases) {
      const reader = new GhGitHubReader(async () => ({ code, stdout: "", stderr: `${stderr}\n` }));
      await assert.rejects(reader.pullRequest(context), (error) => {
        assert.ok(error instanceof WatcherQueryError);
        assertMatches(error.failure, { kind: "command-exit", retryable, code });
        return true;
      });
    }
  });

  it("finds a stack in a repository with more than 300 open PRs", async () => {
    // gh pr list returns the newest PRs first and stops at --limit.
    const open = Array.from({ length: 301 }, (_, index) => {
      const number = 301 - index;
      return number <= 2
        ? { number, headRefName: `s${number}`, baseRefName: number === 1 ? "main" : "s1", isCrossRepository: false }
        : { number, headRefName: `x${number}`, baseRefName: "main", isCrossRepository: false };
    });
    const reader = new GhGitHubReader(async (argv) => {
      const limit = Number(argv[argv.indexOf("--limit") + 1]);
      return { code: 0, stdout: JSON.stringify(open.slice(0, limit)), stderr: "" };
    });
    const stack = await discoverStack(reader, { ...context, number: parsePrNumber(2) });
    assert.deepEqual(stack.map((item) => Number(item.number)), [1, 2]);
  });

  it("requests and parses fork identity from gh before stack discovery", async () => {
    const reader = new GhGitHubReader(async (argv) =>
      argv[0] === "gh" && argv.includes("number,headRefName,baseRefName,isCrossRepository")
        ? { code: 0, stdout: '[{"number":42,"headRefName":"feature","baseRefName":"main","isCrossRepository":true}]\n', stderr: "" }
        : { code: 2, stdout: "", stderr: `unexpected: ${argv.join(" ")}` }
    );
    assert.deepEqual(await reader.openPullRequests({ owner: "owner", repo: "repo" }), [
      { number: 42, headRefName: "feature", baseRefName: "main", isCrossRepository: true },
    ]);
  });

});
