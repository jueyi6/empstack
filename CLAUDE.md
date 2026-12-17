# Commits in this repo

- One commit per change, holding its code and its test, each with a `CHANGELOG.md` `## Unreleased` line.
- A behavior change (a bug fix, a feature with logic) gets a new test that fails for the right reason before the code, and a bug fix quotes that failure in its commit message. Wording, docs, a count or string a test pins, and renames only run `node dev/tools/check.mjs`. Commits land on `main` directly, so a separate red test commit would only break `git bisect`; the failure seen before the fix is the evidence worth keeping.
- This is the repo's own practice. empstack's shipped guidance (bug-fix playbook step 3, `principle-sequence-verifiable-units`) keeps failing-test-first commits for its users' PRs; leave it.
- Passing tests are not the end: a change the user sees also runs on the real thing (the installed plugin, a live session) before a push.
