// Imported by a test or bench that makes git repositories of its own. A git hook, and `git rebase -x` in a linked worktree,
// name the real repository in these, and git takes them over `-C` and the current folder.
for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"]) delete process.env[name];
