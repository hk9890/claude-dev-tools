#!/usr/bin/env bash
# list-shell-scripts.sh — the tracked-file set `mise run lint` and the CI `shellcheck`
# job both check. Shared here so the two cannot drift apart (CHANGE-WORKFLOW.md states
# that the job mirrors the gate).
#
# Every tracked *.sh, plus any plugin libexec/ or skill scripts/ file without that
# extension whose shebang names a POSIX-family shell. A plain `*.sh` glob misses the
# latter: a bash script named as the command it is, the way a libexec/ command or a stub
# that stands in for a command is named.
set -uo pipefail

git ls-files '*.sh'

git ls-files 'plugins/*/libexec/*' 'plugins/*/skills/*/scripts/*' | while IFS= read -r f; do
  [[ "$f" != *.sh ]] || continue
  if grep -qE '^#!.*/(env[[:space:]]+)?(bash|sh|dash|ksh|zsh)$' < <(head -n1 "$f"); then
    printf '%s\n' "$f"
  fi
done
