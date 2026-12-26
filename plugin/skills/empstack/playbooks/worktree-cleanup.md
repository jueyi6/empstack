### Worktree cleanup

Run `../scripts/worktree-audit.sh [-b origin/<branch PRs merge into>] [repo-path]` in the background; its transcript scan is slow. The bucket it suggests is advice, not permission.

- A worktree a live session works in (the desktop app's session list shows which), or one behind a chat the person says they still use → in use, whatever its bucket, `safe` included.
- A `safe` row not in use → `git -c core.longPaths=true worktree remove <path>`, without `--force`. If git refuses, stop and show why.
- On Windows, before any removal → `git worktree move <path> <path>.removing`, then remove that. A program still running in the folder makes the move fail with nothing changed, where a removal would delete part of it and drop it from git's list: stop and say so. If the removal is refused, move it back. A worktree with submodules cannot be moved: remove it where it is.
- Any other row → show what removal deletes (the diff behind `wip`, the files behind `scratch`, `+empstack` and `+ignored`, the marked files behind `+hidden` (`git ls-files -v`), the commits behind `+submodule-commits`, what stopped behind `+unfinished` (`git status`): the edits it set aside (`git stash show -p` of `MERGE_AUTOSTASH`, or of the commit named in `rebase-merge/autostash` or `rebase-apply/autostash` of its git folder) and the patches of a `git am` in `rebase-apply/`). Remove it, with `--force` if needed, only once the person confirms that worktree by name.

**Next:** none.
