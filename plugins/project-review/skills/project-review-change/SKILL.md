---
name: project-review-change
description: "Rules review of one change against the project's own written rules; --fix applies the settled fixes."
when_to_use: "Use when the user asks whether a change obeys the project's rules, or wants the clear rule breaks fixed too (`--fix`). Triggers on 'rules review'. Also loaded by name when another skill needs the rules review. Not for correctness bugs (`code-review`), reuse or simplification (`simplify`), a review with its fixes pushed (`worktree-flow:worktree-review`), or a docs or whole-tree audit (`project-review-docs`, `project-review-codebase`)."
argument-hint: "[--fix] [pr|[base...]branch|path]"
---

Review of one change against **this project's own documents**: does the change do what
the project wrote down that it must? The review edits no file; step 1 can fetch the
subject's commits. With `--fix`, step 5 then applies the fixes it settled.

## Run the review

1. **Resolve the subject.** `$ARGUMENTS` is `[--fix] [pr|[base...]branch|path]`. A leading
   `--fix` turns on step 5. What is left selects the subject:

   | What is left | Subject |
   |---|---|
   | no argument | the **default subject**: the uncommitted changes where `git status --porcelain` prints a line (a **dirty tree**), otherwise the current branch against its base |
   | a number, with or without `#` | that pull request |
   | a branch name, or `<base branch>...<branch>` | that branch against its base |
   | a path | the default subject, confined to that path |

   A pull request needs `gh`: where `command -v gh` prints nothing, say so and ask for a
   branch. Take `gh pr view <n> --json baseRefOid,baseRefName,headRefOid`, and test each
   commit with `git cat-file -e '<oid>^{commit}'`. Where both are here, fetch nothing.
   Where only the base is missing, fetch it,
   `git fetch origin +refs/heads/<baseRefName>:refs/remotes/origin/<baseRefName>`.
   Where `git cat-file -e` then fails for `<baseRefOid>` or `<headRefOid>`, fetch both
   with gh's token: `git -c credential.helper='!gh auth git-credential' fetch <url>
   <baseRefOid> <headRefOid>`, with `<url>` what `gh repo view --json url -q .url` prints.
   A worktree-isolated session refuses this form: that refusal is a failed fetch.
   `<base>` is `<baseRefOid>`, `<head>` is `<headRefOid>`.

   A branch, the current one included, is `<head>`. Where the argument names a commit hash
   as its base, that range is the subject, also where the branch has a pull request. Else,
   where `gh pr view <branch> --json
   number,state` prints an `OPEN` pull request (leave out `<branch>` for the current one),
   the subject is that pull request; where `command -v gh` prints nothing, skip this test.
   Else `<base>` is the `<base branch>` the argument names, taken as it is; else the
   remote's default branch, the name after `refs/heads/` in
   `git ls-remote --symref origin HEAD`, fetched with
   `git fetch origin +refs/heads/<name>:refs/remotes/origin/<name>` as `origin/<name>`:
   the local ref can lag the remote. Where that fails, ask which branch is the base, and
   take it as it is.

   The diff is `git diff HEAD` for the default subject on a dirty tree, plus each
   untracked file `git ls-files --others --exclude-standard` prints; for any other subject
   `git diff <base>...<head>`, three dots for the merge base.

   **Prove the subject exists before you spawn anything**: the reviewer takes the diff
   itself, and an empty subject comes back as a confident review of nothing. For a subject
   with a `<base>`, `<base>` and `<head>` must each resolve
   (`git rev-parse --verify --quiet '<base>^{commit}'`, and the same for `<head>`): where
   one does not, name it, ask which branch was meant, and stop. The file list is what the
   diff command prints with `--name-only`, plus the untracked files of a dirty tree. For a
   path, end every `git status`, `git diff` and `git ls-files` command of this step, the
   dirty-tree test included, with `-- <path>`. Where a pull request fetch or a file-list
   command fails, relay its error and stop; where the list is empty, say the subject
   contains no changes, and stop.

   A subject is **checked out here** where it is the default subject on a dirty tree,
   with or without a path, or where `git rev-parse <head>` prints `git rev-parse HEAD`
   while `git status --porcelain` prints nothing. `--fix` edits the working tree, so it
   holds only for a subject checked out here: for any other, run without `--fix` and say
   so now, with the reason.

   A subject whose tree (the working tree for a subject checked out here, else `<head>`)
   has neither `AGENTS.md` nor `CLAUDE.md`, or no document they route to, and whose
   `CLAUDE.local.md` imports no private `AGENTS.md`, has no standard to measure against:
   say so and stop.

   Done when you can name the subject in one sentence, list the files it touches, and say
   whether it is checked out here and whether `--fix` still holds.

2. **Build the three absolute paths** from `SKILL_DIR`, the **base directory for this
   skill** given when the skill loads. The files sit at the plugin root, so the `../..`
   climb is correct here:

   - the procedure: `<SKILL_DIR>/../../references/rules-conformance.md`
   - the settled-or-open vocabulary: `<SKILL_DIR>/../../references/decision-split.md`
   - the record check: `<SKILL_DIR>/../../libexec/manifest.py`

   Run `ls` on all three. Never `find` the plugin and never improvise a path: where a
   file is missing, stop and say the install is broken.

   Where the file list holds a path under `docs/decisions/`, run the record check over
   those paths, from the top of the repository. Take each path relative to there and
   unquoted, as `git -c core.quotePath=false` prints it. `--base` is `<base>`, or `HEAD`
   for the default subject on a dirty tree; `--rev=<head>` is for a subject not checked out
   here:

   ```bash
   python3 "<the manifest.py path>" . --records --base=<base> [--rev=<head>] <each path, in shell quotes>
   ```

   It prints each line of a record's shape that breaks the contract of the
   `instruction-writing:writing-project-docs` standard, then how many records it checked.
   A `left out:` line is right for a deleted file or one that is no record; for any other,
   correct the path and run it again.

   Done when `ls` printed the three paths, and the record check ran, failed, or had no path
   to check.

3. **Invoke the reviewer.** Use the **Agent** tool with `subagent_type`
   `project-review:project-reviewer` — that agent carries the adversarial posture, the
   read-only contract, and the output skeleton. Do **not** review inline while it is
   available. The prompt supplies the procedure, the subject, and the verdict labels:

   > Review one change against this project's own written rules.
   >
   > Read the procedure at `<the rules-conformance.md path>` and follow it exactly. It is
   > the whole review: the documents to read, what counts as a finding, and what does not.
   >
   > The subject is `<the step-1 subject in one sentence>`. Its files: `<the list>`. Take
   > the diff yourself with `<the step-1 diff command>` and read the changed files in full
   > — a diff hunk alone hides what a rule binds. Read every file, the project's documents
   > included, and search the tree `<in the working tree, for a subject checked out here |
   > else with git show <head>:<path>, git grep <pattern> <head> and git ls-tree -r
   > --name-only <head>; report each command a document says to run as could not run:
   > the working tree is not the subject>`.
   >
   > Verdict labels: `clean`, `minor issues`, `significant issues`, `broken`. `clean`
   > requires a genuine attempt to find a broken rule, not the absence of one.
   >
   > Add a `## Checks run` section between `## Findings` and `## Recommended actions`,
   > omitted when it is empty. It lists every command a document says to run, one per
   > line with its result: passed, passed in the caller's run, failed, or could not run.
   > The caller saw these checks pass on commit `<git rev-parse <head>>`, with no change
   > to the tree since: `<each command this session saw pass on that commit, with no
   > edit, commit or checkout in this tree after it, for a subject checked out here that
   > is not a dirty tree | none>`.
   >
   > The record check, a script, printed for the decision records of this change: `<its
   > output | not run>`. Where a project document names the
   > `instruction-writing:writing-project-docs` standard, or states the rule itself, each
   > `<path>: <breach>` line is a proven finding, and that line is its quote. An
   > `already in the base:` line is a breach from before this change: no finding, only one
   > line that routes it to `project-review-docs`. A record written in another format, such
   > as an ADR with its own sections, is misplaced, not a record to cut down: fold its lines
   > into one finding whose action moves it to a folder outside `docs/decisions/`, tagged
   > `open`. Where the check ran, take the line count of a record from this output alone.
   >
   > Grade every finding `proven` or `plausible` in its Observation.
   >
   > Tag every entry in `## Recommended actions` `settled` or `open`, leaving none
   > untagged — read `<the decision-split.md path>` for what the two mean. An entry is
   > `settled` only where every finding it names is proven, or where its action
   > costs nothing real and changes nothing a user types or relies on: say so in the
   > entry. Every other entry is `open`. For each `open` entry also give the question,
   > the real options including "leave it as is" where that is one, and your
   > recommendation.

   If the **Agent** tool is unavailable, run the procedure yourself — read the step-2
   procedure path in full, apply it to the subject, produce the same sections, and state
   that the review ran inline rather than on the reviewer agent.

   Done when the review carries one of the four verdict labels, every finding a grade, and
   every action a tag. An untagged action counts as `open`, and so does a `settled` one
   that names a finding not graded `proven` without the no-cost claim the prompt asks
   for: its question is whether to apply it as stated. A `settled` action that moves
   content from one file to another, for a finding from a standard that a project
   document names, counts as `open` too. Where the reviewer reports no standard to
   measure against, relay that and end the run.

4. **Relay the review.** Surface the agent's verdict and findings as it wrote them; do not
   re-derive or re-label them. Then follow `<SKILL_DIR>/../../references/decision-split.md`
   over the actions, in the groups step 3 ended on — "this change" is what was reviewed.
   With `--fix`, say that step 5 applies the settled batch now; keep the reference's
   words on the "go" items.

   For a "did you really check X?" follow-up, **re-run the skill**; never answer from the
   review text alone.

   Where the record check of step 2 failed, or `python3` is missing, say that it did not run.

   Done when every open item has been put to the user, the settled batch has been named, and
   a record check that did not run is reported.

5. **Apply the settled batch**, with `--fix` only. Without it the run ends at step 4.

   Make every change the entries step 3 counted as `settled` name, as the reviewer stated
   it and nothing beyond it. The batch edits files in the working tree and nothing
   else: name a settled action of another kind — a commit message, a branch name,
   a pull request field — as not applied, with that reason. The other entries stay the
   questions step 4 put to the user.

   Where an edit was made, run every command under `## Checks run` again on the edited
   tree, except those listed as could not run, and report each result. A command that passed, in the review or in the caller's
   run, and fails now goes first in the report: the batch stays in the tree, for the
   caller to correct.

   Where the batch edited a file under `docs/decisions/`, run the record check of step 2 again
   too, and report what it prints.

   Leave the result uncommitted: the commit belongs to whoever asked for the review.

   Done when every settled action is applied, or named with the reason it was not, and,
   where an edit was made, each of those commands has run again, with its result reported.

## Not covered

Correctness bugs → `code-review`. Reuse and simplification → `simplify`. Whether the
documents were right before this change → `project-review-docs`. Rule debt in files this change
never touched, plus consistency, layout and architecture → `project-review-codebase`,
whose rules dimension runs this same procedure over the whole tree. Empirical test-suite
strength → `/project-auto-work:test-tests` (needs the separate `project-auto-work`
plugin). A retrospective on one coding session →
`project-review-session`.
