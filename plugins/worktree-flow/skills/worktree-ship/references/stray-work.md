# Stray work

**Stray work** is what the main checkout holds when a run starts there: the uncommitted files and local commits that the checks of the skill's step 2 print. A session inside a worktree cannot run git on another checkout, so the work leaves the main checkout before `EnterWorktree`, on a branch this run owns: `worktree-ship-stray/<worktree-name>`. That branch is also the mark a stopped run leaves. The **dirty check** is the `git status` command of the skill's step 2.

## Ask first

Stop and ask the user, with nothing moved yet, and wait for the answer: only the user's answer decides whether the work belongs to the change, a look at the files does not. Ask where:

- **The run has an argument, or the user stated or approved a change in this conversation, and the main checkout is on `<base-branch>`.** Show the dirty check and, where the branch has an upstream, `git log --oneline @{upstream}..HEAD`, and ask whether that work belongs to the change. Where it does not, leave it, go on with step 2, and name it in the report.
- **The main checkout is on a branch other than `<base-branch>`** and not on a `worktree-ship-stray/*` one. Show the dirty check and `git log --oneline HEAD --not --remotes`, ask which change to ship, and leave the work on that branch: **Move out** does not run. Where the user wants to ship that work, stop, and say that it ships from its own branch. Else go on with step 2, and name it in the report.
- **A `worktree-ship-stray/*` branch exists.** Show it with `git log --oneline <branch> --not --remotes`, and ask whether this run continues that move. Where it does not, stop: the branch can hold the only copy of the work. Where `<base-branch>` also holds uncommitted files, ask what happens to them first. A continued move takes the worktree's name from the branch, and **Move out** goes on at item 2 on that branch, at item 4 on `<base-branch>`.

With no argument and no change the user stated or approved in this conversation, on `<base-branch>`, and with no such branch, the stray work is the change: move it without a question.

## Move out

In the main checkout, on each entry to this section, a continued move included, first run `{ [ "$(git config --bool core.sparseCheckout)" = true ] && echo sparse; git -c diff.relative=false diff --raw HEAD | grep -E '^:(160000|[0-7]{6} 160000) '; git --no-literal-pathspecs status --porcelain --untracked-files=all -- ':/' ':(top,exclude).claude/worktrees' | grep -E '^\?\? .*/"?$'; true; }`. Where it prints a line, stop and ask the user, and move nothing further: a worktree writes no path outside a sparse cone and holds no content of a submodule or a nested repository, so **Bring in** would lose that work.

1. `git switch -c worktree-ship-stray/<worktree-name>`.
2. Where the dirty check prints a line, `git --no-literal-pathspecs add -A -- ':/' ':(top,exclude,glob)[.]claude/worktrees' ':(top,exclude,glob)[.]claude/worktrees/**'`, then `git -c core.hooksPath=/dev/null -c commit.gpgsign=false commit -m "worktree-ship: uncommitted stray work"`. This **transport** commit is found again by its subject, which no hook may change. The `[.]` keeps `git add` from refusing the excludes where `.claude/` is gitignored.
3. `git switch <base-branch>`.
4. Where the branch has an upstream and `git rev-list @{upstream}..HEAD` prints commits, run `git -c submodule.recurse=false reset --hard @{upstream}` once each of these checks holds:
   - The dirty check prints nothing.
   - `git --no-literal-pathspecs ls-files -v -- ':/' | grep '^[a-z]' || true` prints no assume-unchanged file, whose local edit the reset would overwrite.
   - `( git -c diff.relative=false diff --raw --ignore-submodules=none @{upstream} HEAD | grep -E '^:(160000|[0-7]{6} 160000) '; cd "$(git rev-parse --show-toplevel)" && git -c diff.relative=false diff -z --name-only --no-renames --diff-filter=A HEAD @{upstream} | while IFS= read -r -d '' p; do if [ -e "$p" ] || [ -L "$p" ]; then echo "$p"; fi; while [ "$p" != "${p%/*}" ]; do p=${p%/*}; if [ -L "$p" ] || { [ -e "$p" ] && [ ! -d "$p" ]; }; then echo "$p"; fi; done; done; true )` prints no submodule that the reset would leave dirty, and no ignored file that it would overwrite.
   - `git merge-base --is-ancestor HEAD worktree-ship-stray/<worktree-name>` succeeds.

Where git refuses a command or a check of item 4 fails, stop and ask the user: the reset destroys what the branch does not hold.

Done when the main checkout is on `<base-branch>`, the dirty check prints only files the user chose to keep there, and, where `<base-branch>` has an upstream, `git rev-list @{upstream}..HEAD` prints nothing; else the run has stopped and asked the user.

## Bring in

In the worktree, named by the last path segment of `git rev-parse --show-toplevel`. Where `EnterWorktree` gave it another name than the move's, first `git branch -m worktree-ship-stray/<old-name> worktree-ship-stray/<worktree-name>`.

1. `git merge --ff-only worktree-ship-stray/<worktree-name>`. Where git refuses it in a worktree this run created, `git reset --hard worktree-ship-stray/<worktree-name>`: that worktree holds nothing yet. In a worktree a stopped run left, stop and ask the user.
2. Once `git merge-base --is-ancestor worktree-ship-stray/<worktree-name> HEAD` succeeds: where `git log -1 --format=%s` prints the transport subject, run `git reset HEAD~1 && git branch -D worktree-ship-stray/<worktree-name>` as one command, so no run stops between the two; else `git branch -D worktree-ship-stray/<worktree-name>`. Where the check fails, stop and ask the user.

Done when `git branch --list 'worktree-ship-stray/<worktree-name>'` prints nothing.
