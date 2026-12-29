# Sourced before each Bash command: the SessionStart command in hooks.json adds it to CLAUDE_ENV_FILE.
# A test run into a pipe writes its whole output to a file, which is printed as it grows, so
# a `| head`, `| tail` or `| grep` after it cuts only what is shown: the run is
# not killed by the closed pipe, the file keeps everything, and the real exit
# code is saved for the PostToolUse check (lib/test-runs.mjs) to report.
# With no pipe nothing is cut, and the run prints as it goes: only its exit code is kept, which `npm test > log; tail log` hides.

# The size the session set for itself (compaction.ts) stays its own: what this shell starts, such as `claude -p`, gets the one from before.
if [ -n "${EMPSTACK_AUTOCOMPACT_START-}" ]; then
  if [ "$EMPSTACK_AUTOCOMPACT_START" = unset ]; then unset CLAUDE_CODE_AUTO_COMPACT_WINDOW; else export CLAUDE_CODE_AUTO_COMPACT_WINDOW="$EMPSTACK_AUTOCOMPACT_START"; fi
  unset EMPSTACK_AUTOCOMPACT_START EMPSTACK_AUTOCOMPACT_BASE
fi

# Prints a run's file, on fd 3, as it grows: each `cat` goes on where the last one stopped. The run's exit code comes on stdin when it is over.
__empstack_follow() (
  # Its trace would come into the output each second. A subshell, as zsh runs the last part of a pipe in the shell itself.
  { set +x; } 2>/dev/null
  while :; do
    __es_rc=
    __es_left=0
    __es_then=${SECONDS-}
    IFS= \read -r -t 1 __es_rc 2>/dev/null || __es_left=$?
    __es_now=${SECONDS-}
    # Not a second went by: the run is over, or this shell (dash) has no `read -t` and prints at the end. zsh may count parts of one.
    if [ "$__es_left" -le 128 ] && [ "${__es_now%%.*}" = "${__es_then%%.*}" ] || [ -n "$__es_rc" ]; then break; fi
    # A closed pipe: nobody reads on, but the run goes on to its end.
    command cat <&3 2>/dev/null || break
  done
  # A `read` would end after the person's TMOUT.
  [ -n "$__es_rc" ] || __es_rc=$(command cat)
  command cat <&3 2>/dev/null || :
  exit "${__es_rc:-143}"
)

__empstack_test() {
  __es_d=$EMPSTACK_TEST_RUNS/${CLAUDE_CODE_SESSION_ID:-shared}
  # A process costs 20 to 60 ms in Git Bash, so what the shell can do itself it does. A shell with no BASHPID could name two runs side by side alike.
  __es_f=$__es_d/run-${BASHPID-}-${RANDOM-}${RANDOM-}
  { [ -n "$EMPSTACK_TEST_RUNS" ] && { [ -d "$__es_d" ] || (umask 077 && mkdir -p "$__es_d"); } && if [ -n "${BASHPID-}" ] && [ ! -e "$__es_f" ]; then printf '' >"$__es_f"; else __es_f=$(mktemp "$__es_d/run-XXXXXX"); fi; } 2>/dev/null || { command "$@"; return; }
  # The command this shell runs, for the check to tell parallel agents apart by.
  case $__es_call in *?*)
    # Git Bash's own name for the folder (`/tmp/x`) is not the one the hook is given, which `pwd -W` prints.
    case ${MSYSTEM:+${BASHPID:+git-bash}}$__es_cwd in
      git-bash/[a-z]/*) __es_w=${__es_cwd#/?/}; __es_l=${__es_cwd%"/$__es_w"}; __es_l=${__es_l#/}; eval '__es_w=${__es_l^}:/$__es_w' ;;
      *) __es_w=$({ cd "$__es_cwd" && pwd -W; } 2>/dev/null) || __es_w=$__es_cwd ;;
    esac
    printf '%s\n' "$$ $__es_w" "$__es_call" >"$__es_f.call" ;;
  esac
  printf '%s\n' "$*" >"$__es_f.cmd"
  # Under `set -e` a bare failing line would end the shell before the output is printed; `>|` writes under noclobber too.
  __es_rc=0
  if [ ! -p /dev/stdout ]; then
    command "$@" || __es_rc=$?
    printf '%s\n' "$__es_rc" >"$__es_f.rc"
    return "$__es_rc"
  fi
  __es_both=
  if [ /dev/stdout -ef /dev/stderr ]; then __es_both=1; fi
  {
    if [ -n "$__es_both" ]; then command "$@" >|"$__es_f" 2>&1 || __es_rc=$?; else command "$@" >|"$__es_f" || __es_rc=$?; fi
    { set +x; } 2>/dev/null
    printf '%s\n' "$__es_rc" >"$__es_f.rc"
    printf '%s\n' "$__es_rc"
  } | __empstack_follow 3<"$__es_f" || __es_rc=$?
  return "$__es_rc"
}

__empstack_is_test() {
  __es_p=$1
  shift
  # A watch run never ends, so it has no result to keep.
  for __es_a in "$@"; do
    case $__es_a in --watch | --watch=true | --watchAll | --watchAll=true | test:watch | test:watch:* | test:*:watch) return 1 ;; esac
  done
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
      case ${1-} in
        test | t) return 0 ;;
        run | run-script) case ${2-} in test | test:*) return 0 ;; esac ;;
      esac
      return 1 ;;
    npx | bunx) case ${1-} in vitest | jest) return 0 ;; esac; return 1 ;;
    bun | go | cargo) [ "${1-}" = test ] ;;
    *) return 1 ;;
  esac
}

__empstack_wrap() {
  if __empstack_is_test "$@"; then __empstack_test "$@"; else command "$@"; fi
}

__empstack_from() {
  shift "$1"
  __empstack_is_test "$@"
}

# `timeout [-s SIG] [-k T] 120 <runner> ...`: the program is the first word after the options, their values and the duration.
__empstack_timeout() {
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

# A look-up of a name finds the program behind a runner's function: `$(command -v pytest)` is its path.
__empstack_look() (
  eval "unset -f $__es_ours"
  "$@"
)

__es_cwd=$PWD

# A function in place of a program changes more than its output: `kill $!` ends the shell around it and leaves the
# server. So a command that sends no test run to a pipe or a file, or that ends what
# it started, gets none. A shell that does not tell its command (sh) gets them all.
__empstack_begin() {
  case $1 in
    *'$!'*) return 0 ;;
    # A `kill` as a word ends what the command started only where it started something: an `&` that is no `&&`, `>&` or `&>`.
    *[!\&\>]\&[!\&\>]* | *[!\&\>]\&) case " $1 " in *[!A-Za-z0-9_./-]kill[!A-Za-z0-9_./=-]* | *[!A-Za-z0-9_./-]pkill[!A-Za-z0-9_./=-]* | *killall* | *taskkill*) return 0 ;; esac ;;
  esac
  __es_look=
  case " $1" in *'command -'[vV]* | *[!A-Za-z0-9_./-]type\ * | *[!A-Za-z0-9_./-]hash\ [!-]* | *[!A-Za-z0-9_./-]which\ * | *[!A-Za-z0-9_./-]whence\ *) __es_look=1 ;; esac
  case $1 in
    '') ;;
    *'|'* | *'$('* | *'`'*) ;;
    # With a file alone, a command that looks a name up finds the real program, and one that reads `$?` tells the result itself.
    *'>'[!\&]*) case $__es_look$1 in 1* | *'$?'*) return 0 ;; esac ;;
    *) return 0 ;;
  esac
  case $1 in '' | *test* | *spec* | *jest* | *' t '*) ;; *) return 0 ;; esac

  # Which of the names are installed, kept for this PATH: looking for one that is not took 90 ms of each command
  # on Windows. The SessionStart command drops the list, so a session sees what was installed before it.
  __es_file=$EMPSTACK_TEST_RUNS/programs
  __es_path=
  __es_have=
  # zsh reports a missing file past a 2>/dev/null of the same command, so that one stands outside.
  { { IFS= read -r __es_path && IFS= read -r __es_have; } <"$__es_file"; } 2>/dev/null
  if [ "$__es_path" != "$PATH" ] || [ -z "$__es_have" ]; then
    __es_have=' '
    for __es_p in node pytest python python3 py npm pnpm yarn npx bunx bun go cargo timeout; do
      if command -v "$__es_p" >/dev/null 2>&1; then __es_have="$__es_have$__es_p "; fi
    done
    { [ -d "$EMPSTACK_TEST_RUNS" ] || mkdir -p "$EMPSTACK_TEST_RUNS"; printf '%s\n' "$PATH" "$__es_have" >"$__es_file"; } 2>/dev/null
  fi

  # A name that is not installed gets no function, or `command -v` would find it. A command that sets up an environment, such
  # as a venv, may bring the runners it names, unless it looks for them first. One the person's profile made a function or an alias stays theirs.
  __es_env=
  case $__es_look$1 in
    1*) ;;
    *activate* | *PATH=* | *'source '* | *'. '* | *nvm* | *fnm* | *mise* | *asdf* | *conda* | *direnv*) __es_env=" $1 " ;;
  esac
  __es_ours=
  for __es_p in node pytest python python3 py npm pnpm yarn npx bunx bun go cargo timeout; do
    case $__es_have in *" $__es_p "*) ;; *) case $__es_env in *[!A-Za-z0-9_./-]"$__es_p"[!A-Za-z0-9_./=-]*) ;; *) continue ;; esac ;; esac
    if typeset -f "$__es_p" >/dev/null 2>&1 || alias "$__es_p" >/dev/null 2>&1; then continue; fi
    __es_ours="$__es_ours $__es_p"
    case $__es_p in
      timeout) eval 'timeout() { __empstack_timeout "$@"; }' ;;
      *) eval "$__es_p() { __empstack_wrap $__es_p \"\$@\"; }" ;;
    esac
  done
  if [ -z "$__es_look" ] || [ -z "$__es_ours" ]; then return 0; fi
  # Those of the look-ups that the shell answers itself. bash's `which` is a program and sees no function.
  for __es_p in command type ${ZSH_VERSION:+which} ${ZSH_VERSION:+whence}; do
    if typeset -f "$__es_p" >/dev/null 2>&1 || alias "$__es_p" >/dev/null 2>&1; then continue; fi
    # A function would keep to itself what these set or declare.
    case $__es_p:$1 in command:*'command . '* | command:*'command source '* | command:*'command set '* | command:*'command declare '* | command:*'command typeset '* | command:*'command local '*) continue ;; esac
    __es_ours="$__es_ours $__es_p"
    case $__es_p in
      command) eval 'command() { case ${1-} in -[vV]) __empstack_look command "$@" ;; *) builtin command "$@" ;; esac; }' ;;
      *) eval "$__es_p() { __empstack_look $__es_p \"\$@\"; }" ;;
    esac
  done
}

# Claude Code hands its shell the command as `... { eval '<command>' < /dev/null; } ...`. A bash it started ahead of time
# reads that line as it runs, so there the command shows only when its turn comes, to a DEBUG trap, which then goes.
__es_call=
__es_c=${BASH_EXECUTION_STRING-${ZSH_EXECUTION_STRING-}}
case $__es_c in
  *"eval '"*) __es_call=${__es_c#*"eval '"}; __empstack_begin "${__es_call%"' < /dev/null"*}" ;;
  *'$__claude_line'*) trap 'case $BASH_COMMAND in "eval '"'"'"*) trap - DEBUG; __es_call=${BASH_COMMAND#*"eval '"'"'"}; __empstack_begin "${__es_call%"'"'"' < /dev/null"*}" ;; esac' DEBUG ;;
  *) __empstack_begin "$__es_c" ;;
esac
:
