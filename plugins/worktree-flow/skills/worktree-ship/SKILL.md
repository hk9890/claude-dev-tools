---
name: worktree-ship
description: "Ship a change from a worktree to an open, reviewed PR, then stop for /worktree-flow:worktree-merge."
user-invocable: true
disable-model-invocation: true
argument-hint: "[change-to-make]"
---

**Ship this change as a reviewed PR:** $ARGUMENTS

With no argument, ship **the change the user stated or approved in this conversation**, else the change the checkout holds. A run can resume: skip each step whose result already stands for the current tree. A worktree-isolated session refuses a command it cannot verify, such as one with `$(...)`, a variable or a computed path: in a worktree, write each command with literal arguments; on a refusal, rewrite it as plain calls that do the same (`git -C <dir>` for a `cd`), and for a command this skill or its references say to run as one, stop and ask the user. The project's own change rules win over this skill. On a forge other than GitHub, run each `gh` step with the forge CLI the project documents; with none documented, or where that CLI cannot read the PR's state, stop and ask the user.

## 1. Read the project's change rules

Record from the project's workflow docs (AGENTS.md or CLAUDE.md routing, a change-workflow or contributing doc, a PR template): the remote and its `<base-branch>` (else the remote's default branch), the branch naming, the setup a fresh checkout needs, the **gates** a PR needs green, how to run the product by hand, and the commit style.

Where the change names tracker issues (`#N`, an issue URL, a taskmgr id), resolve each one before step 2 names the worktree. For taskmgr, where `tasks:tasks-core` is in your available skills, call the Skill tool with it, even where it loaded earlier in this session. Read each issue from the tracker, state its title, and take its body as the spec; where a reference could name more than one issue, or none, ask the user. Where you cannot read the tracker (taskmgr without `tasks:tasks-core`, or no CLI for it), ask the user for each issue's title and text.

Done when each item above is recorded, and each named issue has a stated title and a spec.

## 2. Enter a worktree

Where `git rev-parse --path-format=absolute --git-dir` and `git rev-parse --path-format=absolute --git-common-dir` print different paths, the session is in a worktree: stay. Look its PR up with `gh pr view <upstream-branch>`, the upstream without the remote name. With no upstream there is no PR yet. Where the PR is `MERGED` or `CLOSED`, stop: a new change needs a new worktree.

From the main checkout, choose a kebab-case `<worktree-name>`. Where the **dirty check** `git --no-literal-pathspecs status --porcelain --untracked-files=all -- ':/' ':(top,exclude).claude/worktrees'` prints a line, or `git rev-list @{upstream}..HEAD` does where the branch has an upstream, or `git log --oneline HEAD --not --remotes` does on a branch other than `<base-branch>` with no upstream, or a `worktree-ship-stray/*` branch exists, read [the stray-work move](references/stray-work.md) and do its **Ask first** and **Move out**: work that belongs to the change leaves the main checkout before `EnterWorktree`. Call `EnterWorktree` with the name before you start any subagent: a subagent that runs while the session enters a worktree loses its Bash. Where the change goes to an open PR the user named, read `gh pr view <pr-number> --json state,isCrossRepository,headRefName,headRefOid`: where `state` is `OPEN`, `isCrossRepository` is false, `git worktree list` shows `headRefName` in no checkout, and this run moved no stray work out, run `gh pr checkout <pr-number>` in the new worktree; else ask the user.

In the worktree, where this run moved stray work out or continued a move, or where `git branch --list 'worktree-ship-stray/<worktree-name>'` prints a branch, with the last path segment of `git rev-parse --show-toplevel` as the name, do the **Bring in** of [the stray-work move](references/stray-work.md). Then run the setup.

Done when the session is in a worktree, the setup has run there, that `git branch --list` prints nothing, and, where this step ran `gh pr checkout`, HEAD is on that PR's branch and `git merge-base --is-ancestor <headRefOid> HEAD` succeeds.

## 3. Implement

Where the change implements tracker issues, mark each one in progress before the first edit; where step 1 could not read the tracker, report the issue as not marked. Make the change and its tests.

## 4. Prove it

Run every gate until it is green. Then run the product by hand the way the project documents, else call the Skill tool with `run`, even where it loaded earlier in this session, and use the change the way its user reaches it. Keep each command and its result for the PR body. A script or test that calls the changed code directly is no drive. Skip a gate or drive only after its command failed here because this machine lacks something, or where the docs or the user rule it out; a drive also where the change touches nothing that runs. Report it as skipped with the error or reason, never as passed. A gate that fails on the base branch too: stop and ask the user before you fix it.

Done when each gate and drive is green, skipped, or red on the base branch too with the user's answer to go on.

## 5. Open the PR

Commit in the project's style, and push with upstream tracking under the project's branch naming, or, where HEAD's upstream is an open PR's head branch, to that branch. Write the body in the shape of [the PR body template](references/pr-body.md) and open the PR against the base branch, or update the body of the PR step 2 looked up; on a PR where `gh pr view <pr-number> --json author --jq .author.login` is not `gh api user --jq .login`, keep the author's text: add your body below a line `<!-- worktree-ship -->`, and in each later edit change only what is below that line in the body as it is then. `gh` prints hints on stderr: take `<pr-number>` as the digits at the end of the PR's URL, and read a body you edit with `gh pr view <pr-number> --json body --jq .body > <file>`, a file outside the checkout, with stderr kept out of it. Stop where that fails: the edit would wipe the body.

## 6. Review

Call the Skill tool with `worktree-flow:worktree-review <pr-number>`, even where it loaded earlier in this session. Where it pushed fixes, update the parts of the body they made stale.

Done when that call ran to its end for the PR's current head, or stopped with a reason you report, and the body matches the fixes it pushed. A rules review or `code-review` you start yourself is not that call.

## 7. Report and stop

Report the PR URL, the worktree path, each gate and drive with its result, each step skipped, stray work left on the main checkout, each issue not marked, the next step (the user starts `/worktree-flow:worktree-merge`), and last the review: the **Decided** and **Needs you** lists of `worktree-review`, in their form, and why it stopped where it did not finish. Add to **Decided** each choice of behaviour that you made while you implemented the change and the request left open, with its alternative. Stay in the worktree.
