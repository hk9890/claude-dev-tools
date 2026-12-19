#!/usr/bin/env bash
# tui-dev-tt runs a stub tui-test with an allow-listed environment and a home of the Claude
# session's own, refuses the calls that reach other sessions or type a key name as text, and
# wraps the program of a run in bubblewrap.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/tui-dev/skills/tui-drive/scripts/tui-dev-tt.sh"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<< "$haystack"; then ok "$label"; else
    fail "$label — expected to contain $(printf '%q' "$needle")"; fi
}
assert_not_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<< "$haystack"; then fail "$label — expected no $(printf '%q' "$needle")"; else ok "$label"; fi
}

[[ "$(uname -s)" == Linux ]] || { echo "SKIP: tui-dev-tt runs on Linux only"; exit 77; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin" "$WORK/cache" "$WORK/data"

# A stub tui-test that prints its environment and its arguments, one per line.
cat > "$WORK/bin/tui-test" <<'STUB'
#!/usr/bin/env bash
env | sed 's/^/ENV: /'
for arg in "$@"; do printf 'ARG: %s\n' "$arg"; done
STUB
chmod +x "$WORK/bin/tui-test"

run_script() {
  local script="$1"
  shift
  env -i HOME="$WORK/home" PATH="$WORK/bin:/usr/bin:/bin" XDG_CACHE_HOME="$WORK/cache" \
    CLAUDE_CODE_SESSION_ID=s1 KITTY_LISTEN_ON=unix:/run/user/1/kitty DISPLAY=:0 \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1/bus MISE_GITHUB_TOKEN=secret \
    bash "$script" "$@" 2>&1
}
run() { run_script "$SCRIPT" "$@"; }
mkdir -p "$WORK/home"

out=$(run --session claude-s1 text)
assert_contains "runs tui-test with the arguments" "ARG: text" "$out"
assert_contains "gives tui-test a home of the session's own" "ENV: TUI_TEST_HOME=$WORK/cache/tui-dev/s1/tt" "$out"
assert_contains "points the runtime dir at the session's state" "ENV: XDG_RUNTIME_DIR=$WORK/cache/tui-dev/s1/run" "$out"
assert_contains "sets TERM" "ENV: TERM=xterm-256color" "$out"
assert_contains "points the data dir at the session's home" "ENV: XDG_DATA_HOME=$WORK/cache/tui-dev/s1/home/.local/share" "$out"
assert_not_contains "drops KITTY_LISTEN_ON" "KITTY_LISTEN_ON" "$out"
assert_not_contains "drops DISPLAY" "ENV: DISPLAY" "$out"
assert_not_contains "drops the session bus" "DBUS_SESSION_BUS_ADDRESS" "$out"
assert_not_contains "drops tokens" "MISE_GITHUB_TOKEN" "$out"
assert_not_contains "drops the Claude session id" "CLAUDE_CODE_SESSION_ID" "$out"

out=$(run --session claude-s1 key press Alt+Space ctrl+c PageDown F5 a)
assert_contains "passes known keys" "ARG: PageDown" "$out"
assert_contains "refuses a key name tui-test would type" "unknown key 'page_down'" "$(run --session claude-s1 key press page_down)"
assert_contains "refuses an unknown modifier" "unknown modifier 'Cmd'" "$(run --session claude-s1 key press Cmd+a)"
assert_contains "passes a plus key" "ARG: +" "$(run --session claude-s1 key press +)"
assert_contains "reads the session after the action as a value" "ARG: enter" "$(run key press --session claude-s1 enter)"

assert_contains "refuses --all" "--all reaches the sessions of other agents" "$(run close --all)"
assert_contains "passes --all to the program after --" "ARG: --all" "$(run --no-sandbox --session claude-s1 run -- ./app --all)"
assert_contains "refuses a writable dir that does not exist" "--writable names no directory" "$(run --writable "$WORK/none" --session claude-s1 text)"
assert_contains "takes --writable=DIR" "ARG: text" "$(run --writable="$WORK/data" --session claude-s1 text)"
assert_contains "refuses skill --add" "writes into the project" "$(run skill --add)"
assert_contains "refuses monitor" "monitor prints the app's raw output" "$(run --session claude-s1 monitor)"
assert_contains "reads an option value named like a key action as a value" "ARG: enter" "$(run --session up key --operation-name press press enter)"
assert_contains "refuses tape" "tape runs a shell outside the sandbox" "$(run --session claude-s1 tape run x.tape)"
assert_contains "reads --context-file before the subcommand as a value" "ARG: packed-screen" "$(run --context-file "$WORK/ctx.json" --session claude-s1 packed-screen)"
assert_contains "reads --operation-name after the key action as a value" "ARG: enter" "$(run --session claude-s1 key press --operation-name submit-form enter)"

out=$(run --no-sandbox --session claude-s1 run -- ./app --flag)
assert_contains "runs the program unwrapped with --no-sandbox" "ARG: ./app" "$out"
assert_not_contains "uses no bubblewrap with --no-sandbox" "bwrap" "$out"
assert_contains "drops TUI_TEST_HOME for the program with --no-sandbox" "ARG: unset TUI_TEST_HOME" "$out"
assert_contains "keeps a NAME=VALUE program word a program with --no-sandbox" "ARG: A=1" "$(run --no-sandbox --session claude-s1 run -- A=1 ./app)"
assert_contains "passes run --help" "ARG: --help" "$(run --no-sandbox --session claude-s1 run --help)"
assert_contains "refuses a --no-sandbox run with no program" "run needs -- <program>" "$(run --no-sandbox --session claude-s1 run ./app)"

out=$(run --writable "$WORK/data" --session claude-s1 run --cols 80 -- ./app --flag)
if /usr/bin/bwrap --ro-bind / / true 2>/dev/null; then
  assert_contains "wraps the program in bubblewrap" "ARG: /usr/bin/bwrap" "$out"
  assert_contains "keeps the program after the sandbox" "ARG: ./app" "$out"
  assert_contains "binds a writable dir" "ARG: $WORK/data" "$out"
  assert_contains "cuts the network by default" "ARG: --unshare-net" "$out"
  assert_contains "empties /run" "ARG: /run" "$out"
  assert_not_contains "keeps the network with --network" "--unshare-net" "$(run --network --session claude-s1 run -- ./app)"
  assert_contains "sandboxes tui-test's shorthand run, a bare --" "ARG: /usr/bin/bwrap" "$(run --session claude-s1 -- ./app)"
  assert_contains "refuses a word that names no subcommand" "'value' is no tui-test subcommand" "$(run --session claude-s1 --other value run -- ./app)"
  assert_not_contains "leaves -- after another subcommand to it" "bwrap" "$(run --session claude-s1 key press -- x)"
  assert_contains "types run and open as text" "ARG: open" "$(run --session claude-s1 type open)"
  assert_contains "hides every session's tui-test home" "ARG: $WORK/cache/tui-dev" "$out"
  assert_contains "drops TUI_TEST_HOME for the program" "ARG: --unsetenv" "$out"
  assert_contains "refuses open under the sandbox" "open starts a program this wrapper cannot sandbox" "$(run --session claude-s1 open)"
  assert_contains "refuses a run with no program" "run needs -- <program>" "$(run --session claude-s1 run ./app)"
else
  assert_contains "stops where bubblewrap does not run" "STOP: bubblewrap" "$out"
fi

# The name lookups come back under --network only. A copy of the wrapper takes a stub bubblewrap,
# so these checks run where bubblewrap does not.
printf '#!/bin/sh\n' > "$WORK/bin/bwrap"
chmod +x "$WORK/bin/bwrap"
sed "s|/usr/bin/bwrap|$WORK/bin/bwrap|g" "$SCRIPT" > "$WORK/tt-stub-bwrap.sh"
out=$(run_script "$WORK/tt-stub-bwrap.sh" --network --session claude-s1 run -- ./app)
assert_contains "binds avahi's socket with --network" "ARG: /run/avahi-daemon/socket" "$out"
assert_contains "binds the lookup paths only where they exist" "ARG: --ro-bind-try" "$out"
out=$(run_script "$WORK/tt-stub-bwrap.sh" --session claude-s1 run -- ./app)
assert_contains "builds the sandbox without --network" "ARG: --unshare-net" "$out"
assert_not_contains "binds no avahi socket without --network" "ARG: /run/avahi-daemon/socket" "$out"
home_of() { grep -A2 -x 'ARG: --setenv' <<< "$1" | sed -n 3p; }
assert_contains "gives the sandbox the session's home" "ARG: $WORK/cache/tui-dev/s1/home" "$(home_of "$out")"
mkdir -p "$WORK/data/fake-home" "$WORK/outside-home"
out=$(run_script "$WORK/tt-stub-bwrap.sh" --writable "$WORK/data" --session claude-s1 run --env HOME="$WORK/data/fake-home" -- ./app)
assert_contains "takes --env HOME as the sandbox home" "ARG: $WORK/data/fake-home" "$(home_of "$out")"
out=$(run_script "$WORK/tt-stub-bwrap.sh" --writable "$WORK/data" --session claude-s1 run --env=HOME="$WORK/data/fake-home" -- ./app)
assert_contains "takes --env=HOME= as the sandbox home" "ARG: $WORK/data/fake-home" "$(home_of "$out")"
assert_contains "refuses an --env HOME that names no directory" "--env HOME names no directory" "$(run_script "$WORK/tt-stub-bwrap.sh" --session claude-s1 run --env HOME="$WORK/none" -- ./app)"
assert_contains "refuses an --env HOME outside the writable dirs" "--env HOME must lie in a --writable directory" "$(run_script "$WORK/tt-stub-bwrap.sh" --writable "$WORK/data" --session claude-s1 run --env HOME="$WORK/outside-home" -- ./app)"
assert_contains "refuses a relative --env HOME" "--env HOME needs an absolute path" "$(run_script "$WORK/tt-stub-bwrap.sh" --session claude-s1 run --env HOME=rel -- ./app)"
assert_contains "leaves other --env values to tui-test" "ARG: FOO=bar" "$(run_script "$WORK/tt-stub-bwrap.sh" --session claude-s1 run --env FOO=bar -- ./app)"

assert_contains "stops without a session id" "STOP: CLAUDE_CODE_SESSION_ID" \
  "$(env -i HOME="$WORK/home" PATH="$WORK/bin:/usr/bin:/bin" bash "$SCRIPT" text 2>&1)"
assert_contains "stops without tui-test" "STOP: tui-test is not on PATH" \
  "$(env -i HOME="$WORK/home" PATH=/usr/bin:/bin CLAUDE_CODE_SESSION_ID=s1 bash "$SCRIPT" text 2>&1)"

echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
