---
name: go-audit
description: "Audit a Go project against the go-dev standard and report each rule as pass, fail or n-a, with its evidence; --file files the failures as issues."
user-invocable: true
disable-model-invocation: true
argument-hint: "[--file]"
---

**Audit the Go project in the current repository against the go-dev standard.** This is an audit: change no file.

**Argument:** $ARGUMENTS. `--file` files each failed rule as an issue (step 5). With no argument, report only.

## 1. Find the project

- `<repo>` is the output of `git rev-parse --show-toplevel`. It holds `.github/workflows/`.
- The modules:
  1. Where `<repo>` holds a `go.work`, its `use` directories.
  2. Else, where `<repo>` holds a `go.mod`, `<repo>`.
  3. Else, the directory of each `go.mod` that `git ls-files '*go.mod'` lists outside `vendor/` and `testdata/`; where it lists none, stop and tell the user that this is not a Go project.

  Each module holds every other file of the standard, and step 3 judges each module.

Done when each module is known and holds a `go.mod`.

## 2. Read the standard

Read `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `go-standard`, `go-setup` and `go-arch-rules` read the same file. Where the file is missing, stop and tell the user that the go-dev install is broken.

Done when you hold every rule id of the standard.

## 3. Judge each rule

For each rule, read the files that its "How to check" names, and decide `pass`, `fail` or `n-a`. A rule that breaks any part of its "How to check" is `fail`. Apply the departure lines at the top of the standard: a departure from one part of a rule makes that part not count, and the evidence quotes its doc line. Evidence is `path:line` with the checked keys quoted, or the name of the file or key that is missing; for `go-arch`, quote each rule's name with its `desc` citation or allow-list comment, at the line of the name and the line of the citation.

Done when every rule id has a status and evidence.

## 4. Report

Report one table, the `fail` rows first, then `n-a`, then `pass`:

| Rule | Status | Evidence |
|---|---|---|

Under the table, name the fix: `/go-dev:go-arch-rules` for `go-arch`, and `/go-dev:go-setup` for each other failed rule. Say in one line that the audit judges the config and does not run the gate, and that `mise run quality` shows the findings in the code.

Done when every rule id of the standard has one row; with several modules, the row's evidence names the module of each site, and the row fails where one module fails.

## 5. File the failures

Only with `--file`. Where `tasks:tasks-core` is in your available skills, call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session, and file one issue per failed rule, with every evidence site of that rule. The body names the rule id, its rule and why from the standard, the evidence, and the fix command.

Where `tasks:tasks-core` is not in your available skills, tell the user that filing is skipped because the `tasks` plugin is not installed, and that the table holds the same findings.

Done when each failed rule has one issue, or the user knows why filing was skipped.
