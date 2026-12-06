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
#   --jobs     sessions at the same time (default: every run of both arms)
#   --model    the model of each session (default claude-opus-5-5)
#   --timeout  seconds each turn may take (default 900)
#
# Each run <out>/<arm>-<n>/ gets run/, made by `bash setup.sh <out>/<arm>-<n>/run`, which
# must hold run/repo: the session runs there, and scripts/pick-sessions.py knows the
# sessions of that layout as test runs. stubs/ comes first on PATH, with AB_RUN_DIR set to
# that run/; each stub must be executable, or the real command would run. turn1.txt starts
# the session; turn2.txt, where present, resumes it. The logs are turn1.jsonl and
# turn2.jsonl, the exit codes exit1 and exit2 (exit2 is no-session where turn 1 gave no
# session id). <out>/turns holds 1 or 2; <out>/old.tree and <out>/new.tree name the trees,
# for scripts/ab-report.py to mask. A rerun into the same <out> first removes the runs and
# reports of the last one. <out>/DONE holds the exit status once the script ends, on every
# path: 0 where each setup and each turn succeeded, 1 where one failed, 2 for bad input.
set -euo pipefail

runs=3
jobs=""
model="claude-opus-5-5"
timeout_s=900
case_dir="" old="" new="" out=""

usage() { sed -n '5,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit "${1:-2}"; }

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

[[ -n "$out" ]] || usage
mkdir -p "$out"
out="$(realpath -- "$out")"
rm -rf "$out"/old-* "$out"/new-* "$out/blind" "$out/blind-key.json" "$out/DONE"
trap 'echo "$?" >"$out/DONE"' EXIT

[[ -n "$case_dir" && -n "$old" && -n "$new" ]] || usage
for n in runs timeout_s; do
  [[ "${!n}" =~ ^[1-9][0-9]*$ ]] || { echo "--${n%_s} must be a positive integer: ${!n}" >&2; exit 2; }
done
jobs="${jobs:-$((runs * 2))}"
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "--jobs must be a positive integer: $jobs" >&2; exit 2; }
[[ -f "$case_dir/setup.sh" && -f "$case_dir/turn1.txt" ]] || { echo "the case needs setup.sh and turn1.txt: $case_dir" >&2; exit 2; }
if [[ -d "$case_dir/stubs" ]]; then
  for stub in "$case_dir"/stubs/*; do
    [[ ! -e "$stub" || -x "$stub" ]] || { echo "a stub is not executable, so the real command would run: $stub" >&2; exit 2; }
  done
fi
for tree in "$old" "$new"; do
  [[ -x "$tree/scripts/claude-dev" && -d "$tree/plugins" ]] || { echo "not a plugin tree (plugins/ and scripts/claude-dev): $tree" >&2; exit 2; }
done
command -v jq >/dev/null || { echo "jq is not on PATH" >&2; exit 2; }

case_dir="$(realpath -- "$case_dir")"; old="$(realpath -- "$old")"; new="$(realpath -- "$new")"
printf '%s\n' "$old" >"$out/old.tree"
printf '%s\n' "$new" >"$out/new.tree"
if [[ -f "$case_dir/turn2.txt" ]]; then echo 2 >"$out/turns"; else echo 1 >"$out/turns"; fi

one_run() {
  local arm="$1" n="$2" tree dir sid
  [[ "$arm" == old ]] && tree="$old" || tree="$new"
  dir="$out/$arm-$n"
  mkdir -p "$dir"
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
    sid="$(jq -rR 'fromjson? | select(.type == "result" and .session_id != null) | .session_id' "$dir/turn1.jsonl" | tail -n1)"
    [[ -n "$sid" ]] || { echo no-session >"$dir/exit2"; echo "FAILED: $arm-$n has no session id to resume"; return 1; }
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
exit "$status"
