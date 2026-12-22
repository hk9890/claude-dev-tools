# Release Workflow

Detailed per-phase instructions for executing a release. Use alongside the checklist in the main skill.

## Phase 1 — Prerequisites

Before proceeding verify all gates pass:

- `command -v gh` — GitHub CLI must be installed
- `gh auth status` — GitHub CLI must be authenticated
- No uncommitted tracked changes, and you are on the default branch — releases are cut from it. [quality-gates.md — Gate 1](quality-gates.md#gate-1-clean-working-tree) owns both checks, and says why an untracked file does not fail the first
- After `git fetch origin`, the local branch must be in sync with the remote default branch. Derive it — with a fallback for when `origin/HEAD` is not set locally (fresh `git init`, shallow/CI checkouts, new worktrees) — and diff against it:

  ```bash
  git fetch origin                                # without this the compare below
                                                  # reads a stale remote-tracking ref
                                                  # and passes on an out-of-date branch
  git remote set-head origin -a >/dev/null 2>&1   # fetch does NOT refresh origin/HEAD, and a
                                                  # stale value is non-empty so the fallback
                                                  # below never fires — a renamed default
                                                  # branch would be compared against silently
  DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
  DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}
  git diff HEAD "origin/$DEFAULT_BRANCH" --stat   # expect no differences
  ```

See [quality-gates.md](quality-gates.md) for full gate details including CI status checks.

## Phase 2 — Read project release guide

Check for `docs/RELEASING.md`. If it exists:

- Read it in full before proceeding
- Use its commands for tests, build, lint, version bumping, release and verification in every later phase

If no `docs/RELEASING.md` exists, note that a project guide is missing, and find the test, build, lint and version-bump commands in the project itself; where several candidates exist, ask the user which one the release uses.

## Phase 3 — Quality gates

Run tests, build, and lint as defined in `docs/RELEASING.md` or as applicable to the project:

- All test suites must pass with zero failures
- Build must succeed
- Linter must pass (if applicable)

See [quality-gates.md](quality-gates.md) for the full checklist.

## Phase 4 — Documentation check

Verify version consistency across all project files that reference the version number. At this point the files still carry the *current* version — the pass criterion is that they all agree with each other, not that they match the release version.

See [documentation-checklist.md](documentation-checklist.md) for the full checklist, and for what the criterion covers after a pre-release.

## Phase 5 — Version bump

Determine the new version using semver rules, and the tag form: `v<version>`, unless the project's release guide or the trigger of its tag pipeline uses another. Use that form in place of `v<version>` in every command from here on. Check that the version is free: `git ls-remote origin refs/tags/v<version>` prints nothing, and `gh release view v<version>` reports "release not found". Where either finds it, ask the user for another version. Then update all version references in project files. Afterwards re-run the Phase 4 consistency check — now every reference must match the *release* version. For a pre-release, [Pre-release Versions](version-management.md#pre-release-versions) narrows both.

See [version-management.md](version-management.md) for semver rules and which files to update.

## Phase 6 — Commit and push the version bump

The tag must point at a commit that contains the version bump. Commit the Phase 5 changes and push them to the default branch before tagging. Where a tag pipeline reads the release notes from a file in the repository ([Phase 7](#phase-7--create-github-release)), write them into that file first and commit it with the bump:

```bash
# Re-derive in case this runs in a fresh shell (same sequence as Phase 1)
git remote set-head origin -a >/dev/null 2>&1   # refresh origin/HEAD; plain fetch does NOT,
                                                # so a renamed default branch stays stale here
DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}

git add <bumped version files>   # and the notes file, where CI reads the notes from one
git commit -m "Bump version to <version>"
git push origin "$DEFAULT_BRANCH"

# Re-verify: no uncommitted tracked changes, in sync with remote
git status --porcelain --untracked-files=no   # expect empty
git diff HEAD "origin/$DEFAULT_BRANCH" --stat   # expect no differences
```

If the project's `docs/RELEASING.md` prescribes its own commit/push procedure (e.g. a version-bump PR), follow that instead — but never proceed to Phase 7 with the bump uncommitted or unpushed. That path needs its own check: the bump lands via a server-side merge, so no local push updates the remote-tracking ref and the re-verify above would report a spurious difference. Fetch first, then confirm the merged bump is actually on the remote default branch:

```bash
# Derive in-block: each Bash call is a fresh shell, and this path skips the block above,
# so nothing has set DEFAULT_BRANCH. Same sequence as that derivation.
git remote set-head origin -a >/dev/null 2>&1
DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}

git fetch origin
# Assert the REMOTE's copy carries the release version. Diffing the working tree against
# the remote answers a different question: it passes when the PR was never merged and the
# agent is back on a stale local default, and fails when the merge succeeded but the local
# branch has not caught up.
git show "origin/$DEFAULT_BRANCH:<a version file>" | grep -q "<the release version>" \
  || echo "FAIL: origin/$DEFAULT_BRANCH does not carry the release version — do not tag"
```

Gate 5 ran before the bump, so run [Gate 5](quality-gates.md#gate-5-ci-status) again on the bump commit before Phase 7 tags it. On the version-bump-PR path, first bring HEAD to that commit: `git checkout <default branch>`, then `git pull --ff-only origin <default branch>`. Its runs can take a minute to appear after the push: list again before you ask the user.

Where the project has no CI, run Gates 2 to 4 once more on the bump commit instead, and treat a failure as Gate 5 says. Offer the user to run them on a clean checkout of that commit, which shows a dependency on files that only this checkout has.

## Phase 7 — Create GitHub release

Read the project's CI config for a pipeline that a tag push starts and that creates the GitHub
release. Where one exists, CI creates the release, and the source of its notes decides who writes
them:

- CI generates them, for example with `--generate-notes`: write none.
- CI reads them from a file in the repository: Phase 6 committed them. Check that
  `git show "HEAD:<notes file>"` prints them.
- CI reads them from the tag message: write them to a notes path as below, and tag with
  `git tag -a v<version> --cleanup=whitespace -F "<the printed notes path>"`.
- CI sets no notes: write them to a notes path as below, and once the run succeeds, add them with
  `gh release edit v<version> --notes-file "<the printed notes path>"`.

Then tag, with `git tag v<version>` unless the notes go into the tag message, run
`git push origin v<version>`, and wait for the pipeline's run to complete:
`gh run list --workflow=<release workflow> --commit "$(git rev-parse HEAD)"` prints its `<run-id>`.
Once it succeeds, go to Phase 8.

Where the run fails, show the user the failure. Once the user has fixed a cause outside the commit,
such as a secret, and agrees, run `gh run rerun <run-id> --failed` and wait again. A fix that needs
a commit goes into a new patch version. Where no run starts, see
[Workflow not triggering](troubleshooting.md#workflow-not-triggering).

Where no such pipeline exists, create the release here, as follows.

Write the release notes first, then create the release from them. Writing them is its own
tool call, so print the path and substitute it literally afterwards — a variable assigned
here is gone by the next `Bash` call. `<session-tmp>` is your scratchpad directory, or
`${TMPDIR:-/tmp}` where the session has none.

```bash
# Reserve a notes path outside the repo, and print it
mktemp "<session-tmp>/release-notes-XXXXXX"
```

Write the structured notes to the printed path. Where `mktemp` fails or Write refuses the path,
remove any printed file and stop before the tag: tell the user the reason, that the version bump
is already pushed, and that the release resumes at Phase 7 with the same version once a path is
writable. Once Write succeeds, run this, with the flag that
[Pre-release Versions](version-management.md#pre-release-versions) adds for a pre-release. Where the
release ships assets, first build them from the commit you tag, and add the path of each one after
`gh release create v<version>`:

```bash
# Tag the release and create it from the notes; a failed step stops the chain
git tag v<version> \
  && git push origin v<version> \
  && gh release create v<version> --title "v<version>" --notes-file "<the printed notes path>" \
  && rm "<the printed notes path>"
```

See [release-notes-guide.md](release-notes-guide.md) for the required release notes format.

## Phase 8 — Post-release verification

```bash
# Confirm that the release is live, with the intended title, notes, assets and pre-release flag
gh release view v<version>
```

## Phase 9 — Cleanup

Run any post-release steps the project's `docs/RELEASING.md` specifies (announcements, version-file rollover). Skip if it defines none.
