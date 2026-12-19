#!/usr/bin/env bash
# test-doc-sizes.sh — every doc of this repository is within the size limit the doc standard
# gives it. manifest.py holds the limits and measures the files; the docs audit reports a file
# over its limit only when someone runs it, so this suite fails the PR that pushes one over.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
MANIFEST="$REPO_ROOT/plugins/project-review/skills/project-review-docs/scripts/manifest.py"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

# Prints one line per doc of $1 over its limit; a root with no sized doc is a line too, so a
# manifest that stopped reporting sizes cannot pass.
oversized() {
  python3 "$MANIFEST" "$1" | python3 -c "
import json, sys
sized = [f for f in json.load(sys.stdin)['files'] if f.get('size')]
if not sized:
    print('manifest.py reports no doc with a size limit')
for f in sized:
    if f['size']['over']:
        print(f\"{f['path']} has {f['metrics']['bytes']} bytes, over its limit of {f['size']['limit']}\")
" || echo "manifest.py failed on $1"
}

OVER=$(oversized "$REPO_ROOT")
if [[ -z "$OVER" ]]; then ok "every sized doc is within its limit"; else
  fail "$OVER
Cut it by the Economy rule: plugins/instruction-writing/skills/writing-project-docs/references/project-doc-guidelines.md"; fi

FIXTURE=$(mktemp -d)
trap 'rm -rf "$FIXTURE"' EXIT
[[ "$(oversized "$FIXTURE")" == "manifest.py reports no doc with a size limit" ]] \
  && ok "a root with no sized doc fails" || fail "a root with no sized doc fails"
mkdir "$FIXTURE/docs"
head -c 8001 /dev/zero | tr '\0' 'x' > "$FIXTURE/docs/CODING.md"
[[ "$(oversized "$FIXTURE")" == "docs/CODING.md has 8001 bytes, over its limit of 8000" ]] \
  && ok "a doc over its limit is named with its bytes and limit" || fail "a doc over its limit is named with its bytes and limit"

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
