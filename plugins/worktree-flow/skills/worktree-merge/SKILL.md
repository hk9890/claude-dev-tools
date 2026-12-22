---
name: worktree-merge
description: "Merge a PR, then remove its worktree, update the default branch, delete the merged branches, and close the issues it resolved."
user-invocable: true
disable-model-invocation: true
argument-hint: "[pr-number] [changes]"
---

**Merge the PR and clean up:** $ARGUMENTS

The project's own merge rules win over this skill. With no PR number, take the PR of the current branch's upstream; where that is missing or the default branch, ask. First check that the project's forge CLI is installed and signed in (`gh auth status` on GitHub); else stop and name what is missing.

1. **Changes first, only where there are any.** Where the user answers review questions and an answer changes the PR, call the Skill tool with `worktree-flow:worktree-review <pr> <answers>`: it applies them. Where they ask for another change, make it in the PR's worktree, run the project's gates, push it, and call the Skill tool with `worktree-flow:worktree-review <pr>`. Call it even where it loaded earlier in this session, and go on only when it finished with no question for the user; else stop and report. With no change, go straight to step 2: whether the PR is reviewed enough is the user's decision, and they made it.
2. **Merge.** Check that the PR's worktree is clean and pushed, wait for CI, then merge the commit whose checks you saw pass (`--match-head-commit`) with the project's method, else the method of its last merged PRs. Right after a push, no reported checks means that they have not started. Leave out `--delete-branch`: it deletes the worktree with its ignored files. Stop and tell the user at unpushed work, a base that is not the default branch, a conflict, a block that lasts, or a failed check they have not accepted. Where the PR is only behind its base, update the branch and wait for CI again: that needs no review. Done when the PR is merged, by this run or before it.
3. **Clean up.** Remove the PR's worktree, delete the PR's local and remote branch, then fetch. Where the main checkout is clean and on the default branch, update it with `git merge --ff-only --no-overwrite-ignore <remote>/<default>`; otherwise another session can be using it, so leave that checkout as it is. `ExitWorktree` needs `discard_changes: true` here, because it counts the merged commits as unsaved. Lose no work: ask first where the worktree holds uncommitted changes, commits that did not merge, ignored files that a build cannot make again, or a task that still runs. Done when the worktree and the PR's branches are gone and the default branch is current, or each exception has its reason.
4. **Finish.** In the main checkout, run the project's install step where the merge changed dependencies, then its after-merge checks. Close each issue the PR resolves, by its **Issues:** line, else its text, where the merge meets the issue's criteria; the close text names each criterion with its result. Done when each check has a result, each of those issues is closed, or open with its reason, and a report of a few lines says what merged, what was removed or kept, how each check ended, and what became of each issue.
