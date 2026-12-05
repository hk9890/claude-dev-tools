#!/usr/bin/env bash
# test-prompt-audit.sh — scripts/prompt-audit.sh against a fake `claude` on PATH, in a
# throwaway repository: what each session is started with, where its report goes, and the
# exit status when a path is missing or a session fails. No real session starts.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/scripts/prompt-audit.sh"
[[ -f "$SCRIPT" ]] || { printf 'FAIL: %s not found\n' "$SCRIPT" >&2; exit 1; }

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

FIXTURE="$(mktemp -d)"
trap 'rm -rf "$FIXTURE"' EXIT
mkdir -p "$FIXTURE/repo/plugins/demo/skills/one" "$FIXTURE/repo/plugins/demo/skills/two" "$FIXTURE/bin"
touch "$FIXTURE/repo/plugins/demo/skills/one/SKILL.md" "$FIXTURE/repo/plugins/demo/skills/two/SKILL.md"
git -C "$FIXTURE/repo" init -q

# The fake claude prints its arguments, one per line, as the report. It fails on a
# prompt that names "two" where FAKE_FAIL_TWO is set.
cat >"$FIXTURE/bin/claude" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@"
[[ -n "${FAKE_FAIL_TWO:-}" && "$2" == *two* ]] && exit 3
exit 0
EOF
chmod +x "$FIXTURE/bin/claude"
export PATH="$FIXTURE/bin:$PATH"

run() { (cd "$FIXTURE/repo" && bash "$SCRIPT" "$@"); }

out="$FIXTURE/out"
if run --model test-model --out "$out" plugins/demo/skills/one plugins/demo/skills/two/ >/dev/null 2>&1; then
  ok "two paths exit 0"
else
  fail "two paths: expected exit 0"
fi

report="$out/plugins__demo__skills__one.md"
if [[ -f "$report" && -f "$out/plugins__demo__skills__two.md" ]]; then
  ok "one report per path, named with / as __, a trailing / dropped"
else
  fail "reports missing: $(ls "$out" 2>&1)"
fi

args="$(cat "$report" 2>/dev/null)"
grep -qxF "/doctor prompt-audit plugins/demo/skills/one" <<<"$args" \
  && ok "the session runs /doctor prompt-audit on the path" \
  || fail "prompt: got $args"
grep -A1 -xF -- "--model" <<<"$args" | grep -qxF "test-model" \
  && ok "--model is passed on" \
  || fail "--model not passed on: $args"
grep -A1 -xF -- "--disallowedTools" <<<"$args" | grep -q "Edit" \
  && ok "Edit is disallowed" \
  || fail "Edit not disallowed: $args"
grep -A1 -xF -- "--permission-mode" <<<"$args" | grep -qxF "default" \
  && ok "the permission mode is default, whatever the user's settings say" \
  || fail "permission mode not pinned: $args"

run --out "$out" plugins/demo/skills/missing >/dev/null 2>&1
rc=$?
[[ $rc -eq 2 ]] && ok "a missing path exits 2" || fail "missing path: expected exit 2, got $rc"

FAKE_FAIL_TWO=1 run --out "$FIXTURE/out2" plugins/demo/skills/one plugins/demo/skills/two >/dev/null 2>&1
rc=$?
if [[ $rc -eq 1 && -f "$FIXTURE/out2/plugins__demo__skills__one.md" ]]; then
  ok "a failed session exits 1 and the other reports remain"
else
  fail "failed session: expected exit 1 with the other report, got $rc"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
