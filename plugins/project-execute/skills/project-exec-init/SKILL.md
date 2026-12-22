---
name: project-exec-init
description: "Set up the project's agent-facing doc set: write the steering files plus the topic docs the repo has earned, or set up its private layout for a repo you cannot commit to."
user-invocable: true
disable-model-invocation: true
argument-hint: "[private [write]]"
---

**Set up this project's agent-facing docs.** Write the canonical files the project is missing, drafted from what the repo already does.

Write only files that are absent. A file that already exists stays exactly as it is, whatever it contains — step 4 reports it instead. The exceptions are the lines that [Private setup](#private-setup) appends to an existing `CLAUDE.local.md`, `.worktreeinclude` or `.git/info/exclude`, and the route lines that private mode adds to `<private>/AGENTS.md`.

**Mode** — from `$ARGUMENTS`:

- With no argument: the repository's own doc set. Run steps 1–4.
- `private`: the setup of the standard's private layout alone, for a repository the user cannot commit to. Run [Private setup](#private-setup) and stop: write no doc.
- `private write`: the private setup, then steps 1–4 in [private mode](#private-mode), which write the doc set into the private folder.
- Any other argument: name these three forms, and stop.

## 1. Load the standard

Call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and follow it. It owns the canonical file set, what each file holds and leaves to other files, the worked examples, and the authoring rules — this skill decides *which* files to write, that skill decides how each one is written.

`project-execute` declares `instruction-writing` as a dependency, so a skill that fails to load means a broken install: stop and say so.

## 2. Scan the repo

Read what the project already carries and record two lists.

**Present** — which of `README.md`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` exist, and every file under `docs/`. Read each one against what the standard says it holds and leaves to other files, and note each breach for step 4. Also note whether `docs/decisions/` holds a record, and any folder of decision records in another format (a MADR or Nygard ADR folder, say): steps 3 and 4 read that note, and the files of that other-format folder take part in no contract check.

**Earned** — which canonical topics the repo has real local guidance for. A topic is *earned* only where the repo holds the evidence below, or where its row says earned by default; a topic doc for anything else would be hollow, which the standard rules out.

| Topic doc | Earned by |
|---|---|
| `OVERVIEW.md` | any repo past a trivial layout — earned by default |
| `CODING.md` | a build or code-generation config or task, or a mechanism every change of a kind must use — a registration step, a layer boundary |
| `DOCUMENTING.md` | a docs lint or link gate, a doc tree beyond `docs/*.md`, or a stated doc convention |
| `TESTING.md` | a test suite, a test task, a lint or format gate, or a CI job that runs one |
| `RELEASING.md` | a release workflow, a publish or tag script, or a version manifest the project bumps |
| `CHANGE-WORKFLOW.md` | earned by default: it carries the review step the standard requires; beyond it, a PR template, commit hooks, branch protection, or a stated commit/branch convention |
| `REVIEWING.md` | earned by default: it carries the doc rule the standard requires; beyond it, a review rule or a source-wide convention — comments, naming, error handling — where no tool checks it and a generic reviewer could not guess it |
| `RUNNING.md` | an entrypoint a human starts by hand — CLI, server, app |
| `MONITORING.md` | logs, metrics, traces, or usage data the project produces and someone reads |
| `decisions/` | a decision the repo states together with its reason — in a code comment or a `git log` message body, or a PR description `gh` can read — that meets the standard's `docs/decisions/` contract |

Where the repo has a git remote, run `gh repo view --json isFork,parent,defaultBranchRef`, then read the PR descriptions with `gh pr list --state merged --limit 200 --json number,title,body`: write its output to a file under your scratchpad directory, or `${TMPDIR:-/tmp}` where the session has none, and read that file in parts, since 200 bodies overflow one result. Keep each `gh` reason that holds for step 4: `gh` is not installed, or a call fails (keep gh's error); the list returns 200 PRs (only the latest 200 merged PRs were read); you read only a part of the file (name the part); the repo is a fork (the PRs of its parent were not read). Go on with the other sources.

With a git remote, for the `CHANGE-WORKFLOW.md` row, also read the rules of the default branch: `gh api repos/{owner}/{repo}/branches/<default branch>/protection` and `gh api repos/{owner}/{repo}/rules/branches/<default branch>`. The branch is protected where either shows rules; the error `Branch not protected` and an empty rule list mean none. On any other failure, `gh` missing included, keep "branch protection not read: <the reason>" for step 4.

Keep the evidence you found for each earned topic. It is the material step 3 writes from, and the reason step 4 gives for every topic left out.

## 3. Write what is missing

- `README.md`, `AGENTS.md`, `CLAUDE.md` — always, when absent. They are the required set.
- `docs/<TOPIC>.md` — only for an earned topic that has no file yet. The review step of a new `CHANGE-WORKFLOW.md` calls the Skill tool with `worktree-flow:worktree-review` and the PR number where that skill is in your available skills, else with `project-review:project-review-change` and the PR number where that one is, else it states a review of the PR against `docs/REVIEWING.md` before the merge. Where the repo shows no PR flow (no remote, or commits straight to the default branch), the step reviews the diff against `docs/REVIEWING.md` before the push instead, or before the commit where there is no remote: `project-review:project-review-change` with no argument where it is in your available skills, else by hand.
- `docs/decisions/NNNN-slug.md` — one per decision the evidence states, only where step 2 found no record in `docs/decisions/` and no folder of records in another format, numbered the way the standard numbers a new decision record.

**Ground every line in this repo.** Where the repo settles a question, write what it settles; where it does not, drop the point.

A new `AGENTS.md` routes the whole set — the docs you just wrote and the ones already present.

## 4. Report

- Every file created, one line each on what it carries.
- Every topic left out, naming the evidence that was absent.
- Every decision the evidence earned that step 3 did not write, with the reason: records already in `docs/decisions/`, or the home of records in another format it found.
- Where step 2 kept a `gh` reason: "PR descriptions not read in full: <each reason>. A decision stated only in an unread one is not in this report."
- Where step 2 kept the branch protection line: that line, and, where step 3 wrote `CHANGE-WORKFLOW.md`, that its branch section was written without it.
- Every new topic doc or `docs/decisions/` folder an existing `AGENTS.md` does not route, with the `MUST read` route line to add.
- Every existing file whose content breaches its contract in the standard — the file and what is off about it. These were left untouched: say so, and tell the user to run `/project-review:project-review-docs` for the full audit — a separate plugin, so mention it may need installing — and name `instruction-writing:writing-project-docs` for the fix.

## Private setup

Run the setup script from the directory you are in. `<base directory for this skill>` is the line given at the top of this file when the skill loads:

```bash
bash "<base directory for this skill>/scripts/private-setup.sh"
```

Where it exits 2, the checkout has no private folder yet, and the user names one. Ask for the folder name, and suggest one: the folder the user's own instructions name for private or scratch files, else `private-docs`. Use only the name the user confirms or gives, and run the script again with it:

```bash
bash "<base directory for this skill>/scripts/private-setup.sh" <folder>
```

Where it exits non-zero otherwise, relay its `error:` line, or the shell's message where it prints none, and stop. Otherwise relay its lines, and tell the user to start a new session in this checkout, and to approve the external-import dialog where Claude Code shows one: a declined import stays off. Then go on to step 1 for `private write`, or stop.

## Private mode

Private mode changes steps 1–4 in four places. `<private>` is `<git toplevel>/<folder>`: `<git toplevel>` is what `git rev-parse --show-toplevel` prints, and `<folder>` stands on the setup's last line, `folder  <folder>`:

- The standard's rules for a private doc set govern where each file goes.
- Step 2 reads the repository's own `AGENTS.md`, `CLAUDE.md` and `docs/` as the base, and `<private>/AGENTS.md` and the files under `<private>/docs/` as **Present**, and its decision-record note reads `<private>/docs/decisions/`. A topic is earned only for what the base lacks, a private `REVIEWING.md` only by a review rule or a source-wide convention the base lacks, which it holds with no doc rule, and a private `CHANGE-WORKFLOW.md` only by its own evidence, with no review step: the repository's own docs need not follow the standard.
- Step 3 writes topic docs and decision records into `<private>/docs/` and never `README.md` or `CLAUDE.md`. Add the route of each new doc to `<private>/AGENTS.md`, leave its other lines as they are, and commit the result in the `<private>` repository.
- Step 4 checks routes in `<private>/AGENTS.md` only, and names `/project-review:project-review-docs <private>` for the full audit.
