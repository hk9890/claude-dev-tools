---
name: prove-change
description: "A/B test of a change to a repository's instruction files (CLAUDE.md, AGENTS.md, docs, skills, agents): it runs tasks from the repository's past sessions in an old and a new copy, grades the runs blind, and says whether to keep the change; with audit, it first runs Claude Code's prompt audit and tests each finding."
user-invocable: true
disable-model-invocation: true
argument-hint: "[audit] [path ...]"
---

Prove a change to the text an agent reads by running it, not by judging it. The test runs
in copies of the repository and leaves the repository itself as it is.

## Run the test

1. **Read the argument.** `$ARGUMENTS` is `[audit] [path ...]`.
   - No `audit`: the change is the uncommitted change of this repository, confined to the
     paths where any are given. With no argument, it is every uncommitted change.
   - A leading `audit`: the change is each finding of Claude Code's prompt audit of each
     path, the audit of the whole Claude Code configuration of the repository where no path
     is given (pass `.` as the path).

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
   stop, because the audit runs through it. Where `<repo>/.git` is a file, the checkout is a
   worktree, where the audit has no git history to date the lines with: say so.

   Done when `<repo>` is printed and each check passed.

3. **Build the paths.** `<SKILL_DIR>` is the **base directory for this skill**, given when
   the skill loads. Run `ls <SKILL_DIR>/workflows/prove-change.js <SKILL_DIR>/scripts/prove-run.sh`.
   Where it fails, stop: the install is broken. Then make the output directory under your
   scratchpad directory, or `${TMPDIR:-/tmp}` where the session has none:

   ```bash
   mktemp -d "<scratchpad>/prove-change.XXXXXX"
   ```

   It prints `<out>`. Done when `ls` and `mktemp` both succeeded.

4. **Say what it costs, then start it.** Each change runs 3 tasks, each 3 times in the old
   copy and 3 times in the new: 18 headless sessions of at most 3 USD and 15 minutes each,
   up to 12 at the same time, so at most 54 USD of test sessions per change, plus the
   agents that choose the tasks and grade the runs; each finding of an audit that holds is
   one change. The sessions run with all permissions and the user's own settings: stubs
   fake a push and the `gh` and `taskmgr` commands that write, and each session is told
   to change nothing outside its copy. Say this in two sentences, then call the
   **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/prove-change.js`
   - `args`: `{ "repo": "<repo>", "scriptsDir": "<SKILL_DIR>/scripts", "out": "<out>", "paths": [<the paths>], "audit": [<the paths, in audit mode only>] }`

   Done when the workflow has returned.

5. **Relay the result.** The workflow returns `{ out, report, patch, counts }`, or `{ error }`.
   Report an error as a failed test, and nothing else. Otherwise read the file `report`
   names and relay it: the counts first, then each **Needs you** item with its question.
   - Without `audit`: keep means the change made no check worse, so commit it; drop means
     it made the agent worse on a check, and the report says on which.
   - With `audit`: `patch` holds the findings to keep; give the command
     `git apply <patch>` and leave the apply to the user.

   Name `<out>`: it holds each task, each run and the blind summaries the grade read.

   For a question on how the test chose its tasks, ran or decided, read the head of
   `<SKILL_DIR>/workflows/prove-change.js` and the usage text at the head of each script in
   `<SKILL_DIR>/scripts/`; never answer from memory.

   Done when the counts, each **Needs you** question and `<out>` are relayed.
