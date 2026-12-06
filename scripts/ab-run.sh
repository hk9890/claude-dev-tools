#!/usr/bin/env bash
# ab-run.sh — run one A/B test case: the same prompt, several times, against an old and a
# new copy of the plugins, each run in a fresh fixture with logging stubs on PATH.
#
# Usage: scripts/ab-run.sh --case <dir> --old <tree> --new <tree> --out <dir>
#                          [--runs <n>] [--jobs <n>] [--model <id>] [--timeout <s>]
#
#   --case     the test case: setup.sh, turn1.txt, and optionally turn2.txt and stubs/
#   --old/new  a tree that holds plugins/ and scripts/claude-dev, such as a copy of HEAD
#   --runs     runs per arm (default 3)
#   --jobs     runs at the same time (default: every run of both arms)
#   --timeout  seconds each turn may take (default 900)
#
# Each run <out>/<arm>-<n>/ gets run/, made by `bash setup.sh <out>/<arm>-<n>/run`, which
# must hold run/repo: the session runs there. stubs/ comes first on PATH, with AB_RUN_DIR
# set to that run/. turn1.txt starts the session; turn2.txt, where present, resumes it.
# The logs are turn1.jsonl and turn2.jsonl, the exit codes exit1 and exit2. <out>/old.tree
# and <out>/new.tree name the trees, for scripts/ab-report.py to mask.
# <out>/DONE holds the exit status when every run has ended: 0 where each setup and each
# turn succeeded, else 1.
set -euo pipefail

runs=3
jobs=""
model="claude-opus-5-5"
timeout_s=900
case_dir="" old="" new="" out=""

usage() { sed -n '5,10p' "$0" | sed 's/^# \{0,1\}//' >&2; exit "${1:-2}"; }

value_of() {
  [[ $# -ge 2 && "$2" != -* ]] || { echo "$1 needs a value" >&2; usage; }
  printf '%s' "$2"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --case)    case_dir="$(value_of "$@")"; shift 2 ;;
    --old)     old="$(value_of "$@")"; shift 2 ;;
    --new)     new="$(value_of "$@")"; shift 2 ;;
    --out)     out="$(value_of "$@")"; shift 2 ;;
    --runs)    runs="$(value_of "$@")"; shift 2 ;;
    --jobs)    jobs="$(value_of "$@")"; shift 2 ;;
    --model)   model="$(value_of "$@")"; shift 2 ;;
    --timeout) timeout_s="$(value_of "$@")"; shift 2 ;;
    -h|--help) usage 0 ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

[[ -n "$case_dir" && -n "$old" && -n "$new" && -n "$out" ]] || usage
for n in runs timeout_s; do
  [[ "${!n}" =~ ^[1-9][0-9]*$ ]] || { echo "--${n%_s} must be a positive integer: ${!n}" >&2; exit 2; }
done
jobs="${jobs:-$((runs * 2))}"
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "--jobs must be a positive integer: $jobs" >&2; exit 2; }
[[ -f "$case_dir/setup.sh" && -f "$case_dir/turn1.txt" ]] || { echo "the case needs setup.sh and turn1.txt: $case_dir" >&2; exit 2; }
for tree in "$old" "$new"; do
  [[ -x "$tree/scripts/claude-dev" && -d "$tree/plugins" ]] || { echo "not a plugin tree (plugins/ and scripts/claude-dev): $tree" >&2; exit 2; }
done
command -v jq >/dev/null || { echo "jq is not on PATH" >&2; exit 2; }

mkdir -p "$out"
case_dir="$(realpath -- "$case_dir")"; old="$(realpath -- "$old")"; new="$(realpath -- "$new")"; out="$(realpath -- "$out")"
rm -f "$out/DONE"
printf '%s\n' "$old" >"$out/old.tree"
printf '%s\n' "$new" >"$out/new.tree"

one_run() {
  local arm="$1" n="$2" tree dir sid
  [[ "$arm" == old ]] && tree="$old" || tree="$new"
  dir="$out/$arm-$n"
  rm -rf "$dir"; mkdir -p "$dir"
  if ! bash "$case_dir/setup.sh" "$dir/run" >"$dir/setup.log" 2>&1 || [[ ! -d "$dir/run/repo" ]]; then
    echo "SETUP FAILED: $arm-$n, see $dir/setup.log"; return 1
  fi
  local path="$PATH"
  [[ -d "$case_dir/stubs" ]] && path="$case_dir/stubs:$PATH"
  run_turn() { # <turn> <prompt file> [claude args...]
    local turn="$1" prompt="$2"; shift 2
    local status=0
    (cd "$dir/run/repo" && PATH="$path" AB_RUN_DIR="$dir/run" timeout "$timeout_s" \
      "$tree/scripts/claude-dev" "$@" -p "$(cat "$prompt")" --model "$model" \
      --permission-mode bypassPermissions --output-format stream-json --verbose) \
      >"$dir/turn$turn.jsonl" 2>"$dir/turn$turn.err" || status=$?
    echo "$status" >"$dir/exit$turn"
    return "$status"
  }
  run_turn 1 "$case_dir/turn1.txt" || { echo "FAILED: $arm-$n turn 1, exit $(cat "$dir/exit1")"; return 1; }
  if [[ -f "$case_dir/turn2.txt" ]]; then
    sid="$(jq -r 'select(.type == "result") | .session_id' "$dir/turn1.jsonl" 2>/dev/null | tail -n1)"
    [[ -n "$sid" ]] || { echo "FAILED: $arm-$n has no session id to resume"; return 1; }
    run_turn 2 "$case_dir/turn2.txt" --resume "$sid" || { echo "FAILED: $arm-$n turn 2, exit $(cat "$dir/exit2")"; return 1; }
  fi
  echo "done: $arm-$n"
}
export -f one_run
export case_dir old new out model timeout_s

echo "A/B: $runs run(s) per arm, $jobs at a time, $model; results in $out"
status=0
for arm in old new; do for n in $(seq 1 "$runs"); do printf '%s\0%s\0' "$arm" "$n"; done; done |
  xargs -0 -n2 -P "$jobs" bash -c 'one_run "$1" "$2"' _ || status=1
echo "$status" >"$out/DONE"
exit "$status"
