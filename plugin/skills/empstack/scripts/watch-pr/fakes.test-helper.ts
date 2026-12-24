import assert from "node:assert/strict";
import type {
  Check,
  ChecksFastPath,
  CommitRollup,
  GitHubReader,
  OpenPullRequest,
  PrContext,
  PullRequestFacts,
  RawReviewThread,
  ReviewThread,
  ReviewThreadPage,
  RollupPage,
  RollupState,
} from "./types.ts";
import { parsePrNumber } from "./types.ts";

// Jest's toMatchObject: every property of expected is in actual, and arrays match in full.
export function assertMatches(actual: unknown, expected: unknown): void {
  assert.deepEqual(project(actual, expected), expected);
}

function project(actual: unknown, expected: unknown): unknown {
  if (Array.isArray(expected) && Array.isArray(actual) && actual.length === expected.length)
    return actual.map((item, index) => project(item, expected[index]));
  if (isRecord(expected) && isRecord(actual))
    return Object.fromEntries(Object.keys(expected).map((key) => [key, project(actual[key], expected[key])]));
  return actual;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface FakeReaderOptions {
  readonly facts?: Partial<Omit<PullRequestFacts, "context">>;
  readonly fastPath?: ChecksFastPath;
  readonly rollupPages?: readonly RollupPage[];
  readonly threads?: readonly ReviewThread[];
  readonly threadPages?: readonly ReviewThreadPage[];
  readonly commitRollups?: readonly CommitRollup[];
  readonly openPullRequests?: readonly OpenPullRequest[];
  readonly current?: PrContext;
}

function toRawThread(thread: ReviewThread): RawReviewThread {
  return { id: thread.id, firstComment: thread.firstComment, resolved: false };
}

export function passingCheck(name = "ci"): Check {
  return {
    kind: "passed",
    name,
    reportedState: "SUCCESS",
    description: "",
    link: "",
    workflow: "",
  };
}

export function pendingCheck(name = "ci"): Check {
  return {
    kind: "pending",
    name,
    reportedState: "PENDING",
    description: "",
    link: "",
    workflow: "",
  };
}

export function failedCheck(name = "ci"): Check {
  return {
    kind: "failed",
    name,
    reportedState: "FAILURE",
    description: "",
    link: "",
    workflow: "",
  };
}

export function fakeReader(
  options: FakeReaderOptions = {}
): GitHubReader & { readonly calls: readonly string[] } {
  const calls: string[] = [];
  const context = options.current ?? {
    owner: "owner",
    repo: "repo",
    number: parsePrNumber(1),
  };
  const defaults: PullRequestFacts = {
    context,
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
  let page = 0;
  let threadPage = 0;
  return {
    calls,
    async currentPr(pr) {
      calls.push("currentPr");
      return { ...context, number: pr ?? context.number };
    },
    async pullRequest(requested) {
      calls.push("pullRequest");
      return { ...defaults, ...options.facts, context: requested };
    },
    async openPullRequests() {
      calls.push("openPullRequests");
      return options.openPullRequests ?? [];
    },
    async checksFastPath() {
      calls.push("checksFastPath");
      return options.fastPath ?? { kind: "checks", checks: [passingCheck()] };
    },
    async checkRollupPage(_requested, after) {
      calls.push(`checkRollupPage:${after ?? "null"}`);
      return options.rollupPages?.[page++] ?? { checks: [], endCursor: null };
    },
    async reviewThreadPage(_requested, after) {
      calls.push(`reviewThreadPage:${after ?? "null"}`);
      return options.threadPages?.[threadPage++] ?? {
        threads: (options.threads ?? []).map(toRawThread),
        endCursor: null,
      };
    },
    async commitRollups() {
      calls.push("commitRollups");
      return options.commitRollups ?? [{ oid: "head", state: "SUCCESS" }];
    },
    async landing() {
      calls.push("landing");
      return "auto-merge";
    },
  };
}

/** What GitHub holds of one PR; what is left out is a green, approved, mergeable one. */
export interface GhAnswer {
  /** gh exits 1 with this on stderr. */
  readonly fails?: string;
  readonly view?: Readonly<Record<string, unknown>>;
  /** Empty as `gh pr checks` reports it: exit 1. "unsupported" is a gh too old for --json. */
  readonly checks?: readonly object[] | "unsupported";
  readonly rollup?: RollupState;
  readonly previousRollup?: RollupState;
  /** What `gh pr checks` cannot say: the nodes of the GraphQL rollup, 100 a page. */
  readonly nodes?: readonly object[];
  /** "old" is a GitHub Enterprise whose schema has no merge queue. */
  readonly threads?: readonly object[];
  readonly landing?: "queue" | "auto" | "none" | "old";
  /** Open PRs as [number, base]; each head is `feature-<number>`. */
  readonly open?: readonly (readonly [number, string])[];
}

export const ghThread = (comment: number, { isResolved = false, body = "please fix\nmore" } = {}) => ({
  id: `PRRT_${comment}`,
  isResolved,
  comments: {
    nodes: [{
      url: `https://github.com/o/r/pull/1#discussion_r${comment}`,
      body, createdAt: "now", path: "a.ts", line: 3, author: { login: "someone" },
    }],
  },
});

export const ghCheck = (name: string, state = "SUCCESS") => ({
  name,
  state,
  bucket: { SUCCESS: "pass", FAILURE: "fail", CANCELLED: "cancel", SKIPPED: "skipping" }[state] ?? "pending",
  description: "",
  link: `https://ci.example/${name}`,
  workflow: "",
});

/** A gh program: it answers the calls watch-pr makes from what `answer` says of the PR. */
export function fakeGh(answer: (pr: number) => GhAnswer, calls: string[]) {
  return async (argv: readonly string[]) => {
    const line = argv.join(" ");
    const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
    const pr = Number(/ pr=(\d+)/.exec(line)?.[1] ?? argv[3]) || 1;
    const { fails, view, checks = [ghCheck("ci")], rollup = "SUCCESS", previousRollup = null, open = [], nodes, threads = [], landing = "none" } = answer(pr);
    const head = view?.headRefOid ?? `head-${pr}`;
    const pullRequest = (value: object) => ok({ data: { repository: { pullRequest: value } } });
    const from = Number(/ after=(\d+)/.exec(line)?.[1] ?? 0);
    const page = (all: readonly object[]) => ({
      pageInfo: { hasNextPage: from + 100 < all.length, endCursor: String(from + 100) },
      nodes: all.slice(from, from + 100),
    });
    const called = argv[1] === "api" ? (/query (\w+)/.exec(line)?.[1] ?? line) : argv.slice(1, 3).join(" ");
    calls.push(called);
    if (fails !== undefined) return { code: 1, stdout: "", stderr: `${fails}\n` };
    switch (called) {
      case "pr view":
        return ok({
          mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED", headRefOid: head,
          headRefName: `feature-${pr}`, baseRefName: "main", state: "OPEN", mergedAt: null, isDraft: false, ...view,
        });
      case "pr list":
        return ok(open.map(([number, baseRefName]) => ({ number, headRefName: `feature-${number}`, baseRefName, isCrossRepository: false })));
      case "pr checks":
        if (checks === "unsupported") return { code: 1, stdout: "", stderr: "unknown flag: --json\n" };
        return checks.length === 0 ? { code: 1, stdout: "", stderr: "no checks reported on the 'feature' branch\n" } : ok(checks);
      case "ReviewThreads":
        return pullRequest({ reviewThreads: page(threads) });
      case "PrCommitStatuses":
        return pullRequest({
          commits: {
            nodes: [["older", previousRollup], [head, rollup]].map(([oid, state]) => ({
              commit: { oid, statusCheckRollup: state === null ? null : { state } },
            })),
          },
        });
      case "PrCheckRollup": {
        const statusCheckRollup = nodes ? { contexts: page(nodes) } : null;
        return pullRequest({ commits: { nodes: [{ commit: { statusCheckRollup } }] } });
      }
      case "PrLanding":
        if (landing === "old")
          return { code: 1, stdout: "", stderr: "gh: Field 'isInMergeQueue' doesn't exist on type 'PullRequest'\n" };
        return pullRequest({ isInMergeQueue: landing === "queue", autoMergeRequest: landing === "auto" ? { enabledAt: "now" } : null });
    }
    return { code: 1, stdout: "", stderr: `the fake gh does not know: ${line}` };
  };
}
