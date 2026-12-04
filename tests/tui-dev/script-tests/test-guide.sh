#!/usr/bin/env bash
# tui-dev-guide prints the version and cheatsheet of a stub tui-test, and a STOP line without one.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/tui-dev/skills/tui-drive/scripts/tui-dev-guide.sh"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<< "$haystack"; then ok "$label"; else
    fail "$label — expected to contain $(printf '%q' "$needle")"; fi
}

[[ "$(uname -s)" == Linux ]] || { echo "SKIP: tui-dev-guide runs on Linux only"; exit 77; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
cat > "$WORK/bin/tui-test" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  --version) echo "tui-test 0.1.1" ;;
  usage) echo "SESSION   open [--shell S]" ;;
esac
STUB
chmod +x "$WORK/bin/tui-test"

out=$(PATH="$WORK/bin:/usr/bin:/bin" bash "$SCRIPT" 2>&1)
assert_contains "prints the version" "Installed: tui-test 0.1.1" "$out"
assert_contains "prints the cheatsheet" "SESSION   open [--shell S]" "$out"
assert_contains "names the wrapper" "through the wrapper above" "$out"
assert_contains "prints the wrapper's path" "Wrapper: $REPO_ROOT/plugins/tui-dev/skills/tui-drive/scripts/tui-dev-tt.sh" "$out"
assert_contains "says whether the sandbox runs" "Sandbox: bubblewrap" "$out"

rm "$WORK/bin/tui-test"
assert_contains "a missing tui-test stops" "STOP: tui-test is not on PATH" "$(PATH="$WORK/bin:/usr/bin:/bin" bash "$SCRIPT" 2>&1)"

echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
