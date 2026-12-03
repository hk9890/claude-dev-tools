#!/usr/bin/env bash
# test-list-shell-scripts.sh — pin scripts/list-shell-scripts.sh's coverage against drift.
#
# `mise run lint` and the CI shellcheck job both depend on this list. It must keep
# catching extensionless shell scripts under a plugin's libexec/ without pulling in non-shell
# libexec/ scripts (html-visualization's libexec/server.js, a Node script).
# The fixture case runs against a throwaway repository.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/scripts/list-shell-scripts.sh"

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

[[ -f "$SCRIPT" ]] || { printf 'FAIL: %s not found\n' "$SCRIPT" >&2; exit 1; }

output="$(cd "$REPO_ROOT" && bash "$SCRIPT")"

FIXTURE="$(mktemp -d)"
trap 'rm -rf "$FIXTURE"' EXIT
mkdir -p "$FIXTURE/plugins/demo/libexec"
printf '#!/usr/bin/env bash\necho hi\n' > "$FIXTURE/plugins/demo/libexec/tool"
printf '#!/usr/bin/env node\n' > "$FIXTURE/plugins/demo/libexec/server"
git -C "$FIXTURE" init -q && git -C "$FIXTURE" add -A
fixture_output="$(cd "$FIXTURE" && bash "$SCRIPT")"

if [[ "$fixture_output" == "plugins/demo/libexec/tool" ]]; then
  ok "extensionless bash script under a plugin libexec/ is included, a node one beside it is not"
else
  fail "fixture: expected plugins/demo/libexec/tool alone, got: $fixture_output"
fi

if grep -qF "plugins/html-visualization/libexec/server.js" <<<"$output"; then
  fail "plugins/html-visualization/libexec/server.js (a Node script) should not be included"
else
  ok "non-shell libexec/ script is excluded"
fi

if grep -qF "plugins/web-dev/libexec/web-dev-playwright-guide" <<<"$output"; then
  ok "web-dev's extensionless bash script is included"
else
  fail "plugins/web-dev/libexec/web-dev-playwright-guide missing from the list"
fi

if grep -qF "tests/run-all.sh" <<<"$output"; then
  ok "an ordinary tracked *.sh file is still included"
else
  fail "tests/run-all.sh missing from the list"
fi

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
