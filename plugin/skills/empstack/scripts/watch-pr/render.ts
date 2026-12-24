import type * as T from "./types.ts";
import { mergeability } from "./types.ts";
export const renderJson = (verdict: T.WatcherVerdict): string =>
  `${JSON.stringify(verdict)}\n`;
function ciCell(row: T.PrSnapshot): string {
  if (row.kind !== "open") return "\u2014";
  const was = row.ci.hadPreviousPassingCi ? ", was ✅" : "";
  switch (row.ci.kind) {
    case "ci-clean":
      return "✅";
    case "ci-pending":
      return `⏳ ${row.ci.pending.length} pending${was}`;
    case "ci-failing":
      return `❌ ${row.ci.failed.length} failed${row.ci.pending.length ? `, ${row.ci.pending.length} pending` : ""}${was}`;
    case "ci-github-rejected":
      return `❌ GitHub reports failing checks${was}`;
    case "ci-none":
      return "no checks";
    default: {
      const exhaustive: never = row.ci;
      return exhaustive;
    }
  }
}
function reviewCell(row: T.PrSnapshot): string {
  if (row.kind !== "open") return "\u2014";
  const open = row.threads.length;
  return row.reviewAutomationRunning
    ? open
      ? `🤖 running, ${open} open`
      : "🤖 running"
    : open
      ? `📝 ${open} open`
      : "✅";
}
function mergeCell(row: T.PrSnapshot): string {
  if (row.kind === "merged") return "✅ merged";
  if (row.kind === "closed") return "❌ closed";
  const merge = mergeability(row.facts);
  if (merge === "conflicting") return "⚠️ conflict";
  if (row.facts.isDraft) return "⏸ draft";
  if (row.facts.reviewDecision === "CHANGES_REQUESTED")
    return "⚠️ changes requested";
  if (row.facts.reviewDecision === "REVIEW_REQUIRED") return "⏳ review required";
  switch (merge) {
    case "behind":
      return "⚠️ behind base";
    case "unknown":
      return "⏳ mergeability unknown";
    case "blocked":
      return "⏳ blocked by a base branch rule";
    case "clear":
      return "✅";
  }
}
export function renderStatusTable(rows: T.NonEmpty<T.PrSnapshot>): string {
  const lines = ["| PR | CI | Review | Merge |", "| --- | --- | --- | --- |"];
  for (const row of rows) {
    const url = `https://${row.context.host ?? "github.com"}/${row.context.owner}/${row.context.repo}/pull/${row.context.number}`;
    lines.push(
      `| [#${row.context.number}](${url}) | ${ciCell(row)} | ${reviewCell(row)} | ${mergeCell(row)} |`
    );
  }
  return `${lines.join("\n")}\n`;
}
function threadLine(thread: T.ReviewThread): string {
  const comment = thread.firstComment;
  return [
    thread.id,
    `comment=${comment?.commentId ?? "None"}`,
    comment?.url ?? "None",
    comment?.path ?? "None",
    comment?.line ?? "None",
    comment?.authorLogin ?? "None",
    `isBugBot=${thread.isBugbot}`,
    `bugbotReviewPasses=${thread.bugbotReviewPasses}`,
    (comment?.body ?? "").split(/\r?\n/, 1)[0]?.slice(0, 180) ?? "",
  ].join(" ");
}
type StatusQueryBlocker = {
  readonly kind: "status-query";
  readonly failures: number;
  readonly failure: T.QueryFailure;
};
// Without branch protection no check is required, so a failed test is "optional" too.
const OPTIONAL_RED =
  "optional=GitHub would merge without the failed checks (mergeStateStatus=UNSTABLE); no rule of the base branch requires them";
const GATE_ACTIONS: Readonly<Record<T.MergeGateReason, string>> = {
  "closed-without-merge": "reopen the PR, or leave it out of the watch",
  "draft-pr": "mark the PR ready for review",
  "behind-base": "update the PR branch with its base branch, then rearm",
  "changes-requested": "resolve the changes-requested review",
  "not-queued": "the PR is in no merge queue and has no auto-merge, so nobody will merge it: merge or queue it, then rearm",
};
function renderBlocker(blocker: T.MergeBlocker | StatusQueryBlocker): string {
  switch (blocker.kind) {
    case "merge-conflicts":
      return [
        "BLOCKER: merge-conflicts",
        `pr=${blocker.pr.number}`,
        `head=${blocker.headRefOid}`,
        `mergeable=${blocker.facts.mergeable}`,
        `mergeStateStatus=${blocker.facts.mergeStateStatus}`,
        "action=resolve merge conflicts before waiting for CI",
      ].join("\n");
    case "review-threads":
      return [
        "BLOCKER: review-threads",
        `pr=${blocker.pr.number}`,
        `head=${blocker.headRefOid}`,
        `unresolved=${blocker.threads.length}`,
        ...blocker.threads.map(threadLine),
      ].join("\n");
    case "failing-checks": {
      const failed = blocker.ci.kind === "ci-failing" ? blocker.ci.failed : [];
      const details = failed.map(
        (check) =>
          `${check.name} ${check.reportedState} ${check.description} ${check.link}`
      );
      if (blocker.ci.kind === "ci-github-rejected")
        details.push(
          `mergeStateStatus=${blocker.ci.github.mergeStateStatus}`,
          `headRollupState=${blocker.ci.github.headRollupState}`
        );
      return [
        "BLOCKER: failing-checks",
        `pr=${blocker.pr.number}`,
        `head=${blocker.headRefOid}`,
        `failed=${failed.length}`,
        ...(blocker.requiredForMerge === false ? [OPTIONAL_RED] : []),
        ...details,
      ].join("\n");
    }
    case "merge-gate": {
      const action = GATE_ACTIONS[blocker.reason];
      return [
        `BLOCKER: ${blocker.reason}`,
        `pr=${blocker.pr.number}`,
        `head=${blocker.headRefOid}`,
        `mergeStateStatus=${blocker.mergeStateStatus}`,
        `action=${action}`,
      ].join("\n");
    }
    case "status-query":
      return [
        "BLOCKER: status-query",
        `failures=${blocker.failures}`,
        `detail=${blocker.failure.detail}`,
        blocker.failure.kind === "rate-limited"
          ? "action=GitHub's API limit is used up; it resets within the hour, so ask again then"
          : "action=verify current PR context, GitHub authentication, and API availability, then rearm",
      ].join("\n");
    default: {
      const exhaustive: never = blocker;
      return exhaustive;
    }
  }
}
const MERGE_BLOCKED =
  "GitHub holds the merge (mergeStateStatus=BLOCKED): a rule of the base branch is unmet, such as a required check that never reported";
function readyChecks(
  scope: Extract<T.TerminalVerdict, { readonly kind: "READY" }>["scope"]
): string {
  if (scope.kind === "single")
    return scope.pr.kind === "ready-pr" && scope.pr.proof.ci.kind === "ci-none"
      ? `no checks were reported on this commit${scope.pr.proof.ci.hadPreviousPassingCi ? " (an earlier commit of the PR had passing ones)" : ""}`
      : "no failing or pending checks";
  const none = scope.prs.filter((pr) => pr.kind === "ready-pr" && pr.proof.ci.kind === "ci-none");
  return `no failing or pending checks${none.length === 0 ? "" : ` (none were reported on ${none.map((pr) => `#${pr.context.number}`).join(",")})`}`;
}
function timeoutText(reason: T.TimeoutVerdict["reason"]): string {
  switch (reason.kind) {
    case "pending-checks":
      return "checks still pending";
    case "mergeability-unknown":
      return "GitHub never finished computing mergeability";
    case "no-checks":
      return "no checks were reported";
    case "review-required":
      return "a reviewer's approval is still required";
    case "checks-may-follow":
      return "the reported checks passed, but more could still attach";
    case "merge-blocked":
      return MERGE_BLOCKED;
    case "status-unavailable":
      return "GitHub status remained unavailable";
    case "queued-stack":
      return `queued stack still has ${reason.unmergedCount} PR${reason.unmergedCount === 1 ? "" : "s"} unmerged; frontier=#${reason.frontier.number}`;
  }
}
export function renderPretty(verdict: T.WatcherVerdict): string {
  switch (verdict.kind) {
    case "QUEUE":
      return `QUEUE: captured ${verdict.queue.length} PR${verdict.queue.length === 1 ? "" : "s"} bottom-to-top: ${verdict.queue.map((pr) => `#${pr.number}`).join(",")}\n`;
    case "STATUS":
      return renderStatusTable(verdict.rows);
    case "WAITING": {
      const waiting = `WAITING: frontier=#${verdict.frontier.number} head=${verdict.headRefOid}`;
      if (verdict.reason.kind === "pending-checks")
        return `${waiting}; ${verdict.reason.pending.length} check${verdict.reason.pending.length === 1 ? "" : "s"} pending\n`;
      if (verdict.reason.kind === "mergeability-unknown")
        return `${waiting}; GitHub is still computing mergeability\n`;
      if (verdict.reason.kind === "no-checks")
        return `${waiting}; no checks reported yet\n`;
      if (verdict.reason.kind === "review-required")
        return `${waiting}; a reviewer's approval is required\n`;
      if (verdict.reason.kind === "checks-may-follow")
        return `${waiting}; the reported checks passed, more may still attach\n`;
      if (verdict.reason.kind === "merge-blocked")
        return `${waiting}; ${MERGE_BLOCKED}\n`;
      return `${waiting} is blocker-free; waiting for merge queue (${verdict.reason.unmergedCount} PR${verdict.reason.unmergedCount === 1 ? "" : "s"} unmerged)\n`;
    }
    case "ADVANCE":
      return `ADVANCE: merged #${verdict.merged.number}; next=#${verdict.frontier.number}; remaining=${verdict.remaining}\n`;
    case "RETRY":
      return `RETRY: GitHub status query failed; retrying in ${verdict.retryInSeconds}s\ndetail=${verdict.failure.detail}\n`;
    case "BLOCKER":
      return `${renderBlocker(verdict.blocker)}\n`;
    case "READY": {
      const prs = verdict.scope.kind === "single" ? [verdict.scope.pr] : verdict.scope.prs;
      const merged = prs.filter((pr) => pr.kind === "merged-pr").map((pr) => `#${pr.context.number}`).join(",");
      if (prs.every((pr) => pr.kind === "merged-pr"))
        return `MERGED: ${merged} already merged; nothing left to watch\n`;
      const detail =
        verdict.scope.kind === "single" && verdict.scope.pr.kind === "ready-pr"
          ? `\nhead=${verdict.scope.pr.headRefOid}\nmergeStateStatus=${verdict.scope.pr.proof.ci.github.mergeStateStatus}\nreviewDecision=${verdict.scope.pr.proof.gate.reviewDecision}\nisDraft=${verdict.scope.pr.proof.gate.draft === "draft-allowed"}${verdict.scope.pr.proof.gate.draft === "draft-allowed" ? "\nnote=draft allowed (--allow-draft); leave draft \u2014 do not mark ready" : ""}`
          : `${prs.map((pr) => (pr.kind === "ready-pr" ? `\nhead #${pr.context.number}=${pr.headRefOid}` : "")).join("")}${merged && `\nalready merged=${merged}`}`;
      return `READY: no merge conflicts, no unresolved review threads, ${readyChecks(verdict.scope)}, no approval missing${detail}\n`;
    }
    case "COMPLETE":
      return `COMPLETE: queued stack merged (${verdict.queue.length} PR${verdict.queue.length === 1 ? "" : "s"})\n`;
    case "TIMEOUT":
      return `TIMEOUT: ${timeoutText(verdict.reason)}${"headRefOid" in verdict ? `\nhead=${verdict.headRefOid}` : ""}\n`;
    default: {
      const exhaustive: never = verdict;
      return exhaustive;
    }
  }
}
