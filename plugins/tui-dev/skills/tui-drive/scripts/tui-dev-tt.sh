#!/usr/bin/env bash
# Runs tui-test so that the app under test cannot reach the user's desktop.
#
#   tui-dev-tt.sh [--writable DIR]... [--network] [--no-sandbox] <tui-test arguments>
#
# Skills call it by its path: tui-dev-guide.sh prints that path.
#
# Always: tui-test runs with an allow-listed environment, and its sessions live in a home of this
# Claude session's own, so the daemon never holds the user's KITTY_*, DISPLAY, WAYLAND_DISPLAY,
# D-Bus or tokens, and no other session's terminal is reachable.
# For `run` and `open`, unless --no-sandbox: the program runs in bubblewrap with / read-only, an
# empty /run and /tmp, the secret directories hidden, its own PTY as the only terminal device, and
# no network. --writable binds a directory read-write, --network keeps the network and the name
# lookups: resolv.conf and avahi's socket, for .local names, come back into the empty /run. An
# --env HOME=DIR of the run is the program's home there.
# For `run` with --no-sandbox: the program runs without TUI_TEST_HOME, the way to this session's daemon.
set -euo pipefail

stop() { echo "STOP: $1" >&2; exit 3; }
refuse() { echo "tui-dev-tt: $1" >&2; exit 2; }

command -v tui-test >/dev/null 2>&1 || stop "tui-test is not on PATH. Ask the user to install it (mise use -g github:microsoft/tui-test, or curl -fsSL https://tui-test.dev/install.sh | sh), and wait."
[ "$(uname -s)" = Linux ] || stop "tui-dev runs on Linux only."
[ -n "${CLAUDE_CODE_SESSION_ID:-}" ] || stop "CLAUDE_CODE_SESSION_ID is not set, so this session has no tui-test home of its own."

# Puts words in front of the program, after the first `--` of the tui-test arguments.
before_program() {
  local rewritten=() separated=0 arg
  for arg in "${args[@]}"; do
    rewritten+=("$arg")
    if [ "$arg" = -- ] && [ "$separated" = 0 ]; then
      rewritten+=("$@")
      separated=1
    fi
  done
  if [ "$separated" = 0 ]; then
    [[ " ${args[*]} " == *" --help "* || " ${args[*]} " == *" -h "* ]] && return
    refuse "run needs -- <program> [args]: this wrapper puts the sandbox or the environment in front of the program"
  fi
  args=("${rewritten[@]}")
}

add_writable() {
  [ -d "$1" ] || refuse "--writable names no directory: '$1'"
  writable+=("$(cd "$1" && pwd -P)")
}

writable=()
network=0
sandbox=1
while [ $# -gt 0 ]; do
  case "$1" in
    --writable) [ $# -ge 2 ] || refuse "--writable needs a directory"; add_writable "$2"; shift 2 ;;
    --writable=*) add_writable "${1#--writable=}"; shift ;;
    --network) network=1; shift ;;
    --no-sandbox) sandbox=0; shift ;;
    *) break ;;
  esac
done

state="${XDG_CACHE_HOME:-$HOME/.cache}/tui-dev/$CLAUDE_CODE_SESSION_ID"
(umask 077 && mkdir -p "$state/tt" "$state/run" "$state/home/.local/share" "$state/config" "$state/cache" "$state/data" "$state/tmux")
# The app's data dir, and under the sandbox its home, is in this scratch directory, where it still sees the user's fonts.
[ -d "$HOME/.local/share/fonts" ] && [ ! -e "$state/home/.local/share/fonts" ] && ln -sfn "$HOME/.local/share/fonts" "$state/home/.local/share/fonts"

# The subcommand is the first word that is not an option or the value of one; a bare `--` there is
# tui-test's shorthand for run. A word that names no subcommand of tui-test 0.1.2 is refused, so an
# option this loop does not know cannot hide a run from the sandbox below.
SUBCOMMANDS=" open run restart close sessions daemon state text screenshot record cells get type submit key mouse scroll resize write signal kill wait expect find click highlight get-recording monitor usage agent-context skill help resolve interrupt packed-screen trace tape "
command=""
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  case "${args[i]}" in
    --session | --failure-artifacts | --failure-artifact-mode | --diagnostic-context | --context-file | --operation-name) i=$((i + 1)) ;;
    --) command=run; break ;;
    -*) ;;
    *) command="${args[i]}"; break ;;
  esac
done
[ -z "$command" ] || [[ "$SUBCOMMANDS" == *" $command "* ]] || refuse "'$command' is no tui-test subcommand, or an option before it takes a value this wrapper does not know"

# The words after `--` are the program's own.
for arg in "$@"; do
  [ "$arg" = -- ] && break
  case "$arg" in
    --all) refuse "--all reaches the sessions of other agents; close your own with --session <name> close" ;;
    --add) refuse "skill --add writes into the project; read the guide with tui-test skill" ;;
  esac
done
case "$command" in
  monitor) refuse "monitor prints the app's raw output into this terminal; read the screen with text, cells or screenshot" ;;
  tape) refuse "tape runs a shell outside the sandbox; drive the app with run and key" ;;
esac

# tui-test types an unknown key name as literal text and still exits 0.
NAMED_KEYS=" up down left right home end pageup pagedown insert delete backspace tab enter space escape esc f1 f2 f3 f4 f5 f6 f7 f8 f9 f10 f11 f12 "
MODIFIERS=" ctrl alt shift super meta hyper "
if [ "$command" = key ]; then
  past_action=0
  skip_value=0
  for arg in "$@"; do
    if [ "$past_action" = 0 ]; then
      case "$arg" in press | down | up | repeat) past_action=1 ;; esac
      continue
    fi
    if [ "$skip_value" = 1 ]; then
      skip_value=0
      continue
    fi
    case "$arg" in
      --session | --failure-artifacts | --failure-artifact-mode | --diagnostic-context | --context-file | --operation-name) skip_value=1; continue ;;
      -*) continue ;;
    esac
    key="${arg##*+}"
    [ -z "$key" ] && key=+
    lower=$(printf '%s' "$key" | tr '[:upper:]' '[:lower:]')
    if [ "${#key}" -ne 1 ] && [[ "$NAMED_KEYS" != *" $lower "* ]]; then
      refuse "unknown key '$key' in '$arg': tui-test would type it as text. Named keys:$NAMED_KEYS"
    fi
    mods="${arg%"$key"}"
    IFS='+' read -r -a parts <<< "$mods"
    for mod in "${parts[@]}"; do
      [ -z "$mod" ] && continue
      lower=$(printf '%s' "$mod" | tr '[:upper:]' '[:lower:]')
      [[ "$MODIFIERS" == *" $lower "* ]] || refuse "unknown modifier '$mod' in '$arg'. Modifiers:$MODIFIERS"
    done
  done
fi

# restart starts the session's last run again, with that run's sandbox.
if [ "$sandbox" = 1 ] && { [ "$command" = run ] || [ "$command" = open ]; }; then
  /usr/bin/bwrap --ro-bind / / true 2>/dev/null || stop "bubblewrap at /usr/bin/bwrap does not run here (missing, or user namespaces denied). Ask the user to install the distro package bubblewrap, or whether to run with --no-sandbox."
  [ "$command" = run ] || refuse "$command starts a program this wrapper cannot sandbox; close the session and start it again with run -- <program>"
  # The tui-test homes of every session hold their daemons' sockets: the app sees none of them,
  # only its own home, runtime, config, cache and state directories.
  bw=(/usr/bin/bwrap --ro-bind / / --proc /proc --tmpfs /run --tmpfs /tmp --tmpfs "${XDG_CACHE_HOME:-$HOME/.cache}/tui-dev")
  for dir in .ssh .gnupg .password-store .tui-test; do
    [ -d "$HOME/$dir" ] && bw+=(--tmpfs "$HOME/$dir")
  done
  for dir in "${writable[@]}"; do bw+=(--bind "$dir" "$dir"); done
  for dir in home run config cache data tmux; do bw+=(--bind "$state/$dir" "$state/$dir"); done
  # bwrap's --setenv wins over tui-test's --env, so it carries the run's --env HOME.
  app_home="$state/home"
  for ((i = 0; i < ${#args[@]}; i++)); do
    [ "${args[i]}" = -- ] && break
    case "${args[i]}" in
      --env) [[ "${args[i + 1]:-}" == HOME=* ]] && app_home="${args[i + 1]#HOME=}" ;;
      --env=HOME=*) app_home="${args[i]#--env=HOME=}" ;;
    esac
  done
  case "$app_home" in /*) ;; *) refuse "--env HOME needs an absolute path: '$app_home'" ;; esac
  app_home_real=$(cd "$app_home" 2>/dev/null && pwd -P) || refuse "--env HOME names no directory: '$app_home'"
  inside=0
  for dir in "$(cd "$state/home" && pwd -P)" ${writable[@]+"${writable[@]}"}; do
    [[ "$app_home_real/" == "$dir/"* ]] && inside=1
  done
  [ "$inside" = 1 ] || refuse "--env HOME must lie in a --writable directory, where the sandbox can write it: '$app_home'"
  bw+=(--setenv HOME "$app_home" --unsetenv TUI_TEST_HOME --unshare-ipc --unshare-pid --die-with-parent)
  if [ "$network" = 1 ]; then
    # /run is empty in the sandbox: resolv.conf often points into it, and nss-mdns resolves .local
    # names only through avahi's socket there. That socket answers lookups and publishes nothing.
    resolv=$(readlink -f /etc/resolv.conf)
    # -try: a restart reuses these arguments, and either path can be gone by then.
    case "$resolv" in /run/*) bw+=(--ro-bind-try "$resolv" "$resolv") ;; esac
    bw+=(--ro-bind-try /run/avahi-daemon/socket /run/avahi-daemon/socket)
  else
    bw+=(--unshare-net)
  fi
  # The PTY's name is known only inside it, so a shim outside bwrap binds that one device in. bwrap
  # mounts in order: / first, then a private /dev, then the PTY and ptmx in an empty /dev/pts.
  # shellcheck disable=SC2016 # the shim's $p, $@ and $(tty) expand in the shim
  shim=(/bin/sh -c 'p=$(tty) || exit 1; b=$1 r=$2 s=$3 d=$4; shift 4; exec "$b" "$r" "$s" "$d" --dev /dev --tmpfs /dev/pts --dev-bind "$p" "$p" --dev-bind /dev/pts/ptmx /dev/pts/ptmx "$@"' tui-dev-shim "${bw[@]}" --)
  before_program "${shim[@]}"
elif [ "$command" = run ]; then
  # shellcheck disable=SC2016 # $@ expands in the shim
  before_program /bin/sh -c 'unset TUI_TEST_HOME; exec "$@"' tui-dev-env
fi

locale=()
while IFS='=' read -r name _; do
  case "$name" in LC_*) locale+=("$name=${!name}") ;; esac
done < <(env)

exec env -i HOME="$HOME" USER="${USER:-}" LOGNAME="${LOGNAME:-}" LANG="${LANG:-C.UTF-8}" ${locale[@]+"${locale[@]}"} \
  PATH="$PATH" TUI_TEST_HOME="$state/tt" XDG_RUNTIME_DIR="$state/run" XDG_CONFIG_HOME="$state/config" \
  XDG_CACHE_HOME="$state/cache" XDG_DATA_HOME="$state/home/.local/share" XDG_STATE_HOME="$state/data" TMUX_TMPDIR="$state/tmux" \
  TERM=xterm-256color COLORTERM=truecolor \
  tui-test "${args[@]}"
