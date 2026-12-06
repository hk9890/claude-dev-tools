---
name: go-audit
description: "Audit a Go module against the go-dev tooling standard and report each rule as pass, fail or n-a, with the evidence; --file files the failures as issues."
user-invocable: true
disable-model-invocation: true
argument-hint: "[--file]"
---

**Audit the Go module in the current project against the go-dev standard.** This is an audit: change no file.

**Argument:** $ARGUMENTS. `--file` files each failed rule as an issue (step 5). With no argument, report only.

The standard is `<base directory for this skill>/../../references/standard.md`, and the script is `<base directory for this skill>/../../libexec/go-audit.py`. The `../..` is the plugin-root layout: `go-standard`, `go-setup` and `go-arch-rules` share these files.

## 1. Check the tools

- `python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))'` must exit 0. Else stop: the script needs Python 3.11 or later.
- `command -v yq`: where it is missing, tell the user that the rules that read YAML report `skip`, and to install yq, for example with `mise use -g yq`.
- `<project dir>` is the directory with the `go.mod` of the module: the repository root, else ask the user.

Done when Python 3.11+ is present and `<project dir>` is known.

## 2. Run the script

```bash
python3 "<base directory for this skill>/../../libexec/go-audit.py" --json <project dir>
```

Exit 2 means bad usage or no `go.mod`: stop and give the user its message.

Done when you hold one result per rule the script checks.

## 3. Judge the judgment rules

Read the standard. For each rule marked **judgment**, and the judgment part of a rule the script checked, read the project files the rule names and decide pass or fail. Evidence is `path:line`. A rule the script checked keeps `pass` or `fail`: a failed judgment part turns its `pass` into `fail`, with the judged evidence added, and changes no `fail` or `n-a`. A judgment-only rule gets `judgment-pass` or `judgment-fail`.

Done when every rule id in the standard has a status and evidence.

## 4. Report

Report one table. The `fail` and `judgment-fail` rows come first, ordered by severity `must`, `should`, `may`; then `skip`, then `n-a`, then the passes:

| Rule | Severity | Status | Evidence | Fix |
|---|---|---|---|---|

Status is `pass`, `fail`, `judgment-pass`, `judgment-fail`, `skip` or `n-a`. Fix is the area of the rule in the standard: `/go-dev:go-setup <area>`, or `/go-dev:go-arch-rules` for the area `arch-rules`. Under the table, give the reason of each `skip`.

Done when every rule id of the standard has one row.

## 5. File the failures

Only with `--file`. Where `tasks:tasks-core` is in your available skills, call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session, and file one issue per failed `must` or `should` rule: one issue per rule, with every evidence site of it in that issue. The body names the rule id, its text and reason from the standard, the evidence, and the fix command from the table.

Where `tasks:tasks-core` is not in your available skills, tell the user that filing is skipped because the `tasks` plugin is not installed, and that the table holds the same findings.

Done when each failed `must` and `should` rule has one issue, or the user knows why filing was skipped.
