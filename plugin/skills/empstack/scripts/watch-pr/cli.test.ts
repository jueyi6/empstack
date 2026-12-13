import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type CliRuntime, main, parseArgs } from "./cli.ts";
import { assertMatches, fakeReader, passingCheck, pendingCheck } from "./fakes.test-helper.ts";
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
    const slept: number[] = [];
    const runtime = { ...harness.runtime, clock: { ...harness.runtime.clock, sleep: async (seconds: number) => void slept.push(seconds) } };
    assert.equal(await main(["--pr", "1"], runtime), 0);
    assert.deepEqual(harness.stdout.map((line) => JSON.parse(line).kind), ["RETRY", "READY"]);
    assert.equal(slept.length, 1);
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
