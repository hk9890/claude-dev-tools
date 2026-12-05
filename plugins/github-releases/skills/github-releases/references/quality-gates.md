# Quality Gates

Pre-release validation checklist.

## Gate 1: Clean Working Tree

```bash
# Tracked changes. Use status --porcelain, not `git diff-index --quiet`: a merely stale
# index (a file touched but not modified) makes diff-index report a difference that
# is not one, failing the gate on a clean tree.
[ -z "$(git status --porcelain --untracked-files=no)" ] || echo "FAIL: uncommitted changes"

# Untracked files — informational, not a failure: build output and local scratch are
# normal. Read the list and decide whether anything in it belongs in the release.
git ls-files --others --exclude-standard
```

Then confirm you are **on** the default branch, not merely holding identical content — the
sync check below compares trees, so it passes from any branch whose content matches:

```bash
# Derive in-block: each Bash call is a fresh shell, so a DEFAULT_BRANCH set by
# release-workflow.md Phase 1 is not in scope here. Same sequence as that derivation.
git remote set-head origin -a >/dev/null 2>&1
DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}
[ "$(git rev-parse --abbrev-ref HEAD)" = "$DEFAULT_BRANCH" ] || echo "FAIL: not on $DEFAULT_BRANCH"
```

Then verify sync with the remote default branch — derive `DEFAULT_BRANCH` and diff as in [release-workflow.md — Phase 1](release-workflow.md).

## Gate 2: Tests Pass

Run the project's full test suite — unit, integration, and E2E tests — with the commands established in Phase 2 of [release-workflow.md](release-workflow.md); every suite must pass. If unsure, ask the user.

## Gate 3: Build Succeeds

Build the project with the build command established in Phase 2 of [release-workflow.md](release-workflow.md). If unsure, ask the user.

## Gate 4: Lint Passes

Run the project's linter with the command established in Phase 2 of [release-workflow.md](release-workflow.md). If the project configures no linter, record that and move on — but check before concluding it has none, since a linter often gates CI without being named in the release docs.

## Gate 5: CI Status

```bash
# The runs of HEAD, the commit under test, not the newest runs on any branch
gh run list --commit "$(git rev-parse HEAD)" --json name,status,conclusion
```

The gate passes when the newest run of each workflow `name` has `status` `completed` and `conclusion` `success`, `skipped` or `neutral`. For a run in progress, list again after a few minutes. With no run listed, ask the user whether the project runs CI on this branch; with none, record that and move on. Never pass the gate on a run of another commit. A run with any other conclusion holds the release. Where it only needs a re-run (cancelled, timed out, or a flaky job), ask the user, run `gh run rerun <run-id> --failed`, and check this gate again. Otherwise report it and hold the release: the fix lands through the project's normal change flow, not from this skill, and the release starts again from Gate 1 on the new HEAD. Where the version bump is already on the default branch, keep that version: do not bump again.
