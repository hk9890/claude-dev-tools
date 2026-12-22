# Troubleshooting

## gh CLI

Where `gh` is missing or not signed in, ask the user to install it (https://cli.github.com/) or to run `gh auth login` in their own terminal: the login is interactive. A 403 on a push or a release usually means that the token lacks the `repo` scope (`gh auth status`) or that branch protection blocks the user's role.

## Git Issues

### Dirty working tree

Run `git status` and show the user the uncommitted changes. They land through the project's normal change flow, or the user sets them aside (`git stash push -u -m pre-release`) and restores them after the release; untracked files are handled as Gate 1 says.

### Tag already exists

Phase 5 rules out a version that is taken, so this tag is from an earlier try of Phase 7.

```bash
git ls-remote origin refs/tags/v1.2.3 'refs/tags/v1.2.3^{}'  # the remote tag's commit: the ^{} line, else the plain line
git rev-parse HEAD
```

- No remote tag: the local tag is left over. Tag HEAD again with Phase 7's `git tag` command and `-f`, the tag message included where CI reads the notes from it, then go on with Phase 7 from `git push origin v1.2.3`.
- The remote tag is on HEAD: the earlier try pushed it. Skip the tag and the push. Where CI creates the release ([Phase 7](release-workflow.md#phase-7--create-github-release)), continue there from the wait for its run, which may already have failed. Otherwise, where `gh release view v1.2.3` finds a release, put the notes on it with `gh release edit v1.2.3 --notes-file "<the printed notes path>"`; else run Phase 7's `gh release create`. Then go on with Phase 8.
- The remote tag is on another commit: stop and report that commit to the user. Never delete or move a pushed tag.

### Not on default branch

```bash
# Derive in-block: each Bash call is a fresh shell. Same sequence as release-workflow.md, Phase 1.
git remote set-head origin -a >/dev/null 2>&1
DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}
[ -n "$DEFAULT_BRANCH" ] || { echo "FAIL: no default branch — origin/HEAD is unset and origin is unreachable; fix the remote first"; exit 1; }
git checkout "$DEFAULT_BRANCH"
git pull origin "$DEFAULT_BRANCH"
```

### Behind remote

```bash
# Derive in-block: each Bash call is a fresh shell. Same sequence as release-workflow.md, Phase 1.
git remote set-head origin -a >/dev/null 2>&1
DEFAULT_BRANCH=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|origin/||')
DEFAULT_BRANCH=${DEFAULT_BRANCH:-$(git remote show origin | sed -n 's/.*HEAD branch: //p')}
[ -n "$DEFAULT_BRANCH" ] || { echo "FAIL: no default branch — origin/HEAD is unset and origin is unreachable; fix the remote first"; exit 1; }
git pull --rebase origin "$DEFAULT_BRANCH"
```

## CI Issues

### CI not passing

```bash
gh run list --commit "$(git rev-parse HEAD)"
gh run view <run-id> --log-failed
```

Report the failing runs to the user and hold the release, as [Gate 5](quality-gates.md#gate-5-ci-status) says.

### No CI configured

Record that the project has no CI and go on, as [Gate 5](quality-gates.md#gate-5-ci-status) says. The local gates run again only on the version-bump commit ([Phase 6](release-workflow.md#phase-6--commit-and-push-the-version-bump)).

## Release Issues

### Workflow not triggering

```bash
gh workflow list --all   # find the release workflow, and whether it is disabled
gh workflow view <release workflow> --yaml
```

Check that its `on:` trigger matches what the release did, such as a pushed tag that fits the tag pattern. Once the cause is fixed, the pushed tag starts no run by itself. Ask the user how to go on: `gh workflow run <release workflow> --ref v<version>` where the workflow has a `workflow_dispatch` trigger, Phase 7's `gh release create`, or a new patch version.

### Release created but package not published

```bash
gh run list --workflow=<release workflow> --commit "$(git rev-parse 'v<version>^{commit}')"
gh run view <run-id> --log
```

Common causes:
- Missing authentication secrets
- Registry authentication failure
- Package name conflict
