#!/usr/bin/env bash
# test-prove-change.sh — the helpers and the flow of writing-prove-change's workflow.
#
# Wraps test-prove-change.js (same directory), which runs the workflow script with stub
# agents and asserts its argument checks, the decision rule, the limiter and the outcome
# counts. Picked up automatically by tests/run-all.sh.
#
# Exit codes:
#   0 — all assertions passed
#   1 — one or more assertions failed (or node is unavailable)

set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
NODE_SCRIPT="$REPO_ROOT/tests/instruction-writing/script-tests/test-prove-change.js"

if ! command -v node >/dev/null 2>&1; then
  printf 'FAIL: node is required to test prove-change.js but was not found on PATH\n' >&2
  exit 1
fi

if [[ ! -f "$NODE_SCRIPT" ]]; then
  printf 'FAIL: test-prove-change.js not found at %s\n' "$NODE_SCRIPT"
  exit 1
fi

exec node "$NODE_SCRIPT"
