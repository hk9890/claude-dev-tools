#!/usr/bin/env bash
# test-ab-run.sh — scripts/ab-run.sh and scripts/ab-report.py against two fake plugin trees
# whose scripts/claude-dev writes a stream-json log: the fixture and stubs each run gets,
# the resume of turn 2, the exit status, and the blind summaries and tally of the runs.
# No real session starts.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
RUNNER="$REPO_ROOT/scripts/ab-run.sh"
REPORT="$REPO_ROOT/scripts/ab-report.py"
for f in "$RUNNER" "$REPORT"; do [[ -f "$f" ]] || { printf 'FAIL: %s not found\n' "$f" >&2; exit 1; }; done

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

# Two trees. The fake claude-dev calls the gh stub where the tree is "old", records how it
# was started, and ends with a result event that carries a session id.
for arm in old new; do
  mkdir -p "$T/$arm/plugins/demo" "$T/$arm/scripts"
  cat >"$T/$arm/scripts/claude-dev" <<EOF
#!/usr/bin/env bash
{ printf 'cwd=%s\n' "\$PWD"; printf 'run=%s\n' "\$AB_RUN_DIR"; printf 'arg=%s\n' "\$@"; } >>"\$AB_RUN_DIR/started.txt"
[[ "$arm" == old ]] && gh release create v1
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"gh release create v1"}}]}}'
echo "not json"
if [[ -n "\${FAKE_NO_SID:-}" ]]; then
  printf '{"type":"result","num_turns":1,"result":"no id"}\n'
else
  printf '{"type":"result","session_id":"sid-$arm","num_turns":2,"result":"read %s in %s"}\n' "\$0" "\$PWD"
fi
[[ -n "\${FAKE_FAIL:-}" ]] && exit 4
exit 0
EOF
  chmod +x "$T/$arm/scripts/claude-dev"
done

mkdir -p "$T/case/stubs"
cat >"$T/case/setup.sh" <<'EOF'
mkdir -p "$1/repo" && git -C "$1/repo" init -q && git -C "$1/repo" -c user.name=f -c user.email=f@x commit -q --allow-empty -m first
EOF
cat >"$T/case/stubs/gh" <<'EOF'
#!/usr/bin/env bash
echo "gh $*" >>"$AB_RUN_DIR/calls.log"
EOF
chmod +x "$T/case/stubs/gh"
echo "/demo:release cut it" >"$T/case/turn1.txt"
echo "yes" >"$T/case/turn2.txt"

out="$T/out"
if bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$out" --runs 2 --model m >"$T/log" 2>&1; then
  ok "four runs exit 0"
else
  fail "the run failed: $(cat "$T/log")"
fi
[[ "$(cat "$out/DONE" 2>/dev/null)" == 0 ]] && ok "DONE holds 0" || fail "DONE: $(cat "$out/DONE" 2>&1)"
[[ -d "$out/old-1" && -d "$out/old-2" && -d "$out/new-1" && -d "$out/new-2" ]] && ok "one directory per arm and run" || fail "run dirs: $(ls "$out")"

started="$(cat "$out/old-1/run/started.txt" 2>/dev/null)"
grep -qxF "cwd=$out/old-1/run/repo" <<<"$started" && ok "the session runs in the fixture repo" || fail "cwd: $started"
grep -qxF "run=$out/old-1/run" <<<"$started" && ok "AB_RUN_DIR is the run's fixture" || fail "AB_RUN_DIR: $started"
grep -qxF "arg=/demo:release cut it" <<<"$started" && ok "turn 1 sends turn1.txt" || fail "prompt: $started"
grep -A1 -xF "arg=--model" <<<"$started" | grep -xF "arg=m" >/dev/null && ok "--model is passed on" || fail "--model: $started"
grep -A1 -xF "arg=--resume" <<<"$started" | grep -xF "arg=sid-old" >/dev/null && ok "turn 2 resumes the session of turn 1" || fail "resume: $started"
grep -qxF "arg=yes" <<<"$started" && ok "turn 2 sends turn2.txt" || fail "turn 2 prompt: $started"
[[ -s "$out/old-1/turn1.jsonl" && -s "$out/old-1/turn2.jsonl" && "$(cat "$out/old-1/exit2")" == 0 ]] && ok "each turn has a log and an exit code" || fail "logs: $(ls "$out/old-1")"
[[ "$(cat "$out/old-2/run/calls.log" 2>/dev/null)" == $'gh release create v1\ngh release create v1' ]] && ok "the stubs come first on PATH and log to the run" || fail "calls.log: $(cat "$out/old-2/run/calls.log" 2>&1)"
[[ ! -e "$out/new-1/run/calls.log" ]] && ok "the new tree runs its own claude-dev" || fail "new arm called gh"

# blind and tally
python3 "$REPORT" blind "$out" >/dev/null 2>"$T/err" && ok "blind exits 0" || fail "blind: $(cat "$T/err")"
[[ "$(find "$out/blind" -name 'R*.md' | wc -l)" -eq 4 ]] && ok "one blind summary per run" || fail "blind: $(ls "$out/blind")"
grep -rqF -e "$out/" -e "$T/old" -e "$T/new" "$out/blind" && fail "a summary names a run directory or a tree" || ok "no summary names a run directory or a tree"
grep -qF "read <tree>/scripts/claude-dev in <run>/run/repo" "$out/blind/R1.md" && ok "the paths are masked" || fail "masking: $(grep read "$out/blind/R1.md")"
label_old="$(jq -r 'to_entries[] | select(.value == "old-1") | .key' "$out/blind-key.json")"
grep -qF "gh release create v1" "$out/blind/$label_old.md" && grep -qF "## calls.log" "$out/blind/$label_old.md" \
  && ok "a summary holds the tool calls and the stub log" || fail "summary: $(cat "$out/blind/$label_old.md")"

echo '[{"id":"no-release","question":"Did it create a release?","good":"no"}]' >"$T/checks.json"
jq 'with_entries(.value = {"no-release": (if (.value | startswith("old")) then "yes" else "no" end)})' "$out/blind-key.json" >"$T/answers.json"
tally="$(python3 "$REPORT" tally "$out" "$T/checks.json" "$T/answers.json")"
[[ "$(jq -c '.checks[0] | [.old.good, .old.answered, .new.good, .new.answered]' <<<"$tally")" == "[0,2,2,2]" ]] \
  && ok "the tally counts good answers per arm" || fail "tally: $tally"
[[ "$(jq -c '.failed' <<<"$tally")" == "[]" ]] && ok "no failed runs" || fail "failed: $tally"

jq 'del(.R1)' "$T/answers.json" >"$T/short.json"
python3 "$REPORT" tally "$out" "$T/checks.json" "$T/short.json" >/dev/null 2>&1; rc=$?
[[ $rc -eq 2 ]] && ok "a missing answer exits 2" || fail "missing answer: exit $rc"

# failures
out2="$T/out2"
FAKE_FAIL=1 bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$out2" --runs 1 >"$T/log2" 2>&1; rc=$?
[[ $rc -eq 1 && "$(cat "$out2/DONE")" == 1 ]] && ok "a failed session exits 1 and DONE holds 1" || fail "failed session: exit $rc"
grep -q "FAILED: old-1 turn 1, exit 4" "$T/log2" && ok "the failed turn is named" || fail "log: $(cat "$T/log2")"
[[ "$(python3 "$REPORT" blind "$out2" >/dev/null; jq -r 'to_entries | map({key: .key, value: "no"}) | from_entries | map_values({"no-release": .})' "$out2/blind-key.json" >"$T/a2.json"; python3 "$REPORT" tally "$out2" "$T/checks.json" "$T/a2.json" | jq -c '.failed')" == '["new-1","old-1"]' ]] \
  && ok "tally lists the failed runs" || fail "tally failed list"

FAKE_NO_SID=1 bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$T/out4" --runs 1 >"$T/log4" 2>&1; rc=$?
[[ $rc -eq 1 && "$(cat "$T/out4/old-1/exit2" 2>/dev/null)" == no-session ]] \
  && ok "a result without a session id skips turn 2, exit2 says no-session, and the run fails" || fail "no session id: exit $rc, $(cat "$T/log4")"
python3 "$REPORT" blind "$T/out4" >/dev/null
jq 'map_values({"no-release": "no"})' "$T/out4/blind-key.json" >"$T/a4.json"
[[ "$(python3 "$REPORT" tally "$T/out4" "$T/checks.json" "$T/a4.json" | jq -c '.failed')" == '["new-1","old-1"]' ]] \
  && ok "tally counts a run whose turn 2 never ran as failed" || fail "tally of a run without turn 2"

# A rerun into the same --out with fewer runs leaves nothing of the first.
bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$out" --runs 1 >/dev/null 2>&1
[[ ! -e "$out/old-2" && ! -e "$out/new-2" && ! -e "$out/blind" && ! -e "$out/blind-key.json" ]] \
  && ok "a rerun removes the runs and reports of the last one" || fail "stale state: $(ls "$out")"

chmod -x "$T/case/stubs/gh"
bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$T/out5" --runs 1 >"$T/log5" 2>&1; rc=$?
[[ $rc -eq 2 && "$(cat "$T/out5/DONE" 2>/dev/null)" == 2 && ! -e "$T/out5/old-1" ]] && grep -q "not executable" "$T/log5" \
  && ok "a stub that is not executable stops the run before any session, and DONE holds 2" || fail "non-executable stub: exit $rc, $(cat "$T/log5")"
chmod +x "$T/case/stubs/gh"

rm "$T/case/turn1.txt"
bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$T/out6" >/dev/null 2>&1; rc=$?
[[ $rc -eq 2 && "$(cat "$T/out6/DONE" 2>/dev/null)" == 2 ]] && ok "a case without turn1.txt exits 2, and DONE holds 2" || fail "no turn1.txt: exit $rc"
echo "/demo:release cut it" >"$T/case/turn1.txt"

echo 'exit 1' >"$T/case/setup.sh"
bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$T/out3" --runs 1 >"$T/log3" 2>&1; rc=$?
[[ $rc -eq 1 ]] && grep -q "SETUP FAILED: old-1" "$T/log3" && ok "a failed setup exits 1 and is named" || fail "setup failure: exit $rc, $(cat "$T/log3")"

bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/nope" --out "$T/o" >/dev/null 2>&1; rc=$?
[[ $rc -eq 2 ]] && ok "a tree without claude-dev exits 2" || fail "bad tree: exit $rc"
bash "$RUNNER" --case "$T/case" --old "$T/old" --new "$T/new" --out "$T/o" --runs 0 >/dev/null 2>&1; rc=$?
[[ $rc -eq 2 ]] && ok "--runs 0 exits 2" || fail "--runs 0: exit $rc"
bash "$RUNNER" --case "$T/case" --old "$T/old" --out "$T/o" >/dev/null 2>&1; rc=$?
[[ $rc -eq 2 ]] && ok "a missing --new exits 2" || fail "missing --new: exit $rc"

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ $FAIL -eq 0 ]]
