#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, merge
# state, uncommitted work, remote/PR state, and the most recent chat that
# operated in it. Emits a table sorted by size with a suggested bucket. Never
# deletes anything; deletion stays a human-gated step in the playbook.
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

# Main worktree is the first entry; everything else is a candidate. A path can
# hold spaces, so take the whole line after "worktree ".
worktrees() { git worktree list --porcelain | sed -n 's/^worktree //p'; }
main_wt=$(worktrees | head -1)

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
# lines with a lowercase state, the head commit empty when the CLI gives none.
# Origin when its CLI can read this repo's PRs, otherwise gh.
# Empty when neither can. node reads the JSON, since Git for Windows has no jq.
pr_lines() { node -e '
const [head, state, oid] = process.argv.slice(1);
let list = [];
try { list = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch {}
for (const p of Array.isArray(list) ? list : [])
	process.stdout.write(`${p[head]}\t#${p.number}/${String(p[state]).toLowerCase()}\t${(oid && p[oid]) || ""}\n`);' "$@"; }
prs=$(mktemp)
if command -v origin >/dev/null 2>&1 \
	&& raw=$(origin pr list --author "@me" --state all --limit 1000 \
		--json number,status,headRef 2>/dev/null); then
	printf '%s' "$raw" | pr_lines headRef status > "$prs"
elif raw=$(gh pr list --author "@me" --state all --limit 1000 \
	--json number,state,headRefName,headRefOid 2>/dev/null); then
	printf '%s' "$raw" | pr_lines headRefName state headRefOid > "$prs"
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
projects="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects"
main_transcripts="$projects/$(slug "$main_wt")"
now=$(date +%s)

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE\n"

worktrees | while read -r wt; do
	[ "$wt" = "$main_wt" ] && continue

	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
	head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	age=$([ "$head_ts" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	# merge-base catches fast-forward and rebase merges; a squash merge is
	# judged by its PR below.
	git merge-base --is-ancestor "$head" "$base" 2>/dev/null && merged=YES || merged=no

	# Distinguish real WIP (tracked edits) from disposable untracked scratch.
	porcelain=$(git -C "$wt" status --porcelain 2>/dev/null)
	if [ -z "$porcelain" ]; then dirty=clean
	elif printf '%s\n' "$porcelain" | grep -qv '^??'; then
		dirty="wip:$(printf '%s\n' "$porcelain" | grep -cv '^??')"
	else dirty="scratch:$(printf '%s\n' "$porcelain" | grep -c '^??')"; fi
	# git status skips .empstack/, which ignores itself, and removal deletes it.
	kept=$(find "$wt/.empstack" -type f ! -name .gitignore 2>/dev/null | wc -l | tr -d ' ')
	[ "$kept" -gt 0 ] && dirty="$dirty+empstack:$kept"

	branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr=$([ -n "$branch" ] && awk -F'\t' -v b="$branch" '$1 == b { print $2; exit }' "$prs")
	pr_head=$([ -n "$branch" ] && awk -F'\t' -v b="$branch" '$1 == b { print $3; exit }' "$prs")
	[ -z "$pr" ] && pr="-"

	# Removal keeps nothing but what the base or a merged PR already holds. A
	# squash merge leaves HEAD outside the base, so a merged PR counts only when
	# its head commit is this HEAD, or, where the CLI names no head commit, when
	# HEAD is pushed. A closed PR, or a commit after the merge, holds work.
	landed=no
	if [ "$merged" = YES ]; then landed=yes
	else case "$pr" in */merged)
		if [ -n "$pr_head" ]; then [ "$pr_head" = "$head" ] && landed=yes
		else [ "$remote" = pushed ] && landed=yes; fi ;;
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
			# Untracked scratch and .empstack/ files go with the worktree, so only a clean one is safe.
			elif [ "$dirty" = clean ] && [ "$landed" = yes ]; then bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$merged" "$dirty" "$remote" "$pr" "$last" "$bucket" "$wt"
done | sort -t$'\t' -k1,1 -rh

rm -f "$prs"
