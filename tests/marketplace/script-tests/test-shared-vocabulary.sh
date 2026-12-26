#!/usr/bin/env bash
# test-shared-vocabulary.sh — pin the places this marketplace deliberately
# duplicates prose, so a one-sided edit fails instead of drifting quietly.
#
# 1. decision-split.md exists twice, in project-auto-work and project-review.
#    Plugins install independently, so each owns its copy and names no other
#    plugin's. This repo test, not either plugin, keeps the settled and open rows
#    the same, so both plugins sort a finding alike. They had drifted before:
#    project-review's `open` gained "it changes a name people type" and
#    project-auto-work's did not.
#
# 2. worktree-flow states the test for a reviewed PR head once, in
#    worktree-review. worktree-ship used to carry a second copy to skip its own
#    steps on a resumed run; it now calls worktree-review, which skips a head it
#    reviewed. These checks stop worktree-ship from growing that copy back.
#
# 3. worktree-ship names the issues a PR resolves on the **Issues:** line of
#    pr-body.md, and worktree-merge closes them after the merge.
#
# 4. instruction-writing states which PRs need no review, and worktree-review obeys
#    it. Each plugin owns its copy, so this test keeps the two exceptions the same.
#
# 5. The guards of revier and web-dev each read a Bash command with their own copy of
#    one parser. Eight constants must stay equal as text. WRAPPER is left out on
#    purpose: `revier each --` runs its arguments, and web-dev lets `command -v` pass.
#
# 6. history.py (project-review) and past-tasks.py (instruction-writing) each decide
#    what the user typed in a transcript record. They must keep and drop the same
#    records, except where the list below states a deliberate difference.
#
# Exit codes: 0 — all assertions passed; 1 — one or more failed.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

# ── 1. The settled/open vocabulary, one row at a time ────────────────────────
AW="$REPO_ROOT/plugins/project-auto-work/references/decision-split.md"
RV="$REPO_ROOT/plugins/project-review/references/decision-split.md"

for f in "$AW" "$RV"; do
  [[ -f "$f" ]] || fail "missing $f"
done

if [[ -f "$AW" && -f "$RV" ]]; then
  for kind in settled open; do
    a=$(grep -F "| **${kind}** |" "$AW")
    b=$(grep -F "| **${kind}** |" "$RV")
    if [[ -z "$a" || -z "$b" ]]; then
      fail "decision-split: no \`${kind}\` row in one of the two copies"
    elif [[ "$a" == "$b" ]]; then
      ok "decision-split: \`${kind}\` is identical in both plugins"
    else
      fail "decision-split: \`${kind}\` differs between the plugins — edit both or they drift
     project-auto-work: ${a}
     project-review:    ${b}"
    fi
  done
fi

# ── 2. The test for a reviewed PR head, in worktree-review only ──────────────
SHIP="$REPO_ROOT/plugins/worktree-flow/skills/worktree-ship/SKILL.md"
REVIEW="$REPO_ROOT/plugins/worktree-flow/skills/worktree-review/SKILL.md"

for f in "$SHIP" "$REVIEW"; do
  [[ -f "$f" ]] || fail "missing $f"
done

if [[ -f "$SHIP" && -f "$REVIEW" ]]; then
  phrase='starts with the commit after `through` in the **Review** line'
  if grep -Fq "$phrase" "$REVIEW"; then
    ok "reviewed head: worktree-review states the test"
  else
    fail "reviewed head: worktree-review lost \"${phrase}\""
  fi
  if grep -Fq 'commit after `through`' "$SHIP"; then
    fail "reviewed head: worktree-ship carries its own copy of the test — leave it to worktree-review"
  else
    ok "reviewed head: worktree-ship leaves the test to worktree-review"
  fi
fi

# ── 3. The issues a PR resolves, from worktree-ship to worktree-merge ───────
MERGE="$REPO_ROOT/plugins/worktree-flow/skills/worktree-merge/SKILL.md"
[[ -f "$MERGE" ]] || fail "missing $MERGE"
BODY="$REPO_ROOT/plugins/worktree-flow/skills/worktree-ship/references/pr-body.md"
[[ -f "$BODY" ]] || fail "missing $BODY"

if [[ -f "$BODY" ]]; then
  if grep -q '^\*\*Issues:\*\* <each issue the change resolves' "$BODY"; then
    ok "issues: pr-body.md has the **Issues:** line"
  else
    fail "issues: pr-body.md lost the **Issues:** line worktree-merge reads"
  fi
fi

if [[ -f "$MERGE" ]]; then
  if grep -Fq "**Issues:** line" "$MERGE"; then
    ok "issues: worktree-merge closes the issues of the **Issues:** line"
  else
    fail "issues: worktree-merge lost the **Issues:** line that pr-body.md writes"
  fi
fi

# ── 4. The PRs that need no review ───────────────────────────────────────────
STANDARD="$REPO_ROOT/plugins/instruction-writing/skills/writing-project-docs/references/project-setup.md"
phrase='a Dependabot PR with no commit by anyone else.* a PR that changes only version numbers for a release bump, with the lockfile entries that follow'
for f in "$STANDARD" "$REVIEW"; do
  if grep -q "$phrase" "$f"; then
    ok "no review needed: ${f#"$REPO_ROOT"/} names both exceptions"
  else
    fail "no review needed: ${f#"$REPO_ROOT"/} lost \"${phrase}\""
  fi
done

# ── 5. The shell-parser constants of the two command guards ──────────────────
REVIER_GUARD="$REPO_ROOT/plugins/revier/hooks/register.ts"
WEB_GUARD="$REPO_ROOT/plugins/web-dev/hooks/register.ts"

for name in HEREDOC_BODY NOT_RUN ESCAPED SUBSTITUTION ASSIGNMENT KEYWORD WRAPPER_VALUE_OPTION LEAD; do
  a=$(grep -E "^const ${name} = " "$REVIER_GUARD")
  b=$(grep -E "^const ${name} = " "$WEB_GUARD")
  if [[ -z "$a" || -z "$b" ]]; then
    fail "guard parser: no one-line \`const ${name}\` in one of the two guards"
  elif [[ "$a" == "$b" ]]; then
    ok "guard parser: ${name} is identical in revier and web-dev"
  else
    fail "guard parser: ${name} differs between the guards — edit both or they drift
     revier:  ${a}
     web-dev: ${b}"
  fi
done

# ── 6. What the user typed in a transcript record ────────────────────────────
HISTORY="$REPO_ROOT/plugins/project-review/skills/project-review-docs/scripts/history.py"
PAST_TASKS="$REPO_ROOT/plugins/instruction-writing/skills/writing-prove-change/scripts/past-tasks.py"

if decisions=$(python3 - "$HISTORY" "$PAST_TASKS" <<'EOF'
import importlib.util
import sys


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


user_prose = load("history", sys.argv[1]).user_prose
user_text = load("past_tasks", sys.argv[2]).user_text


def user(content, **fields):
    return {"type": "user", "message": {"content": content}, **fields}


KEPT, DROPPED = True, False
HARNESS_BLOCKS = ["system-reminder", "local-command-stdout", "local-command-stderr", "local-command-caveat",
                  "bash-input", "bash-stdout", "bash-stderr", "attachment", "command-message",
                  "user-prompt-submit-hook", "task-notification"]
# (record, kept by history.py, kept by past-tasks.py)
CASES = {
    "a typed message": (user("fix the tests"), KEPT, KEPT),
    "a typed message beside a harness block":
        (user("fix the tests <system-reminder>x</system-reminder>"), KEPT, KEPT),
    "a skill the user started":
        (user("<command-name>/demo:skill</command-name><command-args>all</command-args>"), KEPT, KEPT),
    "an isMeta record": (user("skill body", isMeta=True), DROPPED, DROPPED),
    "a compaction summary":
        (user("This session is being continued from a previous conversation.", isCompactSummary=True), DROPPED, DROPPED),
    "a subagent prompt": (user("look at this", isSidechain=True), DROPPED, DROPPED),
    "a tool result": (user([{"type": "tool_result", "content": "x"}]), DROPPED, DROPPED),
    "an assistant record": ({"type": "assistant", "message": {"content": "x"}}, DROPPED, DROPPED),
    "an empty message": (user("  "), DROPPED, DROPPED),
    # Deliberate difference: history.py hands every slash command to a classifier, which
    # labels one that starts no work "none"; past-tasks.py has no classifier, and a command
    # that only sets up the session is no task to replay.
    "/clear": (user("<command-name>/clear</command-name>"), KEPT, DROPPED),
}
for tag in HARNESS_BLOCKS:
    CASES[f"a {tag} block alone"] = (user(f"<{tag}>x</{tag}>"), DROPPED, DROPPED)

for label, (record, *expected) in CASES.items():
    got = [user_prose(record) is not None, user_text(record) is not None]
    words = ["kept" if kept else "dropped" for kept in got]
    print("ok" if got == expected else "fail", f"user text: {label} is {words[0]} by history.py, {words[1]} by past-tasks.py")
EOF
); then
  while read -r verdict label; do
    "$verdict" "$label"
  done <<<"$decisions"
else
  fail "user text: the comparison of history.py and past-tasks.py did not run"
fi

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
