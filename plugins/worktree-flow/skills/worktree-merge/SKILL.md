---
name: worktree-merge
description: "Merge a PR, then remove its worktree, update the default branch, delete the merged branches, and close the issues it resolved."
user-invocable: true
disable-model-invocation: true
argument-hint: "[pr-number] [changes]"
---

**Merge the PR and clean up:** $ARGUMENTS

The project's own merge rules win over this skill. With no PR number, take the PR of the current branch.

1. **Changes first, only where there are any.** Where the user's message asks for a change to the PR, or answers a review question with one, make it and push it. Then call the Skill tool with `worktree-flow:worktree-review <pr>`, even where it loaded earlier in this session, and go on only when it finished with no question for the user; else stop and report. With no such change, go straight to step 2: whether the PR is reviewed enough is the user's decision, and they made it.
2. **Merge.** Wait for CI, then merge with the project's method. Stop and tell the user at a conflict, a branch rule that blocks the merge, or a failed check they have not accepted. Done when the PR is merged, by this run or before it.
3. **Clean up.** Leave the PR's worktree and remove it, delete the merged branches, local and remote, and update the default branch in the main checkout. Lose no work: ask before you delete uncommitted changes, unpushed commits, or ignored files that a build cannot make again. Another session can be using the main checkout: leave its branch and its changes as they are. Done when the worktree and each merged branch is gone and the default branch is current, or each exception has its reason.
4. **Finish.** Run the project's after-merge steps, and close each issue on the PR's **Issues:** line whose criteria the merge meets. Done when each of those issues is closed, or open with its reason, and a report of a few lines says what merged, what was removed or kept, and what became of each issue.
