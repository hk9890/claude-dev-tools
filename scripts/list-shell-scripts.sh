#!/usr/bin/env bash
# list-shell-scripts.sh — the tracked-file set `mise run lint` and the CI `shellcheck`
# job both check. Shared here so the two cannot drift apart (TESTING.md states that
# the job mirrors the gate).
#
# Every tracked *.sh, plus any repo-level scripts/, plugin libexec/ or skill scripts/
# file without that extension whose shebang names a POSIX-family shell. A plain `*.sh` glob misses the
# latter: a bash script named as the command it is, the way a libexec/ command is
# named.
set -uo pipefail

git ls-files '*.sh'

git ls-files 'scripts/*' 'plugins/*/libexec/*' 'plugins/*/skills/*/scripts/*' | while IFS= read -r f; do
  [[ "$f" != *.sh ]] || continue
  if grep -qE '^#!.*/(env[[:space:]]+)?(bash|sh|dash|ksh|zsh)$' < <(head -n1 "$f"); then
    printf '%s\n' "$f"
  fi
done
