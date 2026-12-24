# Sourced before each Bash command: the SessionStart command in hooks.json adds it to CLAUDE_ENV_FILE.
# A test run writes its whole output to a file and then prints it, so a
# `| head`, `| tail` or `| grep` after it cuts only what is shown: the run is
# not killed by the closed pipe, the file keeps everything, and the real exit
# code is saved for the PostToolUse check (lib/test-runs.mjs) to report.

__empstack_test() {
  __es_d=$EMPSTACK_TEST_RUNS/${CLAUDE_CODE_SESSION_ID:-shared}
  { [ -n "$EMPSTACK_TEST_RUNS" ] && mkdir -p "$__es_d" && __es_f=$(mktemp "$__es_d/run-XXXXXX"); } 2>/dev/null || { command "$@"; return; }
  # The whole command of the Bash call, which tells its runs from those of an agent working at the same time. A plain sh has none.
  [ -n "${BASH_EXECUTION_STRING-}${ZSH_EXECUTION_STRING-}" ] && printf '%s' "${BASH_EXECUTION_STRING-}${ZSH_EXECUTION_STRING-}" >"$__es_f.call"
  printf '%s\n' "$*" >"$__es_f.cmd"
  command "$@" >"$__es_f" 2>&1
  __es_rc=$?
  printf '%s\n' "$__es_rc" >"$__es_f.rc"
  cat "$__es_f" 2>/dev/null
  return "$__es_rc"
}

__empstack_is_test() {
  __es_p=$1
  shift
  case $__es_p in
    pytest) return 0 ;;
    node)
      for __es_a in "$@"; do
        case $__es_a in --test | --test=* | *.test.[cm]js | *.test.js | *.test.ts | *.spec.[cm]js | *.spec.js | *.spec.ts) return 0 ;; esac
      done
      return 1 ;;
    python | python3 | py)
      __es_m=
      for __es_a in "$@"; do
        [ "$__es_m" = -m ] && [ "$__es_a" = pytest ] && return 0
        __es_m=$__es_a
      done
      return 1 ;;
    npm | pnpm | yarn)
      case $1 in
        test | t) return 0 ;;
        run | run-script) case $2 in test | test:*) return 0 ;; esac ;;
      esac
      return 1 ;;
    npx | bunx) case $1 in vitest | jest) return 0 ;; esac; return 1 ;;
    bun | go | cargo) [ "$1" = test ] ;;
    *) return 1 ;;
  esac
}

__empstack_wrap() {
  if __empstack_is_test "$@"; then __empstack_test "$@"; else command "$@"; fi
}

node() { __empstack_wrap node "$@"; }
pytest() { __empstack_wrap pytest "$@"; }
python() { __empstack_wrap python "$@"; }
python3() { __empstack_wrap python3 "$@"; }
py() { __empstack_wrap py "$@"; }
npm() { __empstack_wrap npm "$@"; }
pnpm() { __empstack_wrap pnpm "$@"; }
yarn() { __empstack_wrap yarn "$@"; }
npx() { __empstack_wrap npx "$@"; }
bunx() { __empstack_wrap bunx "$@"; }
bun() { __empstack_wrap bun "$@"; }
go() { __empstack_wrap go "$@"; }
cargo() { __empstack_wrap cargo "$@"; }

__empstack_from() {
  shift "$1"
  __empstack_is_test "$@"
}

# `timeout [-s SIG] [-k T] 120 <runner> ...`: the program is the first word after the options, their values and the duration.
timeout() {
  __es_n=0
  __es_dur=
  __es_skip=
  __es_at=
  for __es_a in "$@"; do
    __es_n=$((__es_n + 1))
    if [ -n "$__es_skip" ]; then __es_skip=; continue; fi
    case $__es_a in
      -s | -k | --signal | --kill-after) __es_skip=1; continue ;;
      -*) continue ;;
    esac
    if [ -n "$__es_dur" ]; then __es_at=$__es_n; break; fi
    __es_dur=1
  done
  if [ -n "$__es_at" ] && __empstack_from "$__es_at" "$@"; then __empstack_test timeout "$@"; else command timeout "$@"; fi
}

# The size the session set for itself (compaction.ts) stays its own: what this shell starts, such as `claude -p`, gets the one from before.
if [ -n "${EMPSTACK_AUTOCOMPACT_START-}" ]; then
  if [ "$EMPSTACK_AUTOCOMPACT_START" = unset ]; then unset CLAUDE_CODE_AUTO_COMPACT_WINDOW; else export CLAUDE_CODE_AUTO_COMPACT_WINDOW="$EMPSTACK_AUTOCOMPACT_START"; fi
  unset EMPSTACK_AUTOCOMPACT_START EMPSTACK_AUTOCOMPACT_BASE
fi
