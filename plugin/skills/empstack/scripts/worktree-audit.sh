#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, merge
# state, uncommitted work, remote/PR state, and the most recent chat that
# operated in it. Emits a table sorted by size with a suggested bucket. Never
# deletes anything; deletion stays a human-gated step in the playbook.
#
# `safe` means removing the worktree loses nothing: DIRTY is exactly `clean`.
# `git worktree remove` deletes ignored files too, so an ignored file that is
# not build output shows as `+ignored:N`, and a submodule commit no remote holds
# as `+submodule-commits:N`. A rebase, `git am` or merge that stopped keeps edits
# and patches in the git folder, which goes too: `+unfinished`. A file marked
# `skip-worktree` or `assume-unchanged` shows as `+hidden:N`, since git status
# leaves its edits out. A `git status` that fails, or a folder that is not the
# worktree's own root, shows `unknown`.
# NOTE shows `locked` and `prunable`.
# A PR column of `?` means the PR lookup failed; `-` means the branch has no PR.
#
# Usage: worktree-audit.sh [-b|--base <ref>] [repo-path]
#   repo-path defaults to the current repo.
#   -b sets the ref the MERGED column checks against (e.g. origin/integration).
#   Without it the base is origin/HEAD, then origin/main, then origin/master.
#   origin/HEAD is the remote's default branch, not necessarily the branch PRs
#   merge into; pass -b when they differ.
set -u

base=""
while [ $# -gt 0 ]; do
	case "$1" in
	-b|--base) [ $# -ge 2 ] || { echo "error: $1 needs a ref" >&2; exit 2; }; base="$2"; shift 2 ;;
	-h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
	-*) echo "error: unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

repo="${1:-$(git rev-parse --show-toplevel 2>/dev/null)}"
[ -z "$repo" ] && { echo "not in a git repo; pass a repo path" >&2; exit 1; }
cd "$repo" || exit 1
git rev-parse --git-dir >/dev/null 2>&1 || { echo "error: not a git repo: $repo" >&2; exit 1; }

# Ignored paths that do not stop `safe`: build output and caches a build or
# install brings back. Anything else ignored (.env, a local database, keys)
# counts, since removal deletes it. Matched against every path component.
build_dirs="node_modules dist build out target .next .nuxt .svelte-kit .turbo .parcel-cache .cache coverage __pycache__ .pytest_cache .mypy_cache .ruff_cache .gradle .venv venv"

# One line per worktree: path, prunable note, locked note, tab separated, "-"
# where a note is absent. The main worktree is the first entry; everything else
# is a candidate. A path can hold spaces, so take the whole line after "worktree ".
worktrees() { git worktree list --porcelain | awk '
function flush() { if (path != "") print path "\t" (pr == "" ? "-" : pr) "\t" (lk == "" ? "-" : lk); path = pr = lk = "" }
/^worktree / { flush(); path = substr($0, 10); next }
/^prunable/ { pr = "prunable" (length($0) > 9 ? ":" substr($0, 10) : ""); next }
/^locked/ { lk = "locked" (length($0) > 6 ? ":" substr($0, 8) : ""); next }
END { flush() }'; }
main_wt=$(worktrees | head -1 | cut -f1)
# True when both folders are the same one, symlinks and drive spellings aside.
same_dir() { [ -d "$1" ] && [ -d "$2" ] && [ "$(cd "$1" && pwd -P)" = "$(cd "$2" && pwd -P)" ]; }

if [ -z "$base" ]; then
	for cand in "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
		[ -n "$cand" ] && git rev-parse --verify --quiet "$cand^{commit}" >/dev/null && { base="$cand"; break; }
	done
	[ -z "$base" ] && { echo "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>" >&2; exit 1; }
	echo "warn: no -b given; MERGED checks against $base" >&2
fi

# The base drives the merge check. The fetch is best-effort (stale is fine for
# a first pass) and runs before the check, since -b may name a branch not
# fetched yet. The explicit refspec creates it even in a single-branch clone.
case "$base" in
origin/*) git fetch origin "+refs/heads/${base#origin/}:refs/remotes/$base" --quiet 2>/dev/null \
	|| echo "warn: could not fetch $base; merged column may be stale" >&2 ;;
esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1 || { echo "error: base ref not found: $base" >&2; exit 1; }

# GNU coreutils (Linux, Homebrew gnubin) reads `stat -f` as file system status
# and `date -r` as a file, so pick the stat and date flags once.
if stat -c %Y / >/dev/null 2>&1; then
	stat_fmt=(-c '%Y %n'); fmt_day() { date -d "@$1" '+%Y-%m-%d'; }
else
	stat_fmt=(-f '%m %N'); fmt_day() { date -r "$1" '+%Y-%m-%d'; }
fi

# PR state by branch, fetched once as "<branch>\t#<number>/<state>\t<head commit>"
# lines with a lowercase state.
# Empty when gh cannot read them. node reads the JSON, since Git for Windows has no jq.
pr_lines() { node -e '
let list = [];
try { list = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch {}
for (const p of Array.isArray(list) ? list : [])
	process.stdout.write(`${p.headRefName}\t#${p.number}/${String(p.state).toLowerCase()}\t${p.headRefOid}\n`);'; }
prs=$(mktemp)
pr_ok=no
if raw=$(gh pr list --author "@me" --state all --limit 1000 \
	--json number,state,headRefName,headRefOid 2>/dev/null); then
	printf '%s' "$raw" | pr_lines > "$prs"; pr_ok=yes
else echo "warn: no PR lookup worked (gh failed); PR column shows ?" >&2
fi

# Claude Code keeps a session's transcripts in $CLAUDE_CONFIG_DIR/projects/<slug>/
# (~/.claude when unset), the
# slug being the folder it started in with every character other than an ASCII
# letter or digit turned into "-". node counts characters, where sed in a C
# locale counts bytes and breaks on non-ASCII paths.
slug() { node -e 'process.stdout.write(process.argv[1].replace(/[^A-Za-z0-9]/g, "-"))' "$1"; }
# The ways a transcript writes a path: as git prints it, and on Windows also
# as a Git Bash path and with JSON-escaped backslashes.
path_forms() { node -e '
const p = process.argv[1], drive = /^([A-Za-z]):\/(.*)$/.exec(p), out = [p];
if (drive) out.push(`/${drive[1].toLowerCase()}/${drive[2]}`, p.replace(/\//g, "\\\\"));
process.stdout.write(out.join("\n") + "\n");' "$1"; }
# Counts the entries of `git ls-files -v -z` that git status is told to leave out
# (S or a lower-case letter) and that are on disk: a sparse checkout marks the
# files it leaves out of the folder the same way.
count_hidden() {
	local n=0 entry
	while IFS= read -r -d '' entry; do
		case "$entry" in
		[[:lower:]]" "*|"S "*) if [ -e "$1/${entry#? }" ] || [ -L "$1/${entry#? }" ]; then n=$((n + 1)); fi ;;
		esac
	done
	echo "$n"
}
# True when a rebase, a `git am`, or a merge that set edits aside stopped in this git folder.
# A reftable repository has no file for MERGE_AUTOSTASH, so git is asked for it.
unfinished() {
	[ -d "$1/rebase-merge" ] || [ -d "$1/rebase-apply" ] \
		|| git --git-dir="$1" rev-parse --verify --quiet MERGE_AUTOSTASH >/dev/null 2>&1
}
projects="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"
main_transcripts="$projects/$(slug "$main_wt")"
now=$(date +%s)

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tNOTE\tWORKTREE\n"

# IFS is the tab alone, so a path's trailing spaces survive.
worktrees | while IFS=$'\t' read -r wt prunable locked; do
	[ "$wt" = "$main_wt" ] && continue

	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	# Git commands run from a folder that is not this worktree's own root climb
	# to an enclosing checkout and report its state, so they are not run there:
	# a prunable entry, a missing folder, a nested folder whose .git is gone.
	note=""
	[ "$prunable" != - ] && note="$prunable"
	[ "$locked" != - ] && note="${note:+$note,}$locked"
	own=no
	if [ "$prunable" = - ] && same_dir "$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null)" "$wt"; then own=yes; fi
	[ "$own" = no ] && [ -z "$note" ] && note="not-a-worktree-root"

	if [ "$own" = yes ]; then
		head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
		head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	else head=""; head_ts=0; fi
	age=$([ "$head_ts" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	# merge-base catches fast-forward and rebase merges; a squash merge is
	# judged by its PR below.
	merged=no
	if [ -n "$head" ] && git merge-base --is-ancestor "$head" "$base" 2>/dev/null; then merged=YES; fi

	# Distinguish real WIP (tracked edits) from disposable untracked scratch.
	# --untracked-files=all overrides status.showUntrackedFiles=no. A status
	# that fails says nothing about the tree, so it is unknown, never clean.
	if [ "$own" = no ] || ! porcelain=$(git -C "$wt" status --porcelain --untracked-files=all --ignore-submodules=none 2>/dev/null); then dirty=unknown
	elif [ -z "$porcelain" ]; then dirty=clean
	elif printf '%s\n' "$porcelain" | grep -qv '^??'; then
		dirty="wip:$(printf '%s\n' "$porcelain" | grep -cv '^??')"
	else dirty="scratch:$(printf '%s\n' "$porcelain" | grep -c '^??')"; fi
	# git status skips .empstack/, which ignores itself, and removal deletes it.
	kept=$(find "$wt/.empstack" -type f ! -name .gitignore 2>/dev/null | wc -l | tr -d ' ')
	[ "$kept" -gt 0 ] && dirty="$dirty+empstack:$kept"
	if [ "$dirty" != unknown ]; then
		# git worktree remove deletes ignored files as well. Count the ignored
		# files that are not build output. (--directory would collapse folders but
		# also lists a folder holding only ignored folders next to them.)
		if ignored=$(git -C "$wt" -c core.quotepath=off ls-files --others --ignored --exclude-standard 2>/dev/null); then
			n=$(printf '%s\n' "$ignored" | awk -v dirs="$build_dirs" '
BEGIN { n = split(dirs, a, " "); for (i = 1; i <= n; i++) skip[a[i]] = 1; skip[".empstack"] = 1 }
$0 == "" { next }
{ m = split($0, p, "/"); hit = 0
  for (i = 1; i <= m; i++) if (p[i] in skip) hit = 1
  last = p[m]; if (last == "" && m > 1) last = p[m - 1]
  if (last == ".DS_Store" || last == "Thumbs.db" || last ~ /\.pyc$/ || last ~ /\.tsbuildinfo$/) hit = 1
  if (!hit) c++ }
END { print c + 0 }')
			[ "$n" -gt 0 ] && dirty="$dirty+ignored:$n"
		else dirty=unknown; fi
	fi
	if [ "$dirty" != unknown ]; then
		if hidden=$(set -o pipefail; git -C "$wt" ls-files -v -z 2>/dev/null | count_hidden "$wt"); then
			[ "$hidden" -gt 0 ] && dirty="$dirty+hidden:$hidden"
		else dirty=unknown; fi
	fi
	# A submodule's own git folder lives under the worktree's git folder and goes
	# with it. A commit there that no remote has is lost on removal.
	subs=0; stopped=no
	gd=$([ "$own" = yes ] && git -C "$wt" rev-parse --absolute-git-dir 2>/dev/null)
	[ -n "$gd" ] && unfinished "$gd" && stopped=yes
	if [ -n "$gd" ] && [ -d "$gd/modules" ]; then
		while IFS= read -r objs; do
			if ! lost=$(git --git-dir="${objs%/objects}" rev-list -n1 --all --not --remotes 2>/dev/null) || [ -n "$lost" ]; then
				subs=$((subs + 1)); fi
			unfinished "${objs%/objects}" && stopped=yes
		done < <(find "$gd/modules" -type d -name objects -prune -print 2>/dev/null)
	fi
	[ "$subs" -gt 0 ] && dirty="$dirty+submodule-commits:$subs"
	[ "$stopped" = yes ] && dirty="$dirty+unfinished"

	if [ "$own" = no ]; then branch=""; else
		branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo ""); fi
	if [ "$own" = no ]; then remote="?"
	elif [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr=$([ -n "$branch" ] && awk -F'\t' -v b="$branch" '$1 == b { print $2; exit }' "$prs")
	pr_head=$([ -n "$branch" ] && awk -F'\t' -v b="$branch" '$1 == b { print $3; exit }' "$prs")
	# "-" is a branch with no PR; a lookup that failed knows nothing, so "?".
	if [ -z "$pr" ]; then
		if [ "$pr_ok" = yes ]; then pr="-"; else pr="?"; fi
	fi

	# Removal keeps nothing but what the base or a merged PR already holds. A
	# squash merge leaves HEAD outside the base, so a merged PR counts only when
	# its head commit is this HEAD. A closed PR, or a commit after the merge, holds work.
	landed=no
	if [ "$merged" = YES ]; then landed=yes
	else case "$pr" in */merged)
		[ "$pr_head" = "$head" ] && landed=yes ;;
	esac; fi

	# Most recent chat that ran in this worktree. A session started there has
	# its own transcript folder. A session started in the main checkout, or one
	# of its subagents, names the path in its transcript. Match the path followed
	# by a separator or a quote so glint-482 does not match glint-482-r37.
	last="-"; last_ts=0
	pats=()
	while IFS= read -r form; do pats+=(-e "$form/" -e "$form\\\\" -e "$form\""); done < <(path_forms "$wt")
	f=$({ ls "$projects/$(slug "$wt")"/*.jsonl 2>/dev/null
		[ -d "$main_transcripts" ] && grep -rlF --include='*.jsonl' "${pats[@]}" "$main_transcripts" 2>/dev/null
	} | tr '\n' '\0' | xargs -0 stat "${stat_fmt[@]}" 2>/dev/null | sort -rn | head -1)
	if [ -n "$f" ]; then last_ts=$(echo "$f" | awk '{print $1}')
		last=$(fmt_day "$last_ts" 2>/dev/null); fi
	recent=$([ "$last_ts" -gt 0 ] 2>/dev/null && [ $(( (now - last_ts) / 86400 )) -le 4 ] && echo yes || echo no)

	case "$dirty" in wip:*) bucket=hold-wip ;; *)
		case "$pr" in */open|*/draft) bucket=hold-open-pr ;; *)
			if [ "$recent" = yes ]; then bucket=verify-recent-chat
			# Untracked scratch, ignored files, .empstack/ files, submodule commits and what
			# a stopped rebase holds go with the worktree, so only a clean one is safe.
			# Git refuses to remove a locked worktree, and an unreadable one is not known
			# to be clean.
			elif [ "$dirty" = clean ] && [ "$landed" = yes ] && [ "$locked" = - ]; then bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$merged" "$dirty" "$remote" "$pr" "$last" "$bucket" "${note:--}" "$wt"
done | sort -t$'\t' -k1,1 -rh

rm -f "$prs"
