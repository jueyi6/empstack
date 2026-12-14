### Worktree and simulator cleanup

1. Record `df -h /`, then run `../scripts/worktree-audit.sh [-b <pr-base-ref>] [repo-path]`, backgrounding its slow transcript scan. Without `-b` it checks `MERGED` against `origin/HEAD`, so pass `-b origin/<branch>` when PRs target another branch. It reads paths from `git worktree list`, never hand-typed, and suggests a bucket per worktree from size, age, merge state, uncommitted work, PR state and the newest chat that touched it.
2. The bucket is advice, not permission. Get the pinned and active chats from the user or the sidebar and cross-check every candidate; the pinned set wins over `safe`. In the desktop app, a worktree a live session uses is in use, and the session list shows which.
3. Read the transcript behind every `verify-recent-chat` row, and any you doubt. Fan out subagents (`Switch: transcript reader`) to report whether the chat is pinned or ongoing and which worktrees it touches. A pinned chat's background subagents spawn arena and repro trees into sibling worktrees, and those are in use even when absent from the sidebar.
4. Pause on irreversible loss:
   - `wip:N`: N tracked uncommitted edits. Show the diff and get a decision first.
   - `scratch:N` (untracked throwaway), `+empstack:N` (files in git-ignored `.empstack/`, where a trail or note may still be needed) and `+ignored:N` (ignored files that are not build output: `.env`, a local database, keys): removal deletes them, so name the files.
   - `+submodule-commits:N`: submodule commits no remote has, which removal deletes. Show them.
   - `unknown`: git could not read the worktree. The NOTE column shows `locked` with its reason, `prunable` or `not-a-worktree-root`; a PR of `?` means the lookup failed.

   Only a `safe` row that is not in use proceeds. Every other row, and anything in use, pauses.
5. Remove a `safe` path with `git worktree remove <path>`, no `--force`; if git refuses, stop and show why. Any other confirmed path takes `--force` only after the person confirmed that worktree by name. A `locked` one also needs `git worktree unlock` after that confirmation, and a `prunable` one is cleared with `git worktree prune` once its folder is checked. A dir that survives on ignored build artifacts → `rm -rf` it, then `git worktree prune`. Confirm with `df -h /` and re-list.
6. Simulators are usually the next-biggest win: `xcrun simctl --set testing delete all` (XCTestDevices clones), `xcrun simctl delete unavailable`, and `xcrun simctl runtime list` then `runtime delete <id>` for old runtimes. Then, if needed, Xcode `DerivedData` and `iOS DeviceSupport`, and package caches (pnpm, uv, brew, yarn). Clear only caches the user has not said to keep.

**Reply:** `df -h /` before and after with space reclaimed, the worktrees pruned, and a one-line reason for each held back (in use by which chat, or uncommitted work).

**Next:** none.
