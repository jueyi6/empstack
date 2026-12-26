declare const prNumberBrand: unique symbol;
export type PrNumber = number & { readonly [prNumberBrand]: "PrNumber" };
export type NonEmpty<T> = readonly [T, ...T[]];
export function nonEmpty<T>(items: readonly T[]): NonEmpty<T> | null {
  return items.length === 0 ? null : [items[0], ...items.slice(1)];
}
export function parsePrNumber(value: unknown, label = "PR number"): PrNumber {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0)
    throw new Error(`${label} must be a positive integer`);
  return value as PrNumber;
}
export interface Repository {
  /** A GitHub Enterprise host such as `ghe.example.com`; absent for github.com. */
  readonly host?: string;
  readonly owner: string;
  readonly repo: string;
}
export interface PrContext extends Repository {
  readonly number: PrNumber;
}
export type MergeStateStatus =
  | "BEHIND"
  | "BLOCKED"
  | "CLEAN"
  | "CONFLICTING"
  | "DIRTY"
  | "DRAFT"
  | "HAS_HOOKS"
  | "UNKNOWN"
  | "UNSTABLE";
export type RollupState =
  | "ERROR"
  | "EXPECTED"
  | "FAILURE"
  | "PENDING"
  | "SUCCESS"
  | null;
export type ReviewDecision =
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "REVIEW_REQUIRED"
  | null;
export interface PullRequestFacts {
  readonly context: PrContext;
  readonly mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  readonly mergeStateStatus: MergeStateStatus;
  readonly reviewDecision: ReviewDecision;
  readonly headRefOid: string | null;
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
  readonly mergedAt: string | null;
  readonly isDraft: boolean;
}
/**
 * The one conflict rule, shared by the verdict and the status table. GitHub
 * answers `mergeable: UNKNOWN` for a few seconds after the base moves, while it
 * recomputes; that is not yet known, so it is neither a conflict nor clear.
 */
export function mergeability(
  facts: Pick<PullRequestFacts, "mergeable" | "mergeStateStatus">
): "conflicting" | "behind" | "unknown" | "blocked" | "clear" {
  if (
    facts.mergeable === "CONFLICTING" ||
    facts.mergeStateStatus === "DIRTY" ||
    facts.mergeStateStatus === "CONFLICTING"
  )
    return "conflicting";
  // GitHub reports BEHIND only where the base requires an up-to-date branch,
  // and it holds the merge until someone updates it.
  if (facts.mergeStateStatus === "BEHIND") return "behind";
  if (facts.mergeable === "UNKNOWN" || facts.mergeStateStatus === "UNKNOWN") return "unknown";
  return facts.mergeStateStatus === "BLOCKED" ? "blocked" : "clear";
}
export interface OpenPullRequest {
  readonly number: PrNumber;
  readonly isCrossRepository: boolean;
  readonly headRefName: string;
  readonly baseRefName: string;
}
export interface ReviewComment {
  /** The id REST takes, as in `pulls/<pr>/comments/<id>/replies`; the thread's own id is GraphQL's. */
  readonly commentId: number | null;
  readonly url: string;
  readonly authorLogin: string | null;
  readonly body: string;
  readonly path: string | null;
  readonly line: number | null;
  readonly createdAt: string;
}
export interface ReviewThread {
  readonly id: string;
  readonly firstComment: ReviewComment | null;
  readonly isBugbot: boolean;
  readonly bugbotReviewPasses: number;
}
interface CheckDetails {
  readonly name: string;
  readonly reportedState: string;
  readonly description: string;
  readonly link: string;
  readonly workflow: string;
}
export type Check =
  | (CheckDetails & { readonly kind: "passed" })
  | (CheckDetails & { readonly kind: "skipped" })
  | (CheckDetails & { readonly kind: "failed" })
  | (CheckDetails & { readonly kind: "pending" })
  | (CheckDetails & {
      readonly kind: "code-review-gate";
      readonly name: "Code Review Gate";
    });
export type FailedCheck = Extract<Check, { readonly kind: "failed" }>;
export type PendingCheck = Extract<Check, { readonly kind: "pending" }>;
export interface CheckRead {
  readonly source: "gh-pr-checks" | "graphql-rollup";
  /** Empty when GitHub reports no checks on the head commit. */
  readonly checks: readonly Check[];
}
export interface CommitRollup {
  readonly oid: string;
  readonly state: RollupState;
}
export interface GitHubMergeRefusal {
  readonly kind: "refused";
  readonly mergeStateStatus: "BLOCKED";
  readonly headRollupState: "ERROR" | "FAILURE";
}
/** A rule of the base branch is unmet and no check is red: a required check never reported, say. */
export interface GitHubMergeHeld {
  readonly kind: "held";
  readonly mergeStateStatus: "BLOCKED";
  readonly headRollupState: Exclude<RollupState, "ERROR" | "FAILURE">;
}
export interface GitHubMergeAllowed {
  readonly kind: "allowed";
  readonly mergeStateStatus: Exclude<MergeStateStatus, "BLOCKED">;
  readonly headRollupState: RollupState;
}
export type GitHubMergeAssessment =
  | GitHubMergeAllowed
  | GitHubMergeHeld
  | GitHubMergeRefusal;
interface CiBase {
  readonly source: CheckRead["source"];
  readonly all: readonly Check[];
  readonly hadPreviousPassingCi: boolean;
}
export type CiFailing = CiBase & {
  readonly kind: "ci-failing";
  readonly failed: NonEmpty<FailedCheck>;
  readonly pending: readonly PendingCheck[];
  readonly github: GitHubMergeAssessment;
};
export type CiGithubRejected = CiBase & {
  readonly kind: "ci-github-rejected";
  readonly failed: readonly [];
  readonly pending: readonly PendingCheck[];
  readonly github: GitHubMergeRefusal;
};
export type CiPending = CiBase & {
  readonly kind: "ci-pending";
  readonly failed: readonly [];
  readonly pending: NonEmpty<PendingCheck>;
};
export type CiClean = CiBase & {
  readonly kind: "ci-clean";
  readonly failed: readonly [];
  readonly pending: readonly [];
  readonly github: GitHubMergeAllowed | GitHubMergeHeld;
};
/** GitHub reports no checks on the head commit. */
export type CiNone = CiBase & {
  readonly kind: "ci-none";
  /** An earlier commit of the PR has checks, passed or not. */
  readonly hadPreviousCi: boolean;
  readonly all: readonly [];
  readonly failed: readonly [];
  readonly pending: readonly [];
  readonly github: GitHubMergeAllowed | GitHubMergeHeld;
};
export type CiState =
  | CiFailing
  | CiGithubRejected
  | CiPending
  | CiNone
  | CiClean;
export type PrSnapshot =
  | {
      readonly kind: "merged" | "closed";
      readonly context: PrContext;
      readonly facts: PullRequestFacts;
    }
  | {
      readonly kind: "open";
      readonly context: PrContext;
      readonly facts: PullRequestFacts;
      readonly threads: readonly ReviewThread[];
      readonly ci: CiState;
      readonly reviewAutomationRunning: boolean;
      /** Read in queued mode only, once the checks do not hold the PR. */
      readonly landing?: Landing;
    };
/**
 * Who merges the PR once it may merge: the merge queue it is in, its own
 * auto-merge, or nobody. "unknown" is a GitHub Enterprise without merge queues.
 */
export type Landing = "merge-queue" | "auto-merge" | "nobody" | "unknown";
export interface ReadyPr {
  readonly kind: "ready-pr";
  readonly context: PrContext;
  /** The commit the verdict is about. */
  readonly headRefOid: string | null;
  readonly proof: {
    readonly mergeability: "clear";
    readonly threads: readonly [];
    readonly ci: (CiClean | CiNone) & { readonly github: GitHubMergeAllowed };
    readonly gate: {
      readonly state: "OPEN";
      readonly reviewDecision: "APPROVED" | null;
      readonly draft: "not-draft" | "draft-allowed";
    };
  };
}
export interface MergedPr {
  readonly kind: "merged-pr";
  readonly context: PrContext;
  readonly headRefOid: string | null;
  readonly mergedAt: string | null;
}
export type MergeGateReason =
  | "closed-without-merge"
  | "draft-pr"
  | "behind-base"
  | "changes-requested"
  | "not-queued";
export type MergeBlocker = {
  readonly pr: PrContext;
  /** The commit the verdict is about. */
  readonly headRefOid: string | null;
} & (
  | {
      readonly kind: "merge-conflicts";
      readonly facts: PullRequestFacts;
    }
  | {
      readonly kind: "review-threads";
      readonly threads: NonEmpty<ReviewThread>;
    }
  | {
      readonly kind: "failing-checks";
      /** False when GitHub says it would merge without the failed checks; null when it does not say. */
      readonly requiredForMerge: false | null;
      readonly ci: CiFailing | CiGithubRejected;
    }
  | {
      readonly kind: "merge-gate";
      readonly mergeStateStatus: MergeStateStatus;
      readonly reason: MergeGateReason;
    }
);
export type QueryFailure =
  | {
      readonly kind: "json-parse";
      readonly retryable: true;
      readonly detail: string;
    }
  | {
      readonly kind: "missing-key";
      readonly retryable: true;
      readonly detail: string;
      readonly rawValue?: string;
    }
  | {
      readonly kind: "command-exit";
      readonly retryable: boolean;
      readonly detail: string;
      readonly code: number;
    }
  | {
      readonly kind: "rate-limited";
      readonly retryable: true;
      readonly detail: string;
    }
  | {
      readonly kind: "command-timeout";
      readonly retryable: true;
      readonly detail: string;
    }
  | {
      readonly kind: "command-unavailable";
      readonly retryable: false;
      readonly detail: string;
    }
  | {
      readonly kind: "invalid-context-url";
      readonly retryable: false;
      readonly detail: string;
      readonly rawValue: string;
    };
export type WaitReason =
  | {
      readonly kind: "pending-checks";
      readonly pending: NonEmpty<PendingCheck>;
    }
  | { readonly kind: "mergeability-unknown" }
  | { readonly kind: "no-checks" }
  | { readonly kind: "review-required" }
  /** Every reported check passed, and more can still attach to the commit. */
  | { readonly kind: "checks-may-follow"; readonly headRollupState: RollupState }
  | { readonly kind: "merge-blocked"; readonly mergeStateStatus: "BLOCKED" };
/** A queued stack also waits on the merge queue itself. */
export type QueueWaitReason =
  | WaitReason
  | { readonly kind: "merge-queue"; readonly unmergedCount: number };
/**
 * `frontier` names the lowest unmerged PR that is actually waiting, and a
 * `pending-checks` reason lists that PR's checks only. Pooling every row's
 * pending under the bottom PR's number misattributed upstack waits to the
 * frontier.
 *
 * This decision serves single and `--stack` mode. Queued mode deliberately
 * reports its own merge frontier instead: when that PR is blocker-free it
 * emits a merge-queue wait that ignores upstack pending, because upstack
 * checks do not block the frontier's merge. That is the Python watcher's
 * contract, not an attribution bug.
 */
export interface WaitingDecision {
  readonly kind: "waiting";
  readonly frontier: PrContext;
  readonly headRefOid: string | null;
  readonly reason: WaitReason;
}
export type PrDecision =
  | { readonly kind: "blocker"; readonly blocker: MergeBlocker }
  | WaitingDecision
  | { readonly kind: "ready"; readonly pr: ReadyPr }
  | { readonly kind: "merged"; readonly pr: MergedPr };
export type StackDecision =
  | { readonly kind: "blocker"; readonly blocker: MergeBlocker }
  | WaitingDecision
  | { readonly kind: "clear"; readonly prs: NonEmpty<ReadyPr | MergedPr> };
export type WatchMode = "single" | "stack" | "queued-stack";
interface EventBase<K extends string, M extends WatchMode = WatchMode> {
  readonly schemaVersion: 1;
  readonly sequence: number;
  readonly observedAt: string;
  readonly mode: M;
  readonly kind: K;
}
interface Progress<K extends string, M extends WatchMode = WatchMode>
  extends EventBase<K, M> {
  readonly terminal: false;
}
interface Terminal<
  K extends string,
  C extends number,
  M extends WatchMode = WatchMode,
> extends EventBase<K, M> {
  readonly terminal: true;
  readonly exitCode: C;
}
export type ProgressVerdict =
  | (Progress<"QUEUE", "queued-stack"> & {
      readonly queue: NonEmpty<PrContext>;
    })
  | (Progress<"STATUS", "stack" | "queued-stack"> & {
      readonly reason: "poll" | "whole-stack-sweep";
      readonly rows: NonEmpty<PrSnapshot>;
    })
  | (Progress<"WAITING"> & {
      readonly frontier: PrContext;
      readonly headRefOid: string | null;
      readonly reason: QueueWaitReason;
    })
  | (Progress<"ADVANCE", "queued-stack"> & {
      readonly merged: PrContext;
      readonly frontier: PrContext;
      readonly remaining: number;
    })
  | (Progress<"RETRY"> & {
      readonly failure: QueryFailure;
      readonly consecutiveFailures: number;
      readonly retryInSeconds: number;
    });
export type BlockerVerdict =
  | (Terminal<"BLOCKER", 2> & {
      readonly blocker: Extract<
        MergeBlocker,
        { readonly kind: "merge-conflicts" }
      >;
    })
  | (Terminal<"BLOCKER", 3> & {
      readonly blocker: Extract<
        MergeBlocker,
        { readonly kind: "review-threads" }
      >;
    })
  | (Terminal<"BLOCKER", 4> & {
      readonly blocker: Extract<
        MergeBlocker,
        { readonly kind: "failing-checks" }
      >;
    })
  | (Terminal<"BLOCKER", 6> & {
      readonly blocker: Extract<MergeBlocker, { readonly kind: "merge-gate" }>;
    })
  | (Terminal<"BLOCKER", 7> & {
      readonly blocker: {
        readonly kind: "status-query";
        readonly failures: number;
        readonly failure: QueryFailure;
      };
    });
export type TimeoutVerdict = Terminal<"TIMEOUT", 5> &
  (
    | {
        readonly frontier: PrContext;
        readonly headRefOid: string | null;
        readonly reason: WaitReason;
      }
    | {
        readonly reason:
          | { readonly kind: "status-unavailable"; readonly failure: QueryFailure }
          | {
              readonly kind: "queued-stack";
              readonly frontier: PrContext;
              readonly headRefOid: string | null;
              readonly unmergedCount: number;
            };
      }
  );
export type TerminalVerdict =
  | (Terminal<"STATUS", 0> & {
      readonly reason: "status-only";
      readonly rows: NonEmpty<PrSnapshot>;
    })
  | (Terminal<"READY", 0, "single" | "stack"> & {
      readonly scope:
        | { readonly kind: "single"; readonly pr: ReadyPr | MergedPr }
        | {
            readonly kind: "stack";
            readonly prs: NonEmpty<ReadyPr | MergedPr>;
          };
    })
  | (Terminal<"COMPLETE", 0, "queued-stack"> & {
      readonly queue: NonEmpty<PrContext>;
      readonly merged: NonEmpty<MergedPr>;
    })
  | BlockerVerdict
  | TimeoutVerdict;
export type WatcherVerdict = ProgressVerdict | TerminalVerdict;
export type QueueTerminalVerdict =
  | Extract<TerminalVerdict, { readonly kind: "COMPLETE" }>
  | BlockerVerdict
  | TimeoutVerdict;
export type ChecksFastPath =
  | { readonly kind: "checks"; readonly checks: readonly Check[] }
  | {
      readonly kind: "unusable";
      readonly exitCode: number;
      readonly stderr: string;
    };
/** Which check a rollup node is a run of, and since when it runs. */
export interface RollupRun {
  readonly key: string;
  readonly startedAt: string | null;
}
export type RollupCheck = Check & { readonly run?: RollupRun };
export interface RollupPage {
  readonly checks: readonly RollupCheck[];
  readonly endCursor: string | null;
}
export interface RawReviewThread {
  readonly id: string;
  readonly firstComment: ReviewComment | null;
  readonly resolved: boolean;
}
export interface ReviewThreadPage {
  readonly threads: readonly RawReviewThread[];
  readonly endCursor: string | null;
}
export interface GitHubReader {
  currentPr(pr: PrNumber | null): Promise<PrContext>;
  pullRequest(context: PrContext): Promise<PullRequestFacts>;
  openPullRequests(repository: Repository): Promise<readonly OpenPullRequest[]>;
  checksFastPath(context: PrContext): Promise<ChecksFastPath>;
  checkRollupPage(
    context: PrContext,
    after: string | null
  ): Promise<RollupPage>;
  reviewThreadPage(
    context: PrContext,
    after: string | null
  ): Promise<ReviewThreadPage>;
  commitRollups(context: PrContext): Promise<readonly CommitRollup[]>;
  landing(context: PrContext): Promise<Landing>;
}
export interface PollingOptions {
  readonly interval: number;
  readonly sweepInterval: number;
  readonly timeout: number;
  readonly maxQueryErrors: number;
  readonly allowDraft: boolean;
}
