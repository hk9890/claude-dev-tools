---
name: writing-prove-change
description: "A/B-test a change to a repository's instruction files on tasks from its past sessions, and say whether to keep it. Paid: without audit, 18 headless sessions with all permissions and your logins, at most 54 USD, plus the agents that choose and grade."
user-invocable: true
disable-model-invocation: true
argument-hint: "[audit] [path ...]"
---

Prove a change to the text an agent reads by running it, not by judging it. The test runs
in copies of the repository and leaves the repository itself as it is.

## Run the test

1. **Read the argument.** The argument is `$ARGUMENTS`, in the shape `[audit] [path ...]`.
   - No `audit`: the change is the uncommitted change of this repository, confined to the
     paths where any are given. With no argument, it is every uncommitted change.
   - A leading `audit`: the changes are the findings the user picks from Claude Code's
     prompt audit of each path. With no path, pass `.`, which audits the whole Claude Code
     configuration of the repository.

   Each path is a path in the repository, relative to its root.

   Done when you can name the mode and the paths.

2. **Check the prerequisites.** Run each command as its own Bash call:

   ```bash
   git rev-parse --show-toplevel
   ```
   ```bash
   command -v claude jq python3 timeout
   ```

   The first prints `<repo>`. Where it fails, stop: the test needs a git repository. Where
   the second prints fewer than four lines, stop and name the missing tool.

   Without `audit`, run `git -C <repo> status --porcelain --untracked-files=all -- <the paths, or .>`.
   Where it prints nothing, stop: there is no uncommitted change to test. With `audit`, the
   `claude-api` skill of Claude Code must be in your available skills: where it is not,
   stop, because the audit runs through it. Then run `test -f <repo>/.git`: where it
   succeeds, the checkout is a worktree, where the audit has no git history to date the
   lines with. Say so, and go on.

   Done when `<repo>` is printed and each check passed.

3. **Build the paths.** `<SKILL_DIR>` is the **base directory for this skill**, given when
   the skill loads. Run `ls <SKILL_DIR>/workflows/prove-change.js <SKILL_DIR>/scripts/prove-run.sh`.
   Where it fails, stop: the install is broken. Then make two directories, each with its own
   Bash call: the output directory under your scratchpad directory, or `${TMPDIR:-/tmp}`
   where the session has none, and the directory for the copies under `/tmp`, where a
   project's tests in a copy can bind a socket within the 108-byte path limit:

   ```bash
   mktemp -d "<scratchpad>/prove-change.XXXXXX"
   ```
   ```bash
   mktemp -d /tmp/prove-change-runs.XXXXXX
   ```

   They print `<out>` and `<runs>`. Done when `ls` and both `mktemp` calls succeeded.

4. **With `audit`, let the user pick the findings to test.** Without `audit`, go to step 5.
   Say that the audit starts no test session, but is paid too: one agent to
   prepare, one for each path and up to two for each finding. Then call the **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/prove-change.js`
   - `args`: `{ "repo": "<repo>", "scriptsDir": "<SKILL_DIR>/scripts", "out": "<out>", "runRoot": "<runs>", "audit": [<the paths>] }`

   It returns `{ out, head, findings, notReal, failed }`, or `{ error }`: report an error as a
   failed audit, and stop. An entry of `failed` whose id starts with `A` is a path whose audit
   failed. Show:
   - each entry of `findings` with its id and `summary`, in two groups by `kind`: **clear by
     reading** (`reading`), which needs no test, and **changes what the agent does**
     (`behaviour`). Where `owner` is `user`, add the `ownerReason`, and that a test gives this
     finding scores but no keep or drop.
   - each entry of `notReal` and `failed` on one line: its id, `location` and `reason`.
   - the command to use a finding without a test, `git -C <repo> apply <its patch>`, which you
     leave to the user. Each patch is made alone against `<head>`: say that a second one in
     the same file may not apply, so the `keep.patch` of a test goes first, then these one by
     one.

   Where `findings` is empty, stop. Else ask which ids to test, and recommend the **changes
   what the agent does** group. Say with the question the cost and the risk as step 5 gives
   them. Where the user picks none, stop.

   Done when the user named the ids to test.

5. **Start the test.** What it costs and risks; without `audit`, the description gave the
   user the total, so start:
   - The cost: each task runs 3 times in the old copy and 3 times in the new, in sessions of
     at most 3 USD and 15 minutes, up to 12 at the same time. Without `audit`, 3 tasks. With
     `audit`, 1 task for each picked id, so 6 sessions and at most 18 USD for each. The
     agents that choose the tasks and grade the runs come on top.
   - The risk: the sessions are headless and run with all permissions and the user's own
     settings and logins. A push to `origin` cannot work in a copy; only the instruction each
     session gets stops any other change outside it, such as a pull request, a deploy or an
     edit of another file.

   Then call the **Workflow** tool with `scriptPath` `<SKILL_DIR>/workflows/prove-change.js`
   and these `args`:
   - without `audit`: `{ "repo": "<repo>", "scriptsDir": "<SKILL_DIR>/scripts", "out": "<out>", "runRoot": "<runs>", "paths": [<the paths>] }`
   - with `audit`: `{ "repo": "<repo>", "scriptsDir": "<SKILL_DIR>/scripts", "out": "<out>", "runRoot": "<runs>", "head": "<head>", "changes": [<the picked entries of findings, unchanged>] }`

   Done when the workflow has returned.

6. **Relay the result.** The workflow returns `{ out, report, patch, counts }`, or `{ error }`.
   Report an error, or a `report` that is null, as a failed test, and nothing else.
   Otherwise relay `report`, the report as markdown: the counts first, then each
   **Needs you** item with its question.
   - Without `audit`: keep means no check lost 2 or more of its 3 runs, so commit it; a loss
     of 1 counts as chance and shows in the scores. Drop means a check lost 2 or more, and
     the report says which.
   - With `audit`: where `patch` names a file, it holds the findings to keep; give the
     command `git -C <repo> apply <patch>` and leave the apply to the user. Where `patch` is
     empty, no finding is kept.

   Name `<out>`, which holds each task, its checks and the grade's answers, and `<runs>`,
   which holds each run and the blind summaries the grade read.

   For a question on how the test chose its tasks, ran or decided, read
   `taskGuide` and `decide` in `<SKILL_DIR>/workflows/prove-change.js` and the usage text at the head of each script in
   `<SKILL_DIR>/scripts/`; never answer from memory.

   Done when the counts, each **Needs you** question, `<out>` and `<runs>` are relayed.
