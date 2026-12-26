#!/usr/bin/env bash
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/project-review/libexec/manifest.py"

PASS=0
FAIL=0

tmpdir() { mktemp -d; }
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
assert_exit() {
  local label="$1" expected_code="$2"; shift 2
  local actual_code=0; "$@" >/dev/null 2>&1 || actual_code=$?
  if [[ "$actual_code" -eq "$expected_code" ]]; then ok "$label (exit $expected_code)"; else
    fail "$label — expected exit $expected_code, got $actual_code"; fi
}
json_val() { python3 -c "import json,sys; d=json.loads(sys.stdin.read()); print($2)" <<< "$1"; }

# fixture: a small but complete repo with a routed doc, a dead link, a non-standard doc, a hollow doc.
make_fixture() {
  local dir; dir=$(tmpdir); mkdir -p "$dir/docs"
  printf '@AGENTS.md\n' > "$dir/CLAUDE.md"
  cat > "$dir/AGENTS.md" <<'EOF'
# AGENTS.md — fixture routing

## Repository purpose

A fixture.

## Use-case routing

### Coding

Load [docs/CODING.md](docs/CODING.md) before changes.

### Testing

Load [docs/TESTING.md](docs/TESTING.md) to run tests.

### Documenting

Load [docs/DOCUMENTING.md](docs/DOCUMENTING.md) before editing a doc.
EOF
  printf '# fixture\n\nA product. See [docs/OVERVIEW.md](docs/OVERVIEW.md).\n' > "$dir/README.md"
  printf '# Coding\n\nRun `make build`. See [the missing](docs/GONE.md).\n' > "$dir/docs/CODING.md"
  printf '# Testing\n\n```sh\nmake test\n```\n' > "$dir/docs/TESTING.md"
  printf '# Overview\n\nStructure map.\n' > "$dir/docs/OVERVIEW.md"
  printf '# Documenting\n\nRun `make docs-lint`. We do not document the hotfix path.\n' > "$dir/docs/DOCUMENTING.md"
  printf '# Some Notes\n\nProject-specific notes not routed anywhere.\n' > "$dir/docs/NOTES.md"
  printf '# Hollow\n' > "$dir/docs/HOLLOW.md"   # heading only → hollow
  echo "$dir"
}

# tmpdir is called as dir=$(tmpdir), so a guard inside it could only exit the
# subshell. Probe once here instead: with no temp dir no fixture materialises,
# and an assertion that greps a fixture's output for an unwanted string would
# pass against the resulting empty output.
probe=$(tmpdir) || { printf 'FAIL: mktemp -d unavailable — fixtures cannot be built\n'; exit 1; }
rmdir "$probe"

# 1. bad invocation
test_no_args()  { assert_exit "no-args: exit 2" 2 "$SCRIPT"; }
test_bad_dir()  { assert_exit "bad-dir: exit 2" 2 "$SCRIPT" /nonexistent/xyz; }
test_unknown_option() { assert_exit "unknown-option: exit 2" 2 "$SCRIPT" . --nope; }

# 2. valid JSON
test_valid_json() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  if python3 -c "import json,sys; json.loads(sys.stdin.read())" <<< "$out" 2>/dev/null; then
    ok "valid-json: parses"
  else fail "valid-json: not JSON"; fi
  rm -rf "$dir"
}

# 3. metrics present for a canonical file
test_metrics() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  local w; w=$(json_val "$out" "[f['metrics']['words'] for f in d['files'] if f['path']=='docs/CODING.md'][0]")
  # 'Run make build. See the missing docs/GONE.md.' → non-zero word count
  if [[ "$w" -gt 3 ]]; then ok "metrics: CODING word count > 3 (=$w)"; else fail "metrics: bad word count $w"; fi
  local keys; keys=$(json_val "$out" "sorted([f for f in d['files'] if f['path']=='docs/CODING.md'][0]['metrics'].keys())")
  assert_eq "metrics: keys" "['bytes', 'lines', 'non_heading_lines', 'words']" "$keys"
  rm -rf "$dir"
}

# 4. classification
test_classification() {
  local dir; dir=$(make_fixture)
  printf '# Personal\n\nMy sandbox URL. See [scratch](../scratch.md).\n' > "$dir/CLAUDE.local.md"
  printf '# Personal\n' > "$dir/docs/CLAUDE.local.md"
  local base_dir; base_dir=$(make_fixture)
  local base; base=$("$SCRIPT" "$base_dir")
  local out; out=$("$SCRIPT" "$dir")
  local readme; readme=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='README.md'][0]")
  assert_eq "classify: README = canonical-root" "canonical-root" "$readme"
  local coding; coding=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/CODING.md'][0]")
  assert_eq "classify: docs/CODING.md = canonical" "canonical" "$coding"
  local documenting; documenting=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/DOCUMENTING.md'][0]")
  assert_eq "classify: docs/DOCUMENTING.md = canonical" "canonical" "$documenting"
  local notes; notes=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/NOTES.md'][0]")
  assert_eq "classify: docs/NOTES.md = non-standard" "non-standard" "$notes"
  printf '# Review\n\nReport each missing test.\n' > "$base_dir/REVIEW.md"
  local review; review=$(json_val "$("$SCRIPT" "$base_dir")" "[f['classification'] for f in d['files'] if f['path']=='REVIEW.md'][0]")
  rm -rf "$base_dir"
  assert_eq "classify: root REVIEW.md = meta" "meta" "$review"
  local personal; personal=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='CLAUDE.local.md'][0]")
  assert_eq "classify: CLAUDE.local.md = personal-local" "personal-local" "$personal"
  local nested; nested=$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/CLAUDE.local.md'][0]")
  assert_eq "classify: docs/CLAUDE.local.md = personal-local" "personal-local" "$nested"
  local orphaned; orphaned=$(json_val "$out" "[p for p in d['orphans'] if p.endswith('CLAUDE.local.md')]")
  assert_eq "orphans: a personal file is never an orphan" "[]" "$orphaned"
  local counts; counts=$(json_val "$out" "(d['summary']['unresolved_links'], d['summary']['hollow'])")
  local base_counts; base_counts=$(json_val "$base" "(d['summary']['unresolved_links'], d['summary']['hollow'])")
  assert_eq "summary: a personal file adds no dead link and no hollow doc" "$base_counts" "$counts"
  rm -rf "$dir"

  # A personal file under the name Claude Code never loads: out of the review, its rename reported.
  dir=$(make_fixture)
  printf '# Personal\n\nMy sandbox URL. See [scratch](../scratch.md).\n' > "$dir/.claude.local.md"
  printf '# Personal\n' > "$dir/docs/.claude.local.md"
  out=$("$SCRIPT" "$dir")
  local legacy; legacy=$(json_val "$out" "sorted(f['classification'] for f in d['files'] if f['path'].endswith('.claude.local.md'))")
  assert_eq "classify: .claude.local.md = personal-legacy" "['personal-legacy', 'personal-legacy']" "$legacy"
  local renames; renames=$(json_val "$out" "sorted((l['path'], l['rename_to'], l['rename_to_exists']) for l in d['legacy_personal'])")
  assert_eq "legacy_personal: each names its rename" "[('.claude.local.md', 'CLAUDE.local.md', False), ('docs/.claude.local.md', 'docs/CLAUDE.local.md', False)]" "$renames"
  orphaned=$(json_val "$out" "[p for p in d['orphans'] if p.endswith('.claude.local.md')]")
  assert_eq "orphans: a legacy personal file is never an orphan" "[]" "$orphaned"
  counts=$(json_val "$out" "(d['summary']['unresolved_links'], d['summary']['hollow'], d['summary']['legacy_personal'])")
  assert_eq "summary: a legacy personal file adds no dead link and no hollow doc, and is counted" "${base_counts%)}, 2)" "$counts"
  local text; text=$("$SCRIPT" "$dir" --format=text)
  assert_contains "text: the legacy personal file and its rename are shown" \
    'LEGACY personal file: .claude.local.md (Claude Code never loads it; rename to CLAUDE.local.md)' "$text"
  local row; row=$(grep -F '  .claude.local.md ' <<< "$text")
  assert_contains "text: the legacy row carries its class" 'personal-legacy' "$row"
  [[ "$row" != *dead-link* ]] && ok "text: a personal row with a dead link carries no dead-link flag" \
    || fail "text: a personal row carries a flag the summary does not count — $row"
  row=$(grep -F '  docs/.claude.local.md ' <<< "$text")  # heading only
  [[ -n "$row" && "$row" != *HOLLOW* ]] && ok "text: a heading-only personal row carries no HOLLOW flag" \
    || fail "text: a heading-only personal row is missing or flagged HOLLOW — $row"

  # The file it moves to exists: the move is a merge, so neither file's notes are lost.
  printf '# Newer\n\nNotes.\n' > "$dir/CLAUDE.local.md"
  out=$("$SCRIPT" "$dir")
  local exists; exists=$(json_val "$out" "[l['rename_to_exists'] for l in d['legacy_personal'] if l['path']=='.claude.local.md'][0]")
  assert_eq "legacy_personal: an existing CLAUDE.local.md is flagged" "True" "$exists"
  text=$("$SCRIPT" "$dir" --format=text)
  assert_contains "text: an existing CLAUDE.local.md turns the rename into a merge" \
    'LEGACY personal file: .claude.local.md (Claude Code never loads it; merge into CLAUDE.local.md, which exists)' "$text"
  rm -rf "$dir"
}

# 5. docs/ are all optional — absent topic docs are NOT missing; only root files are.
test_missing_canonical() {
  local dir; dir=$(make_fixture)   # has all 3 root files; lacks docs/RELEASING etc.
  local out; out=$("$SCRIPT" "$dir")
  local docs_missing; docs_missing=$(json_val "$out" "[n for n in d['missing_canonical'] if n not in ('README.md','AGENTS.md','CLAUDE.md')]")
  assert_eq "optional docs: no docs/ file reported missing" "[]" "$docs_missing"

  # A missing REQUIRED root file (AGENTS.md) is still flagged.
  local dir2; dir2=$(tmpdir); mkdir -p "$dir2/docs"
  printf '@AGENTS.md\n' > "$dir2/CLAUDE.md"; printf '# r\n' > "$dir2/README.md"   # no AGENTS.md
  local out2; out2=$("$SCRIPT" "$dir2")
  assert_contains "required root: missing AGENTS.md flagged" "AGENTS.md" "$(json_val "$out2" "d['missing_canonical']")"
  rm -rf "$dir" "$dir2"
}

# 6. dead link detected
test_dead_link() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  local n; n=$(json_val "$out" "d['summary']['unresolved_links']")
  if [[ "$n" -ge 1 ]]; then ok "dead-link: GONE.md flagged (unresolved=$n)"; else fail "dead-link: none flagged"; fi
  assert_contains "dead-link: names GONE.md" "GONE.md" "$out"
  rm -rf "$dir"
}

# 7. directory link resolves OK (no false positive)
test_dir_link_ok() {
  local dir; dir=$(tmpdir); mkdir -p "$dir/docs/sub"
  printf '@AGENTS.md\n' > "$dir/CLAUDE.md"
  printf '# A\n\nSee [the subdir](docs/sub/).\n' > "$dir/AGENTS.md"
  printf '# Overview\n' > "$dir/docs/OVERVIEW.md"
  local out; out=$("$SCRIPT" "$dir")
  local n; n=$(json_val "$out" "d['summary']['unresolved_links']")
  assert_eq "dir-link: directory link resolves (0 unresolved)" "0" "$n"
  rm -rf "$dir"
}

# 8. reachability + orphans
test_reachability() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  # CODING is routed from AGENTS → reachable
  local coding; coding=$(json_val "$out" "[f['reachable_from_agents'] for f in d['files'] if f['path']=='docs/CODING.md'][0]")
  assert_eq "reach: CODING reachable" "True" "$coding"
  # NOTES is not linked anywhere → orphan
  assert_contains "reach: NOTES is an orphan" "docs/NOTES.md" "$(json_val "$out" "d['orphans']")"
  # README is a root entry, never an orphan even though AGENTS does not link it
  local orphans; orphans=$(json_val "$out" "d['orphans']")
  if grep -qF "README.md" <<<"$orphans"; then fail "reach: README wrongly an orphan"; else ok "reach: README not an orphan"; fi
  rm -rf "$dir"
}

# 9. a decision record is classified as one; a folder link from AGENTS.md reaches
#     every record, and an unrouted record is an orphan. A file in the tree without the
#     NNNN- prefix is an ordinary non-standard doc.
test_decision_records() {
  local dir; dir=$(make_fixture); mkdir -p "$dir/docs/decisions"
  printf '# 0001: One store\n\nTransactions span rows.\n' > "$dir/docs/decisions/0001-one-store.md"
  printf '# ADR-0002\n\nAnother format.\n' > "$dir/docs/decisions/ADR-0002-other.md"
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "decision: docs/decisions/0001-one-store.md = decision" "decision" \
    "$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/decisions/0001-one-store.md'][0]")"
  assert_eq "decision: the tree counts once among the present canonical topics" "5" \
    "$(json_val "$out" "d['summary']['optional_canonical_present']")"
  assert_eq "decision: an unnumbered file in the tree = non-standard" "non-standard" \
    "$(json_val "$out" "[f['classification'] for f in d['files'] if f['path']=='docs/decisions/ADR-0002-other.md'][0]")"
  assert_contains "decision: a record with no route to its folder is an orphan" "docs/decisions/0001-one-store.md" \
    "$(json_val "$out" "d['orphans']")"
  printf '\n### Decisions\n\nMUST read [docs/decisions/](docs/decisions/) before a change.\n' >> "$dir/AGENTS.md"
  out=$("$SCRIPT" "$dir")
  assert_eq "decision: a folder link from AGENTS.md reaches every record in it" "[]" \
    "$(json_val "$out" "[p for p in d['orphans'] if p.startswith('docs/decisions/0')]")"
  # Only the decisions tree stands for its files: a link to any other folder reaches nothing.
  printf '\nSee [the docs](docs/).\n' >> "$dir/AGENTS.md"
  out=$("$SCRIPT" "$dir")
  assert_contains "decision: a link to another folder leaves its docs orphaned" "docs/NOTES.md" \
    "$(json_val "$out" "d['orphans']")"
  # The tree's route reaches its records only: an index in the tree stays an orphan.
  printf '# Index\n\nA list.\n' > "$dir/docs/decisions/README.md"
  out=$("$SCRIPT" "$dir")
  assert_contains "decision: an index in the tree stays an orphan" "docs/decisions/README.md" \
    "$(json_val "$out" "d['orphans']")"
  rm -rf "$dir"
}

# 9b. the shape of each record and the facts of the tree, one seeded breach per check. A
#     record within the contract carries no flag, so a flag is always a breach.
test_record_facts() {
  local dir; dir=$(make_fixture); local t="$dir/docs/decisions"; mkdir -p "$t"
  printf '# 0001: One store holds every order\n\nTransactions span rows.\n\nRejected: a store per service, because a refund spans two.\n' > "$t/0001-one-store.md"
  printf '# One queue\n\nNo number in the heading.\n' > "$t/0002-one-queue.md"
  printf '# 0009: The number of another file\n\nA body.\n' > "$t/0003-wrong-number.md"
  { printf '# 0004: A record that is too long\n\n'; printf 'Line %s.\n' 1 2 3 4 5 6 7 8 9; } > "$t/0004-too-long.md"
  printf '# 0005: A record in another format\n\n**Status**: accepted\n\nDate: 2020-01-01\n\n## Status\n\nThe status of the build decides it.\n' > "$t/0005-status.md"
  printf '# 0006: The new store\n\nReplaces 0001: one store did not scale.\nReplaces 0042: that record is gone.\n' > "$t/0006-new-store.md"
  printf '# 0006: The same number again\n\nA body.\n' > "$t/0006-same-number.md"
  printf '# Index\n\nA list.\n' > "$t/README.md"
  printf 'notes\n' > "$t/notes.txt"
  local out; out=$("$SCRIPT" "$dir")
  rec() { json_val "$out" "[f['record'] for f in d['files'] if f['path']=='docs/decisions/$1'][0]$2"; }
  assert_eq "record: a record within the contract carries no flag" "[]" "$(rec 0001-one-store.md "['flags']")"
  assert_eq "record: its number and the lines under its heading are counted, blank lines left out" "('0001', 2)" \
    "$(rec 0001-one-store.md "" | python3 -c "import ast,sys; r=ast.literal_eval(sys.stdin.read()); print((r['number'], r['body_lines']))")"
  assert_contains "record: a heading without the number is flagged" 'line 1 is not the heading `# 0002: <the decision>`' "$(rec 0002-one-queue.md "['flags']")"
  assert_contains "record: a heading with another number than the file is flagged" "the heading carries 0009, the file name 0003" "$(rec 0003-wrong-number.md "['flags']")"
  assert_contains "record: more lines than the contract allows are flagged with the count" "9 lines under the heading, the contract allows 8" "$(rec 0004-too-long.md "['flags']")"
  assert_eq "record: a status line, a date line and a status heading are flagged, prose about a status is not" \
    "['line 3 is a status or date line', 'line 5 is a status or date line', 'line 7 is a status or date line']" "$(rec 0005-status.md "['flags']")"
  assert_eq "tree: a number two records share is listed with both files" \
    "[{'number': '0006', 'paths': ['docs/decisions/0006-new-store.md', 'docs/decisions/0006-same-number.md']}]" \
    "$(json_val "$out" "d['decisions']['duplicate_numbers']")"
  assert_eq "tree: a replaced record that is still in the tree is listed, a replaced record that is gone is not" \
    "[{'path': 'docs/decisions/0006-new-store.md', 'replaces': '0001', 'still_present': ['docs/decisions/0001-one-store.md']}]" \
    "$(json_val "$out" "d['decisions']['replaced_still_present']")"
  assert_eq "tree: every file in the tree that is no record is listed, whatever its type" \
    "['docs/decisions/README.md', 'docs/decisions/notes.txt']" "$(json_val "$out" "d['decisions']['not_records']")"
  assert_eq "tree: the flagged records are listed once for the stages that read no file entry" \
    "['docs/decisions/0002-one-queue.md', 'docs/decisions/0003-wrong-number.md', 'docs/decisions/0004-too-long.md', 'docs/decisions/0005-status.md']" \
    "$(json_val "$out" "[f['path'] for f in d['decisions']['flagged']]")"
  assert_eq "tree: the summary counts the records and every fact against the contract" "(7, 10)" \
    "$(json_val "$out" "(d['summary']['decision_records'], d['summary']['decision_record_facts'])")"
  assert_eq "tree: --brief keeps the facts" "7" "$(json_val "$("$SCRIPT" "$dir" --brief)" "d['decisions']['records']")"
  local text; text=$("$SCRIPT" "$dir" --format=text)
  assert_contains "text: a flag shows on the line of its record" "ORPHAN, 9 lines under the heading, the contract allows 8]" "$text"
  assert_contains "text: a tree fact has a line of its own" "DECISIONS: number 0006 is on" "$text"
  rm -rf "$dir"
  # A repo without the tree reports an empty one, not a missing key.
  dir=$(make_fixture)
  assert_eq "tree: a repo without docs/decisions reports no record and no fact" "(0, [], [])" \
    "$(json_val "$("$SCRIPT" "$dir")" "(d['decisions']['records'], d['decisions']['flagged'], d['decisions']['not_records'])")"
  rm -rf "$dir"
  # What must stay unflagged, and the forms a Replaces line takes.
  dir=$(make_fixture); t="$dir/docs/decisions"; mkdir -p "$t/img"
  printf '\xef\xbb\xbf# 0001: A record saved with a byte-order mark\n\nA body.\n' > "$t/0001-bom.md"
  printf '# 0002: Each order carries one state\n\nThe service reads the order and its\nstatus: the state of its payment.\n\n```\nStatus: ok\n```\n' > "$t/0002-prose.md"
  printf '# 0003: Three stores became one\n\n- Replaces 0001 and 0002: two stores drifted.\n**Replaces 0004**: so did the third.\nReplaces 0003: a typo for its own number.\n' > "$t/0003-replaces.md"
  printf '# 0004: The third store\n\nA body.\n' > "$t/0004-third.md"
  printf '# 0005: A record that shows a fence\n\n````\n```\nStatus: ok\n```\n````\n' > "$t/0005-nested.md"
  printf 'x' > "$t/.DS_Store"
  out=$("$SCRIPT" "$dir")
  assert_eq "record: a byte-order mark before the heading is no breach" "[]" "$(rec 0001-bom.md "['flags']")"
  assert_eq "record: a wrapped sentence and a fenced line that start with a status word are no status line" "[]" "$(rec 0002-prose.md "['flags']")"
  assert_eq "record: a status line in a fence nested in a longer one is no status line" "[]" "$(rec 0005-nested.md "['flags']")"
  assert_eq "record: a Replaces line gives every number on it, behind list or bold markup, and never its own" \
    "['0001', '0002', '0004']" "$(rec 0003-replaces.md "['replaces']")"
  assert_eq "tree: each replaced record that is still there is listed" "['0001', '0002', '0004']" \
    "$(json_val "$out" "[r['replaces'] for r in d['decisions']['replaced_still_present']]")"
  assert_eq "tree: a dot-file is left out, and a directory shows as one" "['docs/decisions/img/']" \
    "$(json_val "$out" "d['decisions']['not_records']")"
  rm -rf "$dir"
}

# 9c. --records: the record check alone, over the paths of one change
test_records_option() {
  local dir; dir=$(make_fixture); local t="$dir/docs/decisions"; mkdir -p "$t"
  { printf '# 0001: At the limit\n\n'; printf 'Line %s.\n' 1 2 3 4 5 6 7 8; } > "$t/0001-at-the-limit.md"
  { printf '# 0002: Over the limit\n\n'; printf 'Line %s.\n' 1 2 3 4 5 6 7 8 9; } > "$t/0002-over.md"
  printf 'An index.\n' > "$t/README.md"
  local over="docs/decisions/0002-over.md: 9 lines under the heading, the contract allows 8"
  assert_eq "records: 8 lines under the heading print no breach" "records checked: 1" \
    "$("$SCRIPT" "$dir" --records docs/decisions/0001-at-the-limit.md)"
  assert_eq "records: 9 lines print the file, the count and the limit" "$over"$'\nrecords checked: 1' \
    "$("$SCRIPT" "$dir" --records docs/decisions/0002-over.md)"
  assert_eq "records: a path that is no record, or is gone, is named as left out" $'left out: docs/decisions/README.md\nleft out: docs/decisions/0003-gone.md\nrecords checked: 0' \
    "$("$SCRIPT" "$dir" --records docs/decisions/README.md docs/decisions/0003-gone.md)"
  assert_exit "records: no path: exit 2" 2 "$SCRIPT" "$dir" --records
  assert_exit "records: --rev without --records: exit 2" 2 "$SCRIPT" "$dir" --rev=HEAD
  # The record of a commit, not the one in the working tree.
  git -C "$dir" init -q && git -C "$dir" add -A &&
    git -C "$dir" -c user.name=t -c user.email=t@example.com commit -qm fixture
  # With --base, a breach from before the change is told apart from a new one.
  local old="already in the base: $over"
  sed -i 's/^Line 1\.$/Line one./' "$t/0002-over.md"
  printf 'Line 9.\n' >> "$t/0001-at-the-limit.md"
  assert_eq "records: --base marks a breach the record already had" "$old"$'\nrecords checked: 1' \
    "$("$SCRIPT" "$dir" --records --base=HEAD docs/decisions/0002-over.md)"
  assert_eq "records: a record that grows past the limit has a new breach" \
    "docs/decisions/0001-at-the-limit.md: 9 lines under the heading, the contract allows 8"$'\nrecords checked: 1' \
    "$("$SCRIPT" "$dir" --records --base=HEAD docs/decisions/0001-at-the-limit.md)"
  printf 'Line 10.\n\nDate: 2020-01-01\n' >> "$t/0002-over.md"
  assert_eq "records: a long record that grows, and a new date line, are new breaches" \
    "docs/decisions/0002-over.md: 11 lines under the heading, the contract allows 8"$'\ndocs/decisions/0002-over.md: line 14 is a status or date line\nrecords checked: 1' \
    "$("$SCRIPT" "$dir" --records --base=HEAD docs/decisions/0002-over.md)"
  assert_exit "records: an unknown base: exit 2" 2 "$SCRIPT" "$dir" --records --base=no-such-commit docs/decisions/0002-over.md
  rm "$t/0002-over.md"
  assert_eq "records: --rev reads the record from the commit" "$over"$'\nrecords checked: 1' \
    "$("$SCRIPT" "$dir" --records --rev=HEAD docs/decisions/0002-over.md)"
  assert_exit "records: an unknown commit: exit 2" 2 "$SCRIPT" "$dir" --records --rev=no-such-commit docs/decisions/0002-over.md
  rm -rf "$dir"
}

# 10. CLAUDE.md invariant
test_claude_ok() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "claude: canonical when exactly @AGENTS.md" "True" "$(json_val "$out" "d['claude_md']['canonical']")"
  rm -rf "$dir"
}
test_claude_bad() {
  local dir; dir=$(make_fixture)
  printf '@AGENTS.md\n\nextra stuff\n' > "$dir/CLAUDE.md"
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "claude: non-canonical when extra content" "False" "$(json_val "$out" "d['claude_md']['canonical']")"
  rm -rf "$dir"
}
# A CLAUDE.md symlinked to AGENTS.md is present and non-canonical, and the detail says
# why (regression: reported missing, and as "extra content" read through the link).
test_claude_symlink() {
  local dir; dir=$(make_fixture)
  rm "$dir/CLAUDE.md"; ln -s AGENTS.md "$dir/CLAUDE.md"
  printf '<!-- BEGIN tool -->\nx\n<!-- END tool -->\n' >> "$dir/AGENTS.md"
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "claude symlink: AGENTS.md blocks not reported again under CLAUDE.md" "['AGENTS.md']" \
    "$(json_val "$out" "[b['file'] for b in d['injected_blocks']]")"
  assert_eq "claude symlink: present" "True" "$(json_val "$out" "d['claude_md']['present']")"
  assert_eq "claude symlink: not missing" "[]" "$(json_val "$out" "d['missing_canonical']")"
  assert_eq "claude symlink: non-canonical" "False" "$(json_val "$out" "d['claude_md']['canonical']")"
  assert_contains "claude symlink: detail names the link" "symlink to AGENTS.md" "$(json_val "$out" "d['claude_md']['detail']")"
  rm -rf "$dir"
}
# A symlinked AGENTS.md is still scanned for injected blocks (regression: the scan
# skipped every symlink, not only a CLAUDE.md that links to AGENTS.md).
test_agents_symlink_blocks() {
  local dir; dir=$(make_fixture)
  mkdir "$dir/real"; mv "$dir/AGENTS.md" "$dir/real/AGENTS.md"; ln -s real/AGENTS.md "$dir/AGENTS.md"
  printf '<!-- BEGIN tool -->\nx\n<!-- END tool -->\n' >> "$dir/real/AGENTS.md"
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "agents symlink: its blocks are still reported" "['AGENTS.md']" \
    "$(json_val "$out" "[b['file'] for b in d['injected_blocks']]")"
  rm -rf "$dir"
}

# 11. hollow doc
test_hollow() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  local h; h=$(json_val "$out" "[f['hollow'] for f in d['files'] if f['path']=='docs/HOLLOW.md'][0]")
  assert_eq "hollow: HOLLOW.md flagged" "True" "$h"
  rm -rf "$dir"
}

# 12. AGENTS routes extracted
test_routes() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  local n; n=$(json_val "$out" "len([r for r in d['agents_routes'] if r['target'].endswith('.md')])")
  if [[ "$n" -ge 2 ]]; then ok "routes: >=2 md routes (=$n)"; else fail "routes: too few ($n)"; fi
  printf '\n````text\n```\nCall `demo:shown`.\n```\n````\n\nCall `demo:routed`.\n' >> "$dir/AGENTS.md"
  assert_eq "routes: a skill named in a fence nested in a longer one is no route" "['demo:routed']" \
    "$(json_val "$("$SCRIPT" "$dir")" "[r['target'] for r in d['agents_routes'] if r['kind'] == 'skill']")"
  rm -rf "$dir"
}

# 13. --brief keeps what the workflow reads and drops the resolved-link lists, which
# made a 45-doc manifest too large for the agent that relays it to return in full.
test_brief() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir" --brief)
  assert_eq "brief: one line of JSON" "1" "$(printf '%s\n' "$out" | wc -l | tr -d ' ')"
  assert_eq "brief: no per-file links" "False" "$(json_val "$out" "any('links' in f for f in d['files'])")"
  assert_contains "brief: unresolved links kept" "GONE.md" "$(json_val "$out" "[l for f in d['files'] for l in f['unresolved_links']]")"
  # The workflow judges a file with a canonical_name against its ownership block, and any
  # other file as non-standard.
  assert_eq "brief: canonical files keep their canonical_name" "['README.md', 'AGENTS.md', 'CODING.md', None]" \
    "$(json_val "$out" "[{f['path']: f['canonical_name'] for f in d['files']}[p] for p in ('README.md', 'AGENTS.md', 'docs/CODING.md', 'docs/NOTES.md')]")"
  rm -rf "$dir"
}

# 14. text format renders
test_text() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir" --format=text)
  assert_contains "text: manifest header" "=== manifest:" "$out"
  assert_contains "text: routes section" "AGENTS.md routes" "$out"
  rm -rf "$dir"
}

# 15. a private root: a folder the user names (my-notes here) holds AGENTS.md and docs/
# for a repository the user cannot commit to. The parent's CLAUDE.local.md importing its
# AGENTS.md is what makes it private, never its name. Only AGENTS.md is required, the
# import must be absolute, a link into the repository resolves, and the rest of the
# folder's top level is scratch, outside the set.
make_private_fixture() {
  local dir; dir=$(tmpdir); mkdir -p "$dir/docs" "$dir/my-notes/docs"
  printf '@AGENTS.md\n' > "$dir/CLAUDE.md"
  printf '# Agents\n' > "$dir/AGENTS.md"
  printf '# Coding\n\nRepo rule.\n' > "$dir/docs/CODING.md"
  printf '# Private routing\n\nMUST read [docs/CODING.md](docs/CODING.md) before editing.\n' > "$dir/my-notes/AGENTS.md"
  printf '# Coding delta\n\nBuilds on [the repo rules](../../docs/CODING.md).\n' > "$dir/my-notes/docs/CODING.md"
  printf 'scratch\n' > "$dir/my-notes/release-notes.md"
  printf '@%s/my-notes/AGENTS.md\n' "$dir" > "$dir/CLAUDE.local.md"
  echo "$dir"
}
test_private_root() {
  local dir; dir=$(make_private_fixture)
  local out; out=$("$SCRIPT" "$dir/my-notes")
  assert_eq "private: flagged" "True" "$(json_val "$out" "d['private']")"
  assert_eq "private: nothing missing without README.md and CLAUDE.md" "[]" "$(json_val "$out" "d['missing_canonical']")"
  assert_eq "private: scratch at the top level is outside the set" "['AGENTS.md', 'docs/CODING.md']" "$(json_val "$out" "[f['path'] for f in d['files']]")"
  assert_eq "private: a link into the repository resolves" "0" "$(json_val "$out" "d['summary']['unresolved_links']")"
  assert_eq "private: the routed doc is no orphan" "[]" "$(json_val "$out" "d['orphans']")"
  assert_eq "private: the import is checked in the parent's CLAUDE.local.md" "../CLAUDE.local.md True" "$(json_val "$out" "d['claude_md']['file'] + ' ' + str(d['claude_md']['canonical'])")"
  printf 'scratch\n' > "$dir/my-notes/TESTING.md"
  out=$("$SCRIPT" "$dir/my-notes")
  assert_eq "private: scratch with a canonical name is no location violation" "[]" "$(json_val "$out" "d['location_violations']")"
  ln -s "$dir" "$dir-link"
  out=$("$SCRIPT" "$dir-link/my-notes")
  assert_eq "private: the import matches through a symlinked checkout path" "True" "$(json_val "$out" "d['claude_md']['canonical']")"
  rm -rf "$dir" "$dir-link"
}
test_private_hidden_agents_md() {
  local parent; parent=$(tmpdir)
  local dir; dir=$(TMPDIR="$parent" make_private_fixture)
  rm -f "$parent/CLAUDE.md"
  mkdir -p "$parent/.claude"
  printf '# rules\n' > "$parent/AGENTS.md"
  printf '# rules\n' > "$parent/.claude/AGENTS.md"
  printf '@%s/AGENTS.md\n@AGENTS.md\n' "$dir" > "$parent/CLAUDE.local.md"
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "private: a hidden AGENTS.md of the parent is non-canonical" "False True" "$(json_val "$out" "str(d['claude_md']['canonical']) + ' ' + str('lacks @.claude/AGENTS.md,' in d['claude_md']['detail'])")"
  printf '@.claude/AGENTS.md\n' >> "$parent/CLAUDE.local.md"
  assert_eq "private: each AGENTS.md of the parent imported is canonical" "True" "$(json_val "$("$SCRIPT" "$dir")" "d['claude_md']['canonical']")"
  printf '@%s/AGENTS.md\n' "$dir" > "$parent/CLAUDE.local.md"
  printf '@AGENTS.md\n' > "$parent/CLAUDE.md"
  assert_eq "private: beside a CLAUDE.md of the parent the one import is canonical" "True" "$(json_val "$("$SCRIPT" "$dir")" "d['claude_md']['canonical']")"
  rm -rf "$parent"
}

test_private_relative_import() {
  local dir; dir=$(make_private_fixture)
  printf '@my-notes/AGENTS.md\n' > "$dir/CLAUDE.local.md"
  local out; out=$("$SCRIPT" "$dir/my-notes")
  assert_eq "private: a relative import is non-canonical" "False" "$(json_val "$out" "d['claude_md']['canonical']")"
  printf 'Personal note.\n\n@%s/my-notes/AGENTS.md\n' "$dir" > "$dir/CLAUDE.local.md"
  out=$("$SCRIPT" "$dir/my-notes")
  assert_eq "private: the import beside personal notes is canonical" "True" "$(json_val "$out" "d['claude_md']['canonical']")"
  rm "$dir/CLAUDE.local.md"
  out=$("$SCRIPT" "$dir/my-notes")
  assert_eq "private: no import means an ordinary root" "False ['README.md', 'CLAUDE.md']" "$(json_val "$out" "str(d['private']) + ' ' + str(d['missing_canonical'])")"
  rm -rf "$dir"
}

# 12. each file the standard gives a size limit carries it, whether it is over it, and its
#     bytes GROWTH_DAYS ago in git; a file with no limit carries no size.
test_size() {
  local dir; dir=$(make_fixture)
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "size: docs/CODING.md has its limit and is under it" "8000 False" \
    "$(json_val "$out" "' '.join(str(x) for f in d['files'] if f['path'] == 'docs/CODING.md' for x in (f['size']['limit'], f['size']['over']))")"
  assert_eq "size: README.md has no limit" "None" "$(json_val "$out" "[f.get('size') for f in d['files'] if f['path'] == 'README.md'][0]")"
  assert_eq "size: outside git there is no growth base, and no bytes then" "None None" \
    "$(json_val "$out" "str(d['growth_base']['date']) + ' ' + str([f['size']['bytes_then'] for f in d['files'] if f['path'] == 'docs/CODING.md'][0])")"
  head -c 8100 /dev/zero | tr '\0' 'x' >> "$dir/docs/CODING.md"
  out=$("$SCRIPT" "$dir")
  assert_eq "size: a file past its limit is over it, and counted" "True 1" \
    "$(json_val "$out" "str([f['size']['over'] for f in d['files'] if f['path'] == 'docs/CODING.md'][0]) + ' ' + str(d['summary']['over_size_limit'])")"
  assert_contains "size: the text report marks it" "OVER " "$("$SCRIPT" "$dir" --format=text)"
  rm -rf "$dir"
}
test_growth() {
  local dir; dir=$(make_fixture)
  local old="2026-01-01T12:00:00"
  ( cd "$dir" && git init -q && git add -A \
    && GIT_AUTHOR_DATE="$old" GIT_COMMITTER_DATE="$old" git -c user.name=t -c user.email=t@t commit -qm old ) \
    || { fail "growth: cannot build the git fixture"; rm -rf "$dir"; return; }
  local bytes_then; bytes_then=$(wc -c < "$dir/docs/CODING.md")
  printf 'More.\n' >> "$dir/docs/CODING.md"
  printf '# Running\n\nRun it.\n' > "$dir/docs/RUNNING.md"
  ( cd "$dir" && git add -A && git -c user.name=t -c user.email=t@t commit -qm new )
  local out; out=$("$SCRIPT" "$dir")
  assert_eq "growth: the bytes then are read from the commit GROWTH_DAYS ago" "$((bytes_then))" \
    "$(json_val "$out" "[f['size']['bytes_then'] for f in d['files'] if f['path'] == 'docs/CODING.md'][0]")"
  assert_eq "growth: a file added since has no bytes then" "None" \
    "$(json_val "$out" "[f['size']['bytes_then'] for f in d['files'] if f['path'] == 'docs/RUNNING.md'][0]")"
  assert_eq "growth: the base date is that commit's" "2026-01-01" "$(json_val "$out" "d['growth_base']['date']")"
  rm -rf "$dir"
}

# The base is the commit the main line stood at: an old commit of a branch merged later is not it.
test_growth_merged_branch() {
  local dir; dir=$(make_fixture)
  local g=(git -C "$dir" -c user.name=t -c user.email=t@t)
  at() { GIT_AUTHOR_DATE="$1" GIT_COMMITTER_DATE="$1" "${g[@]}" "${@:2}"; }
  git init -q -b main "$dir"; git -C "$dir" add -A; at 2026-01-01T12:00:00 commit -qm old
  local main_bytes; main_bytes=$(wc -c < "$dir/docs/CODING.md")
  git -C "$dir" checkout -qb side
  printf 'A long line on the side branch.\n' >> "$dir/docs/CODING.md"
  at 2026-01-02T12:00:00 commit -qam side
  git -C "$dir" checkout -q main
  "${g[@]}" merge -q --no-ff -m merge side
  assert_eq "growth: an old commit of a branch merged later is not the base" "$((main_bytes))" \
    "$(json_val "$("$SCRIPT" "$dir")" "[f['size']['bytes_then'] for f in d['files'] if f['path'] == 'docs/CODING.md'][0]")"
  rm -rf "$dir"
}
# Growth is an optional fact: without git the manifest is complete and has no growth base.
test_no_git() {
  local dir; dir=$(make_fixture)
  local bin; bin=$(tmpdir); ln -s "$(command -v python3)" "$bin/python3"
  assert_eq "growth: without git on PATH the manifest still prints" "None" \
    "$(json_val "$(PATH="$bin" "$bin/python3" "$SCRIPT" "$dir")" "d['growth_base']['date']")"
  rm -rf "$dir" "$bin"
}

test_no_args
test_bad_dir
test_unknown_option
test_valid_json
test_metrics
test_classification
test_missing_canonical
test_dead_link
test_dir_link_ok
test_reachability
test_decision_records
test_record_facts
test_records_option
test_claude_ok
test_claude_bad
test_claude_symlink
test_agents_symlink_blocks
test_hollow
test_routes
test_brief
test_text
test_private_root
test_private_hidden_agents_md
test_private_relative_import
test_size
test_growth
test_growth_merged_branch
test_no_git

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]] || exit 1
