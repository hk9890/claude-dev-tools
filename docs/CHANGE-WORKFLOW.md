# Change Workflow

How a change lands here: commit conventions, branch naming, and the PR flow.

## Commits and branches

Call the Skill tool with `commit-commands:commit` (or `commit-commands:commit-push-pr`) for the standard flow. **Local delta:** one logical change per commit; imperative present tense ("Add X", "Fix Y", "Remove Z").

`master` is the protected main branch — no direct pushes from any actor. Branch off it with a prefixed slug that says what the branch does (`docs/feature-branch-policy`): `fix/`, `feat/`, `docs/`, `chore/`. Prefixing an issue or task ID is allowed but never required — nothing here parses it.

## Before each push

Run every [gate in TESTING.md](TESTING.md#gates) that applies; each must pass.

## Pull requests

Every change lands through a PR:

1. Branch off `master` per the convention above.
2. Push the branch to `origin` and open a PR. Where Plugin-Structure-Check ran, put its summary line and the commit it ran on in the PR body: the validator is an agent, so no CI job can enforce it and nothing audits it afterwards.
3. Review it: call the Skill tool with `worktree-flow:worktree-review` and the argument `<pr>`, against [REVIEWING.md](REVIEWING.md); `/worktree-flow:worktree-ship` runs it.
4. Stop at the reviewed PR: the user merges it once all five CI jobs are green ([TESTING.md](TESTING.md)), with `/worktree-flow:worktree-merge <pr>`, which also removes the worktree and the merged branches, or with `gh pr merge <pr> --merge --match-head-commit <reviewed-sha>`.
