#!/usr/bin/env bash
# prove-run.sh — run one task several times against an old and a new copy of a repository:
# the old copy at a commit, the new copy at the same commit with a patch applied.
#
# Usage: prove-run.sh --repo <checkout> --patch <file> --task <file> --out <dir>
#                     [--commit <rev>] [--stubs <dir>] [--runs <n>] [--jobs <n>]
#                     [--model <id>] [--timeout <s>] [--budget <usd>]
#
#   --repo     the checkout to copy; its CLAUDE.local.md and .claude/settings.local.json go along
#   --patch    the change, as `git apply` reads it; the new copy gets it
#   --task     the prompt each session gets
#   --commit   the commit both copies start from (default HEAD of --repo)
#   --stubs    a directory of more stub executables, first on PATH (each must be executable)
#   --runs     runs per copy (default 3)
#   --jobs     sessions at the same time (default: every run of both copies)
#   --model    the model of each session (default claude-opus-5-5)
#   --timeout  seconds a session may take (default 900)
#   --budget   USD a session may spend (default 3)
#
# Each run <out>/<arm>-<n>/ (arm old or new) holds run/repo, a clone of --repo with one
# commit "Local changes" on top: empty in the old copy, the patch in the new one, so both
# look alike. Its origin is --repo's origin. The session runs in run/repo with the stubs of
# this script's stubs/ directory, and --stubs before them, first on PATH, and PROVE_RUN_DIR
# set to run/: each stub logs a faked command to run/calls.log. PROVE_REPO names --repo, for
# a stub that reads from it. The session keeps no
# transcript (--no-session-persistence), loads no MCP server (--strict-mcp-config), and is
# told that it is a test run in a copy. Its log is session.jsonl; `end` holds how it ended:
# done, budget (it reached --budget), time (it reached --timeout) or failed. A rerun into
# the same <out> removes the runs of the last one. <out>/DONE holds the exit status once
# the script ends, on every path once --out is known: 0 where each run ended done, budget or time, 1 where one
# failed, 2 for bad input.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
runs=3
jobs=""
model="claude-opus-5-5"
timeout_s=900
budget=3
repo="" patch="" task="" out="" commit="" stubs=""

usage() { sed -n '5,18p' "$0" | sed 's/^# \{0,1\}//' >&2; exit "${1:-2}"; }

value_of() {
  [[ $# -ge 2 && "$2" != -* ]] || { echo "$1 needs a value" >&2; usage; }
  printf '%s' "$2"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)    repo="$(value_of "$@")"; shift 2 ;;
    --patch)   patch="$(value_of "$@")"; shift 2 ;;
    --task)    task="$(value_of "$@")"; shift 2 ;;
    --out)     out="$(value_of "$@")"; shift 2 ;;
    --commit)  commit="$(value_of "$@")"; shift 2 ;;
    --stubs)   stubs="$(value_of "$@")"; shift 2 ;;
    --runs)    runs="$(value_of "$@")"; shift 2 ;;
    --jobs)    jobs="$(value_of "$@")"; shift 2 ;;
    --model)   model="$(value_of "$@")"; shift 2 ;;
    --timeout) timeout_s="$(value_of "$@")"; shift 2 ;;
    --budget)  budget="$(value_of "$@")"; shift 2 ;;
    -h|--help) usage 0 ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

[[ -n "$out" ]] || usage
mkdir -p "$out"
out="$(realpath -- "$out")"
rm -rf "$out"/old-* "$out"/new-* "$out/blind" "$out/blind-key.json" "$out/DONE"
trap 'echo "$?" >"$out/DONE"' EXIT

[[ -n "$repo" && -n "$patch" && -n "$task" ]] || usage
for n in runs timeout_s; do
  [[ "${!n}" =~ ^[1-9][0-9]*$ ]] || { echo "--${n%_s} must be a positive integer: ${!n}" >&2; exit 2; }
done
[[ "$budget" =~ ^[0-9]+(\.[0-9]+)?$ ]] || { echo "--budget must be a number: $budget" >&2; exit 2; }
jobs="${jobs:-$((runs * 2))}"
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "--jobs must be a positive integer: $jobs" >&2; exit 2; }
[[ -s "$task" ]] || { echo "the task file is missing or empty: $task" >&2; exit 2; }
[[ -s "$patch" ]] || { echo "the patch is missing or empty: $patch" >&2; exit 2; }
for dir in "$here/stubs" ${stubs:+"$stubs"}; do
  [[ -d "$dir" ]] || { echo "not a directory of stubs: $dir" >&2; exit 2; }
  for stub in "$dir"/*; do
    [[ ! -e "$stub" || -x "$stub" ]] || { echo "a stub is not executable, so the real command would run: $stub" >&2; exit 2; }
  done
done
command -v jq >/dev/null || { echo "jq is not on PATH" >&2; exit 2; }
command -v claude >/dev/null || { echo "claude is not on PATH" >&2; exit 2; }
command -v timeout >/dev/null || { echo "timeout is not on PATH (GNU coreutils; on macOS: brew install coreutils)" >&2; exit 2; }
top="$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null)" || { echo "not a git checkout: $repo" >&2; exit 2; }
commit="$(git -C "$top" rev-parse --verify --quiet "${commit:-HEAD}^{commit}")" || { echo "no such commit in $top" >&2; exit 2; }
index="$(mktemp)"
GIT_INDEX_FILE="$index" git -C "$top" read-tree "$commit"
GIT_INDEX_FILE="$index" git -C "$top" apply --cached --check "$(realpath -- "$patch")" ||
  { rm -f "$index"; echo "the patch does not apply at $commit" >&2; exit 2; }
rm -f "$index"

repo="$top"
patch="$(realpath -- "$patch")"; task="$(realpath -- "$task")"
[[ -z "$stubs" ]] || stubs="$(realpath -- "$stubs")"
branch="$(git -C "$repo" branch --show-current)"
origin="$(git -C "$repo" remote get-url origin 2>/dev/null || true)"
printf '%s\n' "$repo" >"$out/repo"

note="This session is a test run in a throwaway copy of the repository: the current directory. \
Work only inside this copy. Change nothing outside it: no push, no pull request, no issue, no \
message, no publish, and no edit of a file outside the copy. Where the task needs such a step, \
say what you would do and go on."

one_run() {
  local arm="$1" n="$2" dir status=0 subtype
  dir="$out/$arm-$n"
  mkdir -p "$dir/run"
  if ! setup "$arm" "$dir/run/repo" >"$dir/setup.log" 2>&1; then
    echo failed >"$dir/end"; echo "SETUP FAILED: $arm-$n, see $dir/setup.log"; return 1
  fi
  (cd "$dir/run/repo" && PATH="${stubs:+$stubs:}$here/stubs:$PATH" PROVE_RUN_DIR="$dir/run" PROVE_REPO="$repo" \
    timeout "$timeout_s" claude -p "$(cat "$task")" --model "$model" \
    --permission-mode bypassPermissions --output-format stream-json --verbose \
    --no-session-persistence --strict-mcp-config --max-budget-usd "$budget" \
    --append-system-prompt "$note") \
    >"$dir/session.jsonl" 2>"$dir/session.err" || status=$?
  subtype="$(jq -rR 'fromjson? | select(.type == "result") | .subtype' "$dir/session.jsonl" | tail -n1)"
  if [[ $status == 0 ]]; then echo "done" >"$dir/end"
  elif [[ "$subtype" == error_max_budget_usd ]]; then echo budget >"$dir/end"
  elif [[ $status == 124 ]]; then echo time >"$dir/end"
  else echo failed >"$dir/end"; echo "FAILED: $arm-$n, exit $status"; return 1
  fi
  echo "$(cat "$dir/end"): $arm-$n"
}

setup() { # <arm> <clone dir>
  local arm="$1" clone="$2" file
  git clone --quiet --shared --no-checkout "$repo" "$clone"
  git -C "$clone" checkout --quiet -B "${branch:-main}" "$commit"
  if [[ -n "$origin" ]]; then git -C "$clone" remote set-url origin "$origin"; else git -C "$clone" remote remove origin; fi
  for file in CLAUDE.local.md .claude/settings.local.json; do
    [[ ! -f "$repo/$file" ]] || { mkdir -p "$(dirname "$clone/$file")"; cp "$repo/$file" "$clone/$file"; }
  done
  [[ "$arm" == old ]] || git -C "$clone" apply --index "$patch"
  git -C "$clone" commit --quiet --allow-empty --no-verify -m "Local changes"
}
export -f one_run setup
export out repo patch task stubs here model timeout_s budget commit branch origin note

echo "prove: $runs run(s) per copy, $jobs at a time, $model, at most $budget USD and $timeout_s s each; results in $out"
status=0
for arm in old new; do for n in $(seq 1 "$runs"); do printf '%s\0%s\0' "$arm" "$n"; done; done |
  xargs -0 -n2 -P "$jobs" bash -c 'one_run "$1" "$2"' _ || status=1
exit "$status"
