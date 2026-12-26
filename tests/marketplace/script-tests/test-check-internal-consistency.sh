#!/usr/bin/env bash
# test-check-internal-consistency.sh — fixture-based tests for
# scripts/check-internal-consistency.py
#
# Covers:
#   - live: full repo scan exits 0 and resolves at least one real reference
#   - fail/section: bogus "Phrase section in file.md" reference exits non-zero
#   - fail/version: desynced plugin.json version exits non-zero
#   - section: a reference in a fence nested in a longer one is not read
#   - summary: the last line counts failures, not checks
#   - full scans of Checks A and E read the files git lists (tracked, or untracked
#     and not ignored), filtered below the root
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/scripts/check-internal-consistency.py"
EXAMPLES="$REPO_ROOT/tests/marketplace/script-tests/examples"

PASS=0
FAIL=0

# ── helpers ──────────────────────────────────────────────────────────────────

ok() {
  printf 'PASS: %s\n' "$1"
  PASS=$((PASS + 1))
}

fail() {
  printf 'FAIL: %s\n' "$1"
  FAIL=$((FAIL + 1))
}

assert_exit() {
  local label="$1" expected_code="$2"
  shift 2
  local actual_code=0
  "$@" >/dev/null 2>&1 || actual_code=$?
  if [[ "$actual_code" -eq "$expected_code" ]]; then
    ok "$label (exit $expected_code)"
  else
    fail "$label — expected exit $expected_code, got $actual_code"
  fi
}

assert_output_contains() {
  local label="$1" needle="$2"
  shift 2
  local out
  out=$("$@" 2>&1) || true
  if grep -qF -- "$needle" <<<"$out"; then
    ok "$label"
  else
    fail "$label — expected output to contain $(printf '%q' "$needle")"
    printf '  actual output:\n%s\n' "$out"
  fi
}

assert_output_matches() {
  local label="$1" pattern="$2"
  shift 2
  local out
  out=$("$@" 2>&1) || true
  if grep -qE "$pattern" <<<"$out"; then
    ok "$label"
  else
    fail "$label — expected output to match $(printf '%q' "$pattern")"
    printf '  actual output:\n%s\n' "$out"
  fi
}

# ── test cases ────────────────────────────────────────────────────────────────

# 1. Live repo: full scan exits 0 on current main
test_live_repo_passes() {
  assert_exit "live-repo: exits 0 on main" 0 \
    python3 "$SCRIPT" --repo-root "$REPO_ROOT"
}

# 2. Live repo: scanner resolves at least one real reference (not a no-op)
test_live_repo_resolves_refs() {
  assert_output_matches \
    "live-repo: scanner resolves >=1 real section reference" \
    'PASS \([1-9][0-9]* ' \
    python3 "$SCRIPT" --repo-root "$REPO_ROOT"
}

# 3. Negative / section: bogus "Phrase section in file.md" reference exits non-zero
test_bad_section_ref_fails() {
  assert_exit "bad-section: non-zero exit for unresolvable section phrase" 1 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-sections "$EXAMPLES/bad-section/referencing.md" \
      --skip-versions
}

# 4. Negative / section: failure message mentions the bad phrase
test_bad_section_ref_message() {
  assert_output_contains \
    "bad-section: output mentions the unresolvable phrase" \
    "Bogus Configuration Options" \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-sections "$EXAMPLES/bad-section/referencing.md" \
      --skip-versions
}

# 5. Negative / version: desynced plugin.json exits non-zero
test_bad_version_fails() {
  assert_exit "bad-version: non-zero exit for version mismatch" 1 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$EXAMPLES/bad-version/plugins/myplugin/.claude-plugin/plugin.json" \
      --marketplace "$EXAMPLES/bad-version/.claude-plugin/marketplace.json" \
      --skip-sections
}

# 6. Negative / version: failure message mentions the plugin name and versions
test_bad_version_message() {
  assert_output_contains \
    "bad-version: output mentions version mismatch detail" \
    "version mismatch" \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$EXAMPLES/bad-version/plugins/myplugin/.claude-plugin/plugin.json" \
      --marketplace "$EXAMPLES/bad-version/.claude-plugin/marketplace.json" \
      --skip-sections
}

# 7. Good section ref: a correctly resolving reference exits 0
test_good_section_ref_passes() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }

  # Create a target file with a real heading
  printf '# Target Doc\n\n## Quick Start\n\nContent here.\n' > "$tmp_dir/guide.md"
  # Create a referencing file with a valid cross-reference (2-word phrase)
  printf '# Ref\n\nSee the Quick Start section in guide.md for details.\n' \
    > "$tmp_dir/referencing.md"

  assert_exit "good-section-ref: valid reference exits 0" 0 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-sections "$tmp_dir/referencing.md" \
      --skip-versions

  rm -rf "$tmp_dir"
}

# 8. Good version match: matching versions exit 0
test_good_version_passes() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin" "$tmp_dir/plugins/alpha/.claude-plugin"

  printf '{"name":"alpha","version":"2.0.0","description":"x","author":{"name":"T"}}\n' \
    > "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json"
  printf '{"name":"t","plugins":[{"name":"alpha","version":"2.0.0","description":"x","source":"./plugins/alpha"}]}\n' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_exit "good-version: matching versions exit 0" 0 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections

  rm -rf "$tmp_dir"
}

# 9. Negative / uniformity: an entry out of version lockstep exits non-zero.
#    Each plugin entry could still mirror its own plugin.json (Check B green),
#    but one entry diverges from metadata.version — the one-plugin-left-behind
#    case Check B alone cannot catch. Isolate Check D via the skip flags.
test_version_uniformity_fails() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin"
  printf '%s\n' \
    '{"name":"t","metadata":{"version":"1.0.0"},"plugins":[{"name":"alpha","version":"1.0.0","description":"a","source":"./plugins/alpha"},{"name":"beta","version":"1.1.0","description":"b","source":"./plugins/beta"}]}' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_exit "uniformity: non-zero exit when an entry breaks version lockstep" 1 \
    python3 "$SCRIPT" --repo-root "$REPO_ROOT" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-descriptions

  assert_output_contains \
    "uniformity: output names the lockstep break" \
    "version lockstep broken" \
    python3 "$SCRIPT" --repo-root "$REPO_ROOT" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-descriptions

  rm -rf "$tmp_dir"
}

# 10. Positive / uniformity: metadata.version and all entries equal => exit 0
test_version_uniformity_passes() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin"
  printf '%s\n' \
    '{"name":"t","metadata":{"version":"1.0.0"},"plugins":[{"name":"alpha","version":"1.0.0","description":"a","source":"./plugins/alpha"},{"name":"beta","version":"1.0.0","description":"b","source":"./plugins/beta"}]}' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_exit "uniformity: all-equal versions exit 0" 0 \
    python3 "$SCRIPT" --repo-root "$REPO_ROOT" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-descriptions

  rm -rf "$tmp_dir"
}

# 11. Negative / description: a plugin.json description out of sync with its
#     marketplace entry exits non-zero. Check C is the only check that mirrors
#     descriptions; isolate it with the three skip flags so a Check A/B/D pass
#     cannot mask a Check C regression.
test_bad_description_fails() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin" "$tmp_dir/plugins/alpha/.claude-plugin"

  printf '{"name":"alpha","version":"1.0.0","description":"Real description","author":{"name":"T"}}\n' \
    > "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json"
  printf '{"name":"t","plugins":[{"name":"alpha","version":"1.0.0","description":"DIFFERENT description","source":"./plugins/alpha"}]}\n' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_exit "bad-description: non-zero exit for description mismatch" 1 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-uniformity

  assert_output_contains \
    "bad-description: output names the mismatch" \
    "description mismatch" \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-uniformity

  rm -rf "$tmp_dir"
}

# 12. Negative / description: a plugin absent from marketplace.json exits non-zero.
test_missing_description_entry_fails() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin" "$tmp_dir/plugins/orphan/.claude-plugin"

  printf '{"name":"orphan","version":"1.0.0","description":"x","author":{"name":"T"}}\n' \
    > "$tmp_dir/plugins/orphan/.claude-plugin/plugin.json"
  printf '{"name":"t","plugins":[{"name":"alpha","version":"1.0.0","description":"x","source":"./plugins/alpha"}]}\n' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_output_contains \
    "missing-description: output flags plugin absent from marketplace" \
    "not found in marketplace.json" \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$tmp_dir/plugins/orphan/.claude-plugin/plugin.json" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-uniformity

  rm -rf "$tmp_dir"
}

# 13. Positive / description: matching descriptions exit 0.
test_good_description_passes() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/.claude-plugin" "$tmp_dir/plugins/alpha/.claude-plugin"

  printf '{"name":"alpha","version":"1.0.0","description":"Same description","author":{"name":"T"}}\n' \
    > "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json"
  printf '{"name":"t","plugins":[{"name":"alpha","version":"1.0.0","description":"Same description","source":"./plugins/alpha"}]}\n' \
    > "$tmp_dir/.claude-plugin/marketplace.json"

  assert_exit "good-description: matching descriptions exit 0" 0 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-versions "$tmp_dir/plugins/alpha/.claude-plugin/plugin.json" \
      --marketplace "$tmp_dir/.claude-plugin/marketplace.json" \
      --skip-sections --skip-versions --skip-uniformity

  rm -rf "$tmp_dir"
}

# 14. Negative / skill ref: a locally-owned prefix naming no skill exits non-zero
test_skill_ref_fails() {
  assert_exit "bad-skill-ref: non-zero exit for a dangling local reference" 1 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-skill-refs "$EXAMPLES/skill-refs/dangling.md" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity
}

# 15. Negative / skill ref: the failure names the reference and its line
test_skill_ref_message() {
  assert_output_contains \
    "bad-skill-ref: output names the unresolvable reference" \
    "tasks:tasks-nonexistent" \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-skill-refs "$EXAMPLES/skill-refs/dangling.md" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity
}

# 16. Positive / skill ref: a real skill and a real agent both resolve
test_skill_ref_passes() {
  assert_exit "good-skill-ref: skill and agent references exit 0" 0 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-skill-refs "$EXAMPLES/skill-refs/resolving.md" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity
}

# 17. Positive / skill ref: external plugins, non-reference colon pairs, and a
#     marked counter-example are all left alone
test_skill_ref_ignores_foreign() {
  assert_exit "skill-ref-scope: external and non-reference pairs exit 0" 0 \
    python3 "$SCRIPT" \
      --repo-root "$REPO_ROOT" \
      --check-skill-refs "$EXAMPLES/skill-refs/not-references.md" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity
}

# 18. Skill refs: a full scan reads what git lists, not what sits on disk.
#     Regression: walking the filesystem also read sibling checkouts under
#     .claude/worktrees/ and globally-ignored scratch directories, so a stale
#     reference in either failed a check about this tree. CI never saw it — a
#     fresh clone has neither.
test_skill_ref_scans_listed_only() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/plugins/tasks/skills/tasks-core"
  printf -- '---\nname: tasks-core\n---\n' > "$tmp_dir/plugins/tasks/skills/tasks-core/SKILL.md"
  printf '# tracked\n\nLoad `tasks:tasks-core`.\n' > "$tmp_dir/tracked.md"
  printf 'scratch/\n' > "$tmp_dir/.gitignore"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A
  # A nested checkout and an ignored directory, each with a reference that does not resolve.
  git init -q "$tmp_dir/.claude/worktrees/old"
  printf '# stale\n\nLoad `tasks:tasks-gone`.\n' > "$tmp_dir/.claude/worktrees/old/stale.md"
  mkdir -p "$tmp_dir/scratch"
  printf '# stale\n\nLoad `tasks:tasks-gone`.\n' > "$tmp_dir/scratch/note.md"

  assert_exit "skill-ref-listed: nested checkout and ignored markdown are not scanned" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-layout

  # A new doc not yet added must fail, or the assertion above would also pass
  # against a check that scanned nothing at all.
  printf '# stale\n\nLoad `tasks:tasks-gone`.\n' > "$tmp_dir/new.md"
  assert_exit "skill-ref-listed: an untracked doc that is not ignored is scanned and fails" 1 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity

  rm -rf "$tmp_dir"
}

# 19. Section refs: a full scan reads what git lists, as Check E does (test 18).
#     Regression: Check A walked the filesystem, so a stale reference in a
#     sibling checkout under .claude/worktrees/ failed a check about this tree.
test_section_ref_scans_listed_only() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  printf '# Guide\n\n## Quick Start\n' > "$tmp_dir/guide.md"
  printf '# Ref\n\nSee the Quick Start section in guide.md.\n' > "$tmp_dir/tracked.md"
  printf 'scratch/\n' > "$tmp_dir/.gitignore"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A
  # A nested checkout and an ignored directory, each with a reference that does not resolve.
  git init -q "$tmp_dir/.claude/worktrees/old"
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n' > "$tmp_dir/.claude/worktrees/old/stale.md"
  mkdir -p "$tmp_dir/scratch"
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n' > "$tmp_dir/scratch/note.md"

  assert_exit "section-ref-listed: nested checkout and ignored markdown are not scanned" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  # A new doc not yet added must fail, or the assertion above would also pass
  # against a check that scanned nothing at all.
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n' > "$tmp_dir/new.md"
  assert_exit "section-ref-listed: an untracked doc that is not ignored is scanned and fails" 1 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 20. Section refs: examples/ and notes/ match on the path below the repo root.
#     Regression: Check A matched the absolute path, so a clone under a directory
#     named notes/ scanned no file and passed.
test_section_ref_under_notes_parent() {
  local tmp_dir repo
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  repo="$tmp_dir/notes/repo"
  mkdir -p "$repo/docs"
  printf '# Guide\n\n## Quick Start\n' > "$repo/docs/guide.md"
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n' > "$repo/docs/ref.md"
  git -C "$repo" init -q
  git -C "$repo" add -A

  assert_exit "section-ref-notes-parent: a broken reference still fails" 1 \
    python3 "$SCRIPT" --repo-root "$repo" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  # A literal pathspec setting must not empty the file list.
  assert_exit "section-ref-literal-pathspecs: a broken reference still fails" 1 \
    env GIT_LITERAL_PATHSPECS=1 python3 "$SCRIPT" --repo-root "$repo" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 21. Section refs: a tracked file deleted on disk but not staged is skipped,
#     not reported as unreadable.
test_section_ref_skips_deleted_tracked() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  printf '# Guide\n\n## Quick Start\n' > "$tmp_dir/guide.md"
  printf '# Ref\n\nSee the Quick Start section in guide.md.\n' > "$tmp_dir/ref.md"
  printf '# Old\n' > "$tmp_dir/old.md"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A
  rm "$tmp_dir/old.md"

  assert_exit "section-ref-deleted: a tracked file gone from disk is skipped" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 22. Section refs: a root that an enclosing checkout does not track is walked.
#     Regression: git listed nothing for it, and the scan passed with no file read.
test_section_ref_walks_untracked_nested_root() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  git -C "$tmp_dir" init -q
  mkdir -p "$tmp_dir/inner"
  printf '# Guide\n\n## Quick Start\n' > "$tmp_dir/inner/guide.md"
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n' > "$tmp_dir/inner/ref.md"

  assert_exit "section-ref-nested-root: a broken reference still fails" 1 \
    python3 "$SCRIPT" --repo-root "$tmp_dir/inner" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

test_section_ref_in_nested_fence() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  printf '# Guide\n' > "$tmp_dir/guide.md"
  printf '# Ref\n\n````\n```\nSee the Gone Away section in guide.md.\n```\n````\n' > "$tmp_dir/ref.md"

  assert_exit "section-ref-nested-fence: a reference in a fence nested in a longer one is not read" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

test_summary_counts_failures() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  printf '# Guide\n' > "$tmp_dir/guide.md"
  printf '# Ref\n\nSee the Gone Away section in guide.md.\n\nSee the Lost Part section in guide.md.\n' > "$tmp_dir/ref.md"

  assert_output_contains "summary: two failures of one check count as two failures" "2 failure(s) found." \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 23. Plugin-root layout: a folder the OVERVIEW.md layout does not list fails, in a
#     git checkout and in a walked tree; a listed one passes.
test_layout_unlisted_folder() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/docs" "$tmp_dir/plugins/p/skills/s" "$tmp_dir/walked"
  printf '# Overview\n\n## Plugin directory layout\n\n```text\nplugins/<plugin-name>/\n  skills/   # skills\n```\n\n## Finding things\n\n```\n  libexec/\n```\n' \
    > "$tmp_dir/docs/OVERVIEW.md"
  printf -- '---\nname: s\n---\n' > "$tmp_dir/plugins/p/skills/s/SKILL.md"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A

  assert_exit "layout-listed: a listed plugin-root folder passes" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  mkdir -p "$tmp_dir/plugins/p/libexec"
  printf '#!/bin/sh\n' > "$tmp_dir/plugins/p/libexec/tool"
  assert_output_contains "layout-unlisted: names the unlisted folder" "plugins/p/libexec/: the Plugin directory layout" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  cp -R "$tmp_dir/docs" "$tmp_dir/plugins" "$tmp_dir/walked/"
  printf 'not a plugin\n' > "$tmp_dir/walked/plugins/README"
  assert_output_contains "layout-walked: an unlisted folder fails in a tree git does not track" "plugins/p/libexec/: the Plugin directory layout" \
    python3 "$SCRIPT" --repo-root "$tmp_dir/walked" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 24. Claude Code config path: a plugin file that names ~/.claude fails, with its
#     file and line; the ${CLAUDE_CONFIG_DIR:-$HOME/.claude} form passes.
test_config_path() {
  local tmp_dir
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/plugins/p/skills/s"
  # shellcheck disable=SC2016
  printf 'Run find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects".\n' > "$tmp_dir/plugins/p/skills/s/SKILL.md"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A

  assert_exit "config-path: the CLAUDE_CONFIG_DIR form passes" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-layout --skip-cross-plugin-calls

  printf 'Read ~/.claude/settings.json.\n' >> "$tmp_dir/plugins/p/skills/s/SKILL.md"
  assert_output_contains "config-path: names the file and line of a bare ~/.claude" "plugins/p/skills/s/SKILL.md:2: names ~/.claude" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" \
      --skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-layout --skip-cross-plugin-calls

  rm -rf "$tmp_dir"
}

# 25. Calls of another plugin's skill: a call in plain words passes, and so do a step
#     of the caller's own plugin, a quote the target does not hold, one-word quotes, and
#     a table row of its own; "its step <n>" and a phrase quoted from the target fail,
#     wrapped over a line too, with the file and line; a file it cannot read is named.
test_cross_plugin_call() {
  local tmp_dir skill
  tmp_dir=$(mktemp -d) || { printf 'FAIL: mktemp -d unavailable — fixture not built\n'; exit 1; }
  mkdir -p "$tmp_dir/plugins/a/skills/x" "$tmp_dir/plugins/b/skills/y" "$tmp_dir/plugins/b/skills/z"
  printf -- '---\nname: x\n---\n\n## Resume a session\n\nReport "conversation gone" or "directory gone".\n' > "$tmp_dir/plugins/a/skills/x/SKILL.md"
  printf -- '---\nname: z\n---\n' > "$tmp_dir/plugins/b/skills/z/SKILL.md"
  skill="$tmp_dir/plugins/b/skills/y/SKILL.md"
  printf -- '---\nname: y\n---\n\nCall the Skill tool with `a:x`, and ask it to resume the session.\n\n- Call `b:z` and follow its step 2.\n- Call `a:x` and say "the session is back".\n- Call `a:x`; where it reports "done" or "failed", go on.\n\n| Call `a:x` | ok |\n| other | say "Resume a session" |\n' > "$skill"
  git -C "$tmp_dir" init -q
  git -C "$tmp_dir" add -A

  local skips=(--skip-sections --skip-versions --skip-descriptions --skip-uniformity --skip-skill-refs --skip-layout --skip-config-path)
  assert_exit "cross-plugin-call: a call in plain words passes" 0 \
    python3 "$SCRIPT" --repo-root "$tmp_dir" "${skips[@]}"

  printf -- '- Call `a:x` and follow its "Resume a session" section.\n' >> "$skill"
  assert_output_contains "cross-plugin-call: names a phrase quoted from the target" "plugins/b/skills/y/SKILL.md:13: names a step or the words of a:x" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" "${skips[@]}"

  printf -- '- Call `a:x`.\n  At its step 3, stop.\n' >> "$skill"
  assert_output_contains "cross-plugin-call: names its step <n> on its own line" "plugins/b/skills/y/SKILL.md:15: names a step or the words of a:x" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" "${skips[@]}"

  printf -- '- Call `a:x`; where it reports "conversation\n  gone", stop.\n' >> "$skill"
  assert_output_contains "cross-plugin-call: names a quoted phrase that wraps a line" "plugins/b/skills/y/SKILL.md:16: names a step or the words of a:x" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" "${skips[@]}"

  printf '\xff\n' > "$tmp_dir/plugins/a/skills/x/extra.md"
  assert_output_contains "cross-plugin-call: reports a file it cannot read" "plugins/a/skills/x/extra.md: cannot read" \
    python3 "$SCRIPT" --repo-root "$tmp_dir" "${skips[@]}"

  rm -rf "$tmp_dir"
}

# ── run all tests ─────────────────────────────────────────────────────────────

test_live_repo_passes
test_live_repo_resolves_refs
test_bad_section_ref_fails
test_bad_section_ref_message
test_bad_version_fails
test_bad_version_message
test_good_section_ref_passes
test_good_version_passes
test_version_uniformity_fails
test_version_uniformity_passes
test_bad_description_fails
test_missing_description_entry_fails
test_good_description_passes
test_skill_ref_fails
test_skill_ref_message
test_skill_ref_passes
test_skill_ref_ignores_foreign
test_skill_ref_scans_listed_only
test_section_ref_scans_listed_only
test_section_ref_under_notes_parent
test_section_ref_skips_deleted_tracked
test_section_ref_walks_untracked_nested_root
test_section_ref_in_nested_fence
test_summary_counts_failures
test_layout_unlisted_folder
test_config_path
test_cross_plugin_call

printf '\n'
printf 'Results: %d passed, %d failed\n' "$PASS" "$FAIL"

[[ "$FAIL" -eq 0 ]] || exit 1
