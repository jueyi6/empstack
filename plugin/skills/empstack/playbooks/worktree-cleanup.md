### Worktree cleanup

Run `../scripts/worktree-audit.sh [-b origin/<branch PRs merge into>] [repo-path]` in the background; its transcript scan is slow. The bucket it suggests is advice, not permission.

- A worktree a live session works in (the desktop app's session list shows which), or one behind a chat the person says they still use → in use, whatever its bucket, `safe` included.
- A `safe` row not in use → `git worktree remove <path>`, without `--force`. If git refuses, stop and show why.
- Any other row → show what removal deletes (the diff behind `wip`, the files behind `scratch`, `+empstack` and `+ignored`, the marked files behind `+hidden` (`git ls-files -v`), the commits behind `+submodule-commits`). Remove it, with `--force` if needed, only once the person confirms that worktree by name.

**Next:** none.
