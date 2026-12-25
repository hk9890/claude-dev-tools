#!/usr/bin/env bash
# prompt-audit.sh — run Claude Code's built-in `/doctor prompt-audit` on each given path,
# one headless session per path, and keep one report per path.
#
# Usage: scripts/prompt-audit.sh [--model <id>] [--jobs <n>] [--out <dir>] <path>...
#
#   --model  the model that runs the audit and that it audits against (default claude-opus-5-6)
#   --jobs   audits to run at the same time (default 4)
#   --out    the directory for the reports (default: a new temp directory)
#
# Each <path> is a file or directory in the repository, such as plugins/revier/skills/revier.
# The shell expands a glob:
#   scripts/prompt-audit.sh plugins/*/skills/* plugins/*/agents plugins/*/references
#
# Each session costs one full audit: ask the user first. It is told to report only and
# change no file; check `git status` after a run.
# The report of <path> is <out>/<path with / as __>.md, its stderr the same name with .err.
# Check a finding against its source before you act on it: the audit picks between two
# conflicting texts by `git blame`, not by which is true.
#
# To test findings before you apply them, the user runs
#   ./scripts/claude-dev "/instruction-writing:writing-prove-change audit <path>"
# It audits the path itself and A/B-tests the findings the user picks. Each test session
# works in a copy of this repository, so a skill that needs another kind of project, such as
# a TUI app for tui-dev, gets no real test there: judge a `keep` for it by reading.
set -euo pipefail

model="claude-opus-5-6"
jobs=4
out=""

usage() { sed -n '5,25p' "$0" | sed 's/^# \{0,1\}//' >&2; exit "${1:-2}"; }

value_of() {
  [[ $# -ge 2 && "$2" != -* ]] || { echo "$1 needs a value" >&2; usage; }
  printf '%s' "$2"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) model="$(value_of "$@")"; shift 2 ;;
    --jobs)  jobs="$(value_of "$@")"; shift 2 ;;
    --out)   out="$(value_of "$@")"; shift 2 ;;
    -h|--help) usage 0 ;;
    --) shift; break ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) break ;;
  esac
done
[[ $# -gt 0 ]] || usage
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "--jobs must be a positive integer: $jobs" >&2; exit 2; }
command -v claude >/dev/null || { echo "claude is not on PATH" >&2; exit 2; }

repo_root="$(git rev-parse --show-toplevel)"

paths=()
declare -A path_of_report=()
for p in "$@"; do
  [[ -e "$p" ]] || { echo "no such path: $p" >&2; exit 2; }
  rel="$(realpath --relative-to="$repo_root" -- "$p")"
  [[ "$rel" != ".." && "$rel" != ../* && "$rel" != "." ]] || { echo "not a path inside the repository: $p" >&2; exit 2; }
  name="${rel//\//__}"
  if [[ -n "${path_of_report[$name]:-}" ]]; then
    [[ "${path_of_report[$name]}" == "$rel" ]] && continue
    echo "$rel and ${path_of_report[$name]} would write the same report $name.md" >&2; exit 2
  fi
  path_of_report[$name]="$rel"
  paths+=("$rel")
done

if [[ -z "$out" ]]; then
  out="$(mktemp -d "${TMPDIR:-/tmp}/prompt-audit.XXXXXX")"
fi
mkdir -p "$out"
out="$(realpath -- "$out")"
cd "$repo_root"

audit_one() {
  local path="$1" report
  report="$out/${path//\//__}"
  if claude -p "/doctor prompt-audit $path" \
      --model "$model" \
      --permission-mode bypassPermissions \
      --append-system-prompt "Report only: do not create, edit or delete any file, and run no command that changes the repository." \
      --output-format text >"$report.md" 2>"$report.err"; then
    echo "done: $path"
  else
    echo "FAILED (exit $?): $path, see $report.err"
    return 1
  fi
}
export -f audit_one
export model out

echo "auditing ${#paths[@]} path(s) with $model, $jobs at a time; reports in $out"
status=0
printf '%s\0' "${paths[@]}" | xargs -0 -n1 -P "$jobs" bash -c 'audit_one "$1"' _ || status=1
echo "reports in $out"
exit "$status"
