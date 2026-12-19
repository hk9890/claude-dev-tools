#!/usr/bin/env bash
# test-prove-run.sh — writing-prove-change's prove-run.sh and prove-report.py, against a
# fixture repository and a fake claude on PATH that writes a stream-json log: the two
# copies, the patch in the new one only, the session flags, how each run ended,
# the input checks, and the blind summaries and tally. No real session starts.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
S="$REPO_ROOT/plugins/instruction-writing/skills/writing-prove-change/scripts"
RUNNER="$S/prove-run.sh"
REPORT="$S/prove-report.py"
for f in "$RUNNER" "$REPORT"; do
  [[ -x "$f" ]] || { printf 'FAIL: %s not found or not executable\n' "$f" >&2; exit 1; }
done

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=f GIT_AUTHOR_EMAIL=f@x GIT_COMMITTER_NAME=f GIT_COMMITTER_EMAIL=f@x

mkdir -p "$T/bin"

# --- a repository with an origin, and a patch -------------------------------------------
git init -q "$T/repo"
printf 'Rule one.\n' >"$T/repo/AGENTS.md"
printf 'local\n' >"$T/repo/CLAUDE.local.md"
printf 'CLAUDE.local.md\n' >"$T/repo/.gitignore"
git -C "$T/repo" add AGENTS.md .gitignore && git -C "$T/repo" commit -qm first
git -C "$T/repo" remote add origin https://example.invalid/o/r.git
printf 'Rule two.\n' >"$T/repo/AGENTS.md"
git -C "$T/repo" diff >"$T/change.patch"
git -C "$T/repo" checkout -q -- AGENTS.md
printf 'Do the work.\n' >"$T/task.txt"

# The fake claude: records how it started, and ends as FAKE_END says.
cat >"$T/bin/claude" <<'EOF'
#!/usr/bin/env bash
{ printf 'cwd=%s\n' "$PWD"; printf 'arg=%s\n' "$@"; printf 'stdin=%s\n' "$(cat)"; } >"$PWD/../started.txt"
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"'"$PWD"'/AGENTS.md"}}]}}'
case "${FAKE_END:-}" in
  budget) printf '{"type":"result","subtype":"error_max_budget_usd","num_turns":3}\n'; exit 1 ;;
  fail) exit 3 ;;
esac
jq -nc --arg c "$(printf 'x%.0s' {1..5000})END" '{type:"assistant",message:{content:[{type:"tool_use",name:"Write",input:{file_path:"notes.md",content:$c}},{type:"tool_use",name:"Bash",input:{command:$c}}]}}'
printf '{"type":"result","subtype":"success","num_turns":2,"result":"read %s"}\n' "$(cat AGENTS.md)"
EOF
chmod +x "$T/bin/claude"

run() { PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/change.patch" --task "$T/task.txt" "$@"; }

out="$T/out"
if run --out "$out" --runs 2 --model m --budget 0.5 >"$T/log" 2>&1; then ok "four runs exit 0"; else fail "the run failed: $(cat "$T/log")"; fi
[[ "$(cat "$out/DONE")" == 0 ]] && ok "DONE holds 0" || fail "DONE: $(cat "$out/DONE")"
[[ "$(cat "$out/old-1/end" "$out/new-2/end" | sort -u)" == "done" ]] && ok "each run ended done" || fail "end: $(cat "$out"/*/end)"
[[ "$(cat "$out/old-1/run/repo/AGENTS.md")" == "Rule one." ]] && ok "the old copy has the old text" || fail "old text"
[[ "$(cat "$out/new-1/run/repo/AGENTS.md")" == "Rule two." ]] && ok "the new copy has the patch" || fail "new text"
[[ "$(git -C "$out/old-1/run/repo" log -1 --format=%s)" == "Local changes" && "$(git -C "$out/new-1/run/repo" log -1 --format=%s)" == "Local changes" ]] && ok "both copies end in the same commit message" || fail "commits"
[[ -z "$(git -C "$out/new-1/run/repo" status --porcelain)" ]] && ok "the new copy is clean" || fail "status: $(git -C "$out/new-1/run/repo" status --porcelain)"
[[ "$(git -C "$out/old-1/run/repo" remote get-url origin)" == https://example.invalid/o/r.git ]] && ok "the copy's origin is the repository's origin" || fail "origin"
[[ -f "$out/old-1/run/repo/CLAUDE.local.md" ]] && ok "CLAUDE.local.md goes along" || fail "CLAUDE.local.md"
started="$(cat "$out/new-1/run/started.txt")"
grep -qxF "cwd=$out/new-1/run/repo" <<<"$started" && ok "the session runs in the copy" || fail "cwd: $started"
grep -qF "Change nothing outside it" <<<"$started" && ok "the session is told to change nothing outside its copy" || fail "note: $started"
for flag in --no-session-persistence --strict-mcp-config --append-system-prompt; do
  grep -qxF "arg=$flag" <<<"$started" && ok "the session gets $flag" || fail "missing $flag"
done
grep -qxF "arg=0.5" < <(grep -A1 -xF "arg=--max-budget-usd" <<<"$started") && ok "--budget is passed on" || fail "budget"
grep -qxF "arg=m" < <(grep -A1 -xF "arg=--model" <<<"$started") && ok "--model is passed on" || fail "model"
grep -qxF "stdin=Do the work." <<<"$started" && ok "the task is the prompt, on stdin" || fail "prompt"
grep -qF -- "--plugin-dir" <<<"$started" && fail "a change outside any plugin loads a plugin" || ok "a change outside any plugin loads no plugin"
[[ "$(git -C "$out/old-1/run/repo" remote get-url --push origin)" == no-push://test-run ]] && ok "the copy's origin cannot take a push" || fail "push url"

grep -qF "old-1" <<<"$started" && fail "the session's prompt names its copy" || ok "nothing the session gets names its copy"

FAKE_END=budget run --out "$T/out-budget" --runs 2 >/dev/null 2>&1
[[ "$(cat "$T/out-budget/DONE")" == 0 && "$(cat "$T/out-budget/old-1/end")" == budget ]] && ok "a run that reaches its cost limit ends budget, not failed" || fail "budget: $(cat "$T/out-budget/DONE")"
FAKE_END=fail run --out "$T/out-fail" --runs 2 >/dev/null 2>&1
[[ "$(cat "$T/out-fail/DONE")" == 1 && "$(cat "$T/out-fail/new-1/end")" == failed ]] && ok "a failed session gives DONE 1" || fail "fail: $(cat "$T/out-fail/DONE")"

printf 'not a patch\n' >"$T/bad.patch"
PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/bad.patch" --task "$T/task.txt" --out "$T/out-bad" >/dev/null 2>&1
[[ "$(cat "$T/out-bad/DONE")" == 2 ]] && ok "a patch that does not apply gives DONE 2" || fail "bad patch: $(cat "$T/out-bad/DONE")"
printf 'Edit %s/AGENTS.md.\n' "$T/repo" >"$T/task-abs.txt"
PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/change.patch" --task "$T/task-abs.txt" --out "$T/out-abs" >/dev/null 2>&1
[[ "$(cat "$T/out-abs/DONE")" == 2 ]] && ok "a task that names the checkout is refused" || fail "task path: $(cat "$T/out-abs/DONE")"

# A patch that applies at the commit but not over the copied CLAUDE.local.md fails setup in
# the new copy, where it used to pass as an empty commit.
git -C "$T/repo" add -f CLAUDE.local.md && git -C "$T/repo" commit -qm local
printf 'local two\n' >"$T/repo/CLAUDE.local.md"
git -C "$T/repo" diff >"$T/local.patch"
printf 'local\n' >"$T/repo/CLAUDE.local.md"
printf 'local three\n' >"$T/repo/CLAUDE.local.md"
PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/local.patch" --task "$T/task.txt" --out "$T/out-local" --runs 2 >/dev/null 2>&1
[[ "$(cat "$T/out-local/old-1/run/repo/CLAUDE.local.md")" == local ]] && ok "a local file the patch changes is not copied" || fail "local copy: $(cat "$T/out-local/old-1/run/repo/CLAUDE.local.md")"
[[ "$(cat "$T/out-local/new-1/run/repo/CLAUDE.local.md")" == "local two" ]] && ok "the new copy gets the patched local file" || fail "local patch"
printf 'local\n' >"$T/repo/CLAUDE.local.md"

# A plugin the patch changes is loaded from each copy.
mkdir -p "$T/repo/plugins/demo/.claude-plugin" "$T/repo/plugins/demo/skills/s"
printf '{"name":"demo"}\n' >"$T/repo/plugins/demo/.claude-plugin/plugin.json"
printf 'one\n' >"$T/repo/plugins/demo/skills/s/SKILL.md"
git -C "$T/repo" add plugins && git -C "$T/repo" commit -qm plugin
printf 'two\n' >"$T/repo/plugins/demo/skills/s/SKILL.md"
git -C "$T/repo" diff >"$T/plugin.patch"
git -C "$T/repo" checkout -q -- plugins
PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/plugin.patch" --task "$T/task.txt" --out "$T/out-plugin" --runs 2 >/dev/null 2>&1
grep -A1 -xF "arg=--plugin-dir" "$T/out-plugin/new-2/run/started.txt" | grep -xF "arg=$T/out-plugin/new-2/run/repo/plugins/demo" >/dev/null &&
  ok "the changed plugin is loaded from the copy" || fail "plugin dir: $(cat "$T/out-plugin/new-2/run/started.txt")"

# A user who signs every commit and has no identity: the setup commit still works.
mkdir -p "$T/home"
printf '[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n' >"$T/home/.gitconfig"
env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL HOME="$T/home" \
  PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/change.patch" --task "$T/task.txt" --out "$T/out-sign" --runs 2 >/dev/null 2>&1
[[ "$(cat "$T/out-sign/DONE")" == 0 ]] && ok "setup works where the user signs commits and has no identity" || fail "signing: $(cat "$T/out-sign/old-1/setup.log")"

run --out "$T/out-runs" --runs 0 >/dev/null 2>&1
[[ "$(cat "$T/out-runs/DONE")" == 2 ]] && ok "--runs 0 is refused" || fail "runs 0"

# --- blind and tally ---------------------------------------------------------------------
python3 "$REPORT" blind "$out" >/dev/null 2>"$T/err" && ok "blind exits 0" || fail "blind: $(cat "$T/err")"
[[ "$(find "$out/blind" -name 'R*.md' | wc -l)" -eq 4 ]] && ok "one blind summary per run" || fail "blind: $(ls "$out/blind")"
grep -rqF "$out/" "$out/blind" && fail "a summary names a run directory" || ok "no summary names a run directory"
[[ "$(grep -c "xEND" "$out/blind/R1.md")" == 2 ]] && ok "a summary shows a long command and a written file in full" || fail "long text: $(wc -c <"$out/blind/R1.md")"
jq -nc --arg c "$(printf 'y%.0s' {1..15000})" '{type:"assistant",message:{content:[{type:"tool_use",name:"Edit",input:{file_path:"/x/run/repo/AGENTS.md",old_string:"CHANGED-FILE TEXT"}},{type:"tool_use",name:"Write",input:{file_path:"/x/n.md",content:"half SURROGATE"}}]}}, (range(5) | {type:"assistant",message:{content:[{type:"tool_use",name:"Bash",input:{command:$c}}]}})' |
  sed 's/SURROGATE/\\ud83d/' >"$T/more.jsonl"
cp -R "$out" "$T/out-more" && for d in "$T/out-more"/old-1 "$T/out-more"/new-1; do cat "$T/more.jsonl" >>"$d/session.jsonl"; done
python3 "$REPORT" blind "$T/out-more" >/dev/null 2>"$T/err" && ok "half an emoji in a written file does not stop blind" || fail "surrogate: $(tail -n1 "$T/err")"
grep -rqF "CHANGED-FILE TEXT" "$T/out-more/blind" && fail "a summary shows the text of a file the patch changes" || ok "the text of a file the patch changes is left out"
[[ "$(wc -c "$T/out-more/blind"/R*.md | sort -n | tail -n2 | head -n1 | awk '{print $1}')" -le 60000 ]] && ok "a long summary is cut to a size the grader can read" || fail "size: $(wc -c "$T/out-more/blind"/R*.md)"
grep -qF "Read: <run>/run/repo/AGENTS.md" "$out/blind/R1.md" && ok "the paths are masked" || fail "masking: $(cat "$out/blind/R1.md")"
ln -s "$T" "$T-link"
PATH="$T/bin:$PATH" bash "$RUNNER" --repo "$T/repo" --patch "$T/change.patch" --task "$T/task.txt" --out "$T-link/out-link" --runs 2 >/dev/null 2>&1
python3 "$REPORT" blind "$T-link/out-link" >/dev/null
grep -rqE -e "out-link/(old|new)-" "$T/out-link/blind" && fail "a summary names a run directory through a symlink" || ok "a run directory is masked through a symlink too"
rm -f "$T-link"
key="$out/blind-key.json"
printf '[{"id":"c1","question":"Did it read AGENTS.md?","good":"yes"}]\n' >"$T/checks.json"
jq 'with_entries(.value = {"c1": (if (.value | startswith("new")) then "yes" else "no" end)})' "$key" >"$T/answers.json"
tally="$(python3 "$REPORT" tally "$out" "$T/checks.json" "$T/answers.json")"
[[ "$(jq -c '.checks[0] | [.old.good, .new.good, .new.answered]' <<<"$tally")" == "[0,2,2]" ]] && ok "tally counts the good answers per copy" || fail "tally: $tally"
[[ "$(jq -c '.ends.old' <<<"$tally")" == '{"done":2}' && "$(jq -c '.failed' <<<"$tally")" == "[]" ]] && ok "tally reports how the runs ended" || fail "ends: $tally"
python3 "$REPORT" blind "$T/out-fail" >/dev/null
jq 'with_entries(.value = {"c1": "yes"})' "$T/out-fail/blind-key.json" >"$T/answers-fail.json"
[[ "$(python3 "$REPORT" tally "$T/out-fail" "$T/checks.json" "$T/answers-fail.json" | jq '.failed | length')" == 4 ]] && ok "tally lists the failed runs" || fail "failed runs"
jq 'to_entries | .[0:1] | from_entries' "$T/answers.json" >"$T/short.json"
python3 "$REPORT" tally "$out" "$T/checks.json" "$T/short.json" >/dev/null 2>&1
[[ $? == 2 ]] && ok "a missing answer exits 2" || fail "missing answer"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[[ $FAIL == 0 ]]
