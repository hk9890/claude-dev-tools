#!/usr/bin/env bash
# test-history.sh — the docs review's history stage, deterministic layer.
#
# history.py answers "did past sessions open the doc their route points at" from real
# transcripts. Everything it does is mechanical; the one thing it must never do is decide
# what a session was *about*, because a grep that guesses intent would quietly decide the
# stage's findings too. These tests pin both halves: the extraction is faithful, and no
# subcommand infers a use case without labels handed to it.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/project-review/skills/project-review-docs/scripts/history.py"
WORKFLOW="$REPO_ROOT/plugins/project-review/skills/project-review-docs/workflows/review-docs.js"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

assert_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then ok "$label"; else
    fail "$label — expected $(printf '%q' "$expected"), got $(printf '%q' "$actual")"; fi
}
assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<<"$haystack"; then ok "$label"; else
    fail "$label — expected to contain $(printf '%q' "$needle")"; fi
}
assert_not_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<<"$haystack"; then
    fail "$label — did not expect $(printf '%q' "$needle")"; else ok "$label"; fi
}
json_val() { python3 -c "import json,sys; d=json.loads(sys.stdin.read()); print($2)" <<< "$1"; }

# ---------------------------------------------------------------------------
# Fixture: a git repo with a doc, plus a fake ~/.claude/projects transcript for it.
# ---------------------------------------------------------------------------

FIX=$(mktemp -d)
trap 'rm -rf "$FIX"' EXIT
REPO="$FIX/repo"
PROJECTS="$FIX/projects"
mkdir -p "$REPO/docs" "$PROJECTS"

git -C "$REPO" init -q 2>/dev/null
git -C "$REPO" config user.email t@t.t
git -C "$REPO" config user.name t
printf '# Coding\n\nRules go here.\nMore rules.\n' > "$REPO/docs/CODING.md"
printf '# Testing\n\nRun the suite.\n' > "$REPO/docs/TESTING.md"
# The route is what the filter compares, so the fixture needs a real AGENTS.md.
cat > "$REPO/AGENTS.md" <<'EOF'
# AGENTS.md — fixture routing

**MUST read [docs/CODING.md](docs/CODING.md) before creating or editing ANY file under `src/`.**

**MUST read [docs/TESTING.md](docs/TESTING.md) before writing a test.**
EOF
git -C "$REPO" add -A >/dev/null 2>&1
# Date the first commit BEFORE the fixture session below. A doc created after a session
# ran cannot be evidence about that session, and the churn filter correctly excludes it —
# so a fixture whose repo postdates its own transcript would test nothing but the filter.
GIT_AUTHOR_DATE="2019-01-01T00:00:00Z" GIT_COMMITTER_DATE="2019-01-01T00:00:00Z" \
  git -C "$REPO" commit -qm init >/dev/null 2>&1

SLUG=$(python3 -c "import re,sys; print(re.sub(r'[^a-zA-Z0-9]','-',sys.argv[1]))" "$REPO")
mkdir -p "$PROJECTS/$SLUG"

# One session: a real prompt, a harness-only turn, a subagent turn, and tool calls that
# read the doc AFTER the first write — the "late" signal the judge has to be able to see.
# Then an injected isMeta notice, a compaction summary, a `!` shell command, and two lines
# of JSON that are no object.
cat > "$PROJECTS/$SLUG/sess-1.jsonl" <<EOF
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:00Z","message":{"content":"add a new module under src"}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:01Z","message":{"content":"<system-reminder>ignore me</system-reminder>"}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:02Z","isSidechain":true,"message":{"content":"subagent prompt, not the human"}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:03Z","message":{"content":[{"type":"tool_result","content":"tool output, not the human"}]}}
{"type":"assistant","sessionId":"sess-1","timestamp":"2020-01-01T00:00:04Z","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"$REPO/src/a.py"}}]}}
{"type":"assistant","sessionId":"sess-1","timestamp":"2020-01-01T00:00:05Z","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"$REPO/docs/CODING.md"}}]}}
{"type":"assistant","sessionId":"sess-1","timestamp":"2020-01-01T00:00:06Z","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"pytest -q"}}]}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:07Z","isMeta":true,"message":{"content":"(Re-invocation of /demo:skill, a skill-load notice)"}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:08Z","isCompactSummary":true,"message":{"content":"This session is being continued from a previous conversation that ran out of context."}}
{"type":"user","sessionId":"sess-1","timestamp":"2020-01-01T00:00:09Z","message":{"content":"<bash-input>git status</bash-input>"}}
["a JSON line that is no record"]
null
EOF

OUT="$FIX/out"

# ---------------------------------------------------------------------------
# prompts
# ---------------------------------------------------------------------------

P=$(python3 "$SCRIPT" prompts "$REPO" --out "$OUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "prompts: finds the repo's transcript" "1" "$(json_val "$P" "d['transcripts_found']")"
assert_eq "prompts: writes one batch" "1" "$(json_val "$P" "len(d['batches'])")"
assert_eq "prompts: only the human turn is extracted" "1" "$(json_val "$P" "d['batches'][0]['messages']")"

BATCH=$(cat "$OUT/prompts-01.json")
assert_contains "prompts: the user's own text survives" "add a new module under src" "$BATCH"
assert_not_contains "prompts: harness scaffolding is stripped" "ignore me" "$BATCH"
assert_not_contains "prompts: subagent prompts are not human turns" "not the human" "$BATCH"
assert_not_contains "prompts: an isMeta record is not a human turn" "Re-invocation" "$BATCH"
assert_not_contains "prompts: a compaction summary is not a human turn" "being continued" "$BATCH"
assert_not_contains "prompts: a bash-input block is not a human turn" "git status" "$BATCH"
assert_contains "prompts: the label vocabulary travels with the batch" '"coding"' "$BATCH"
# Intent is judgment. If any use case ever appears in the extractor's output for a session,
# the script has started guessing and the classifier is no longer the only labeller.
assert_not_contains "prompts: the extractor assigns no use case of its own" '"use_case"' "$BATCH"

# Claude Code keeps its transcripts under $CLAUDE_CONFIG_DIR where that is set, so the
# default projects dir follows it rather than a fixed ~/.claude. HOME points at an empty
# dir, so a read of ~/.claude/projects finds nothing.
CONFIG="$FIX/config"
mkdir -p "$CONFIG/projects/$SLUG" "$FIX/home"
cp "$PROJECTS/$SLUG/sess-1.jsonl" "$CONFIG/projects/$SLUG/"
PC=$(HOME="$FIX/home" CLAUDE_CONFIG_DIR="$CONFIG" python3 "$SCRIPT" prompts "$REPO" --out "$FIX/out-config" 2>&1)
assert_eq "prompts: with no --projects-dir, reads the sessions under \$CLAUDE_CONFIG_DIR/projects" \
  "1" "$(json_val "$PC" "d['transcripts_found']")"

# '/' and '-' both encode to '-', so a sibling repository (repo-ui) gets a project directory
# that looks like one under repo. Only the recorded cwd tells them apart.
NEAR="$FIX/near-projects"
git init -q "$FIX/repo-ui"
git -C "$REPO" worktree add -q --detach "$FIX/repo-wt" 2>/dev/null
# A worktree path that is not valid UTF-8 must not stop the stage.
git -C "$REPO" worktree add -q --detach "$FIX/repo-"$'\xe9' 2>/dev/null
session_at() {  # <session id> <cwd> [<cwd at the start, where it differs>]
  local dir
  dir="$NEAR/$(python3 -c "import re,sys; print(re.sub(r'[^a-zA-Z0-9]','-',sys.argv[1]))" "$2")"
  mkdir -p "$dir"
  printf '{"type":"user","sessionId":"%s","cwd":"%s","message":{"content":"hello"}}\n' \
    "$1" "${3:-$2}" "$1" "$2" > "$dir/$1.jsonl"
}
session_at main "$REPO"
session_at subdir "$REPO/docs"
session_at removed-worktree "$REPO/.claude/worktrees/x"
session_at outside-worktree "$FIX/repo-wt"
session_at moved-in "$REPO/docs" "$FIX"
session_at sibling "$FIX/repo-ui"
session_at moved-out "$FIX/repo-ui" "$REPO"
python3 "$SCRIPT" prompts "$REPO" --out "$FIX/out-near" --projects-dir "$NEAR" >/dev/null 2>&1
assert_eq "prompts: takes the repo, its subdirectories and its worktrees, not a sibling repo" \
  "main moved-in outside-worktree removed-worktree subdir" \
  "$(json_val "$(cat "$FIX/out-near/prompts-01.json")" "' '.join(sorted(s['session_id'] for s in d['sessions']))")"
git -C "$REPO" worktree remove --force "$FIX/repo-wt"
git -C "$REPO" worktree remove --force "$FIX/repo-"$'\xe9'

# ---------------------------------------------------------------------------
# evidence
# ---------------------------------------------------------------------------

# With no labels there is nothing to judge — the stage must stay empty, not fall back.
E0=$(python3 "$SCRIPT" evidence "$REPO" --scratch "$OUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "evidence: no labels means no segments" "0" "$(json_val "$E0" "d['coverage']['coding']['labelled']")"

TURN=$(python3 -c "import json;print(json.load(open('$OUT/prompts-01.json'))['sessions'][0]['messages'][0]['turn'])")
cat > "$OUT/labels-01.json" <<EOF
{"sessions":[{"session_id":"sess-1","labels":[{"turn":$TURN,"use_case":"coding"}]}]}
EOF

E=$(python3 "$SCRIPT" evidence "$REPO" --scratch "$OUT" --projects-dir "$PROJECTS" --per-use-case 3 2>&1)
assert_eq "evidence: the labelled segment is picked up" "1" "$(json_val "$E" "d['coverage']['coding']['labelled']")"
assert_eq "evidence: an unchanged route keeps its segment valid" "1" "$(json_val "$E" "d['coverage']['coding']['valid']")"
assert_eq "evidence: an unlabelled use case stays empty" "0" "$(json_val "$E" "d['coverage']['testing']['labelled']")"

EV="$OUT/evidence.json"
# The judge reads one file per use case, so each must hold that use case's full entry.
assert_eq "evidence: each use case gets its own file" "$OUT/evidence-coding.json" \
  "$(json_val "$E" "d['evidence_files']['coding']")"
assert_eq "evidence: the per-use-case file holds that entry" "1" \
  "$(json_val "$(cat "$OUT/evidence-coding.json")" "len(d['segments'])")"
seg() { json_val "$(cat "$EV")" "d['use_cases'][[u['use_case'] for u in d['use_cases']].index('coding')]['segments'][0]$1"; }
assert_eq "evidence: the doc read is located" "5" "$(seg "['activity']['first_doc_read_turn']")"
assert_eq "evidence: the first action of that kind is located" "4" "$(seg "['activity']['first_work_turn']")"
assert_eq "evidence: writes are counted" "1" "$(seg "['activity']['counts']['writes']")"
assert_eq "evidence: commands are counted" "1" "$(seg "['activity']['counts']['commands']")"
assert_eq "evidence: a stable route is recorded as such" "True" "$(seg "['route_stability']['stable']")"

# The stage concludes "was the doc opened", which the route drives and the doc's own
# contents do not. Rewriting the doc must therefore NOT discard the evidence.
printf '# Coding\n\nCompletely rewritten.\nAnd again.\nAnd more.\nAnd more still.\n' > "$REPO/docs/CODING.md"
git -C "$REPO" commit -qam rewrite >/dev/null 2>&1
E2=$(python3 "$SCRIPT" evidence "$REPO" --scratch "$OUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "evidence: rewriting the doc does not discard the segment" "1" \
  "$(json_val "$E2" "d['coverage']['coding']['valid']")"

# Reword the ROUTE, and the segment stops being evidence about today's route.
sed -i 's|before creating or editing ANY file|before you think about code|' "$REPO/AGENTS.md"
git -C "$REPO" commit -qam reroute >/dev/null 2>&1
E3=$(python3 "$SCRIPT" evidence "$REPO" --scratch "$OUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "evidence: rewording the route excludes the stale segment" "1" \
  "$(json_val "$E3" "d['coverage']['coding']['excluded_route_changed']")"
assert_eq "evidence: and leaves none standing" "0" "$(json_val "$E3" "d['coverage']['coding']['valid']")"
assert_contains "evidence: today's route is recorded for the judge" "before you think about code" \
  "$(python3 -c "
import json; d=json.load(open('$EV'))
print([u for u in d['use_cases'] if u['use_case']=='coding'][0].get('route_today',''))")"

# A segment excluded for a reworded route is still evidence about the OLD route, and
# "agents ignored it under the previous wording" is what justifies a rewrite. Dropping
# it silently would discard the stage's most useful signal.
HIST=$(python3 -c "
import json; d=json.load(open('$EV'))
u=[x for x in d['use_cases'] if x['use_case']=='coding'][0]
print(json.dumps(u.get('historical',[])))")
assert_eq "historical: the superseded-route segment is kept, not dropped" "1" \
  "$(json_val "$HIST" "len(d)")"
assert_contains "historical: it records the wording that was in force then" \
  "before creating or editing ANY file" "$HIST"
assert_eq "historical: it counts how many did work under that wording" "1" \
  "$(json_val "$HIST" "d[0]['did_work']")"
assert_eq "historical: and how many opened the doc" "1" "$(json_val "$HIST" "d[0]['opened_doc']")"
assert_contains "historical: it reaches the stdout summary synthesis reads" '"coding"' \
  "$(json_val "$E3" "json.dumps(d.get('historical',{}))")"

# Over-collection: the judge discards segments that turn out not to be that kind of
# work, so the script hands it more candidates than the caller asked for.
assert_eq "evidence: candidates are over-collected past the requested count" "6" \
  "$(json_val "$E2" "d['candidates_per_use_case']")"

# A use case whose doc does not exist is never reviewed and never reported missing.
rm "$REPO/docs/TESTING.md"
E4=$(python3 "$SCRIPT" evidence "$REPO" --scratch "$OUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "evidence: an absent doc is skipped, not reported as a gap" "True" \
  "$(json_val "$E4" "d['coverage']['testing'].get('doc_missing', False)")"

# A repo nobody has opened in Claude Code: an empty answer, exit 0, no crash.
EMPTY=$(mktemp -d)
P2=$(python3 "$SCRIPT" prompts "$REPO" --out "$EMPTY/out" --projects-dir "$EMPTY/none" 2>&1)
rc=$?
assert_eq "empty: a repo with no transcripts still exits 0" "0" "$rc"
assert_eq "empty: and reports no batches" "0" "$(json_val "$P2" "len(d['batches'])")"

# ---------------------------------------------------------------------------
# Relay invariants: review-docs.js takes a relayed copy of this output only where these
# hold (checkPromptIndex, checkEvidence), so a change here that breaks one loses the
# history stage on every run.
# ---------------------------------------------------------------------------

for out in "$P" "$P2"; do
  assert_eq "relay: a prompt index ends with complete, and batches every session it counts" "True" \
    "$(json_val "$out" "list(d)[-1] == 'complete' and d['complete'] is True and sum(b['sessions'] for b in d['batches']) == d['sessions_with_prompts']")"
done
for out in "$E0" "$E" "$E2" "$E3" "$E4"; do
  assert_eq "relay: an evidence summary ends with complete, and covers every use case with buckets that add up" "True" \
    "$(json_val "$out" "list(d)[-1] == 'complete' and d['complete'] is True and set(d['coverage']) == set(d['evidence_files']) and all(sum(b['segments'] for b in d['historical'].get(u, [])) == c.get('historical_examined', 0) for u, c in d['coverage'].items())")"
done
rm -rf "$EMPTY"

# A private root: a folder the user names (my-notes here), which the checkout's
# CLAUDE.local.md imports, is a git repository of its own inside the checkout, and the
# sessions run in the checkout. The checkout has a docs/CODING.md too, so a read of that
# one must not count as a read of the private doc.
PRIV="$REPO/my-notes"
mkdir -p "$PRIV/docs"
printf '@%s/AGENTS.md\n' "$PRIV" > "$REPO/CLAUDE.local.md"
git -C "$PRIV" init -q 2>/dev/null
git -C "$PRIV" config user.email t@t.t
git -C "$PRIV" config user.name t
printf '# Coding delta\n\nOne more rule.\n' > "$PRIV/docs/CODING.md"
printf '**MUST read [docs/CODING.md](docs/CODING.md) before editing.**\n' > "$PRIV/AGENTS.md"
git -C "$PRIV" add -A >/dev/null 2>&1
GIT_AUTHOR_DATE="2019-01-01T00:00:00Z" GIT_COMMITTER_DATE="2019-01-01T00:00:00Z" \
  git -C "$PRIV" commit -qm init >/dev/null 2>&1
POUT="$FIX/private-out"
PP=$(python3 "$SCRIPT" prompts "$PRIV" --out "$POUT" --projects-dir "$PROJECTS" 2>&1)
assert_eq "private: the checkout's sessions are found" "1" "$(json_val "$PP" "d['transcripts_found']")"
cp "$OUT/labels-01.json" "$POUT/labels-01.json"
PE=$(python3 "$SCRIPT" evidence "$PRIV" --scratch "$POUT" --projects-dir "$PROJECTS" --per-use-case 3 2>&1)
assert_eq "private: the labelled segment is picked up" "1" "$(json_val "$PE" "d['coverage']['coding']['labelled']")"
assert_eq "private: a read of the checkout's doc of the same name is no read of the private doc" "None" \
  "$(json_val "$(cat "$POUT/evidence-coding.json")" "d['segments'][0]['activity']['first_doc_read_turn']")"

# ---------------------------------------------------------------------------
# Drift: the use-case table exists twice — Python owns the classifier's vocabulary,
# JS owns the review prompts. Workflow scripts cannot import, so pin them here.
# ---------------------------------------------------------------------------

PY_MAP=$(python3 -c "
import importlib.util, json
spec = importlib.util.spec_from_file_location('h', '$SCRIPT')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print(json.dumps(m.USE_CASE_DOCS, sort_keys=True, separators=(',', ':')))
")
JS_MAP=$(node -e "
const src = require('fs').readFileSync('$WORKFLOW','utf8');
const body = src.slice(src.indexOf('const USE_CASES ='));
const obj = eval('(' + body.slice(body.indexOf('{'), body.indexOf('\n}') + 2) + ')');
const out = {}; for (const k of Object.keys(obj)) out[k] = obj[k].doc;
console.log(JSON.stringify(out, Object.keys(out).sort()));
")
assert_eq "drift: history.py and review-docs.js agree on every use case and its doc" "$PY_MAP" "$JS_MAP"

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
