---
name: ts-audit
description: "Check a Bun + TypeScript project against the ts-dev standard and report each rule with its evidence; optionally file one issue per failed rule."
user-invocable: true
disable-model-invocation: true
argument-hint: "[--file]"
---

**Audit the project against the standard.** Argument: $ARGUMENTS

With no argument, report only. With `--file`, also file one issue for each failed rule. The audit is read-only: it changes no file of the project.

## 1. Find the project

`<project>` is the output of `git rev-parse --show-toplevel`, or the working directory outside a git repository. Read every file below from `<project>`. Where `<project>` has no `package.json`, stop and tell the user that this is not a JavaScript or TypeScript project.

Done when `<project>` has a `package.json`.

## 2. Read the standard

Read `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `ts-standard`, `ts-setup` and `ts-arch-rules` read the same file. Where the file is missing, stop and tell the user.

Done when you have the list of rule ids.

## 3. Judge each rule

For each rule, read the files that its "how to check" names, and decide:

- **pass** — the project meets each part of the "how to check". Quote each checked key with its `path:line`.
- **fail** — the project breaks any part of the "how to check". Cite the `path:line` that breaks it, or the path and what is missing.
- **n-a** — the condition of the rule does not hold (no layers, no build); cite the condition. Or the project departs from the whole rule: apply the departure lines of `standard.md`, never pass. Where the departure covers one part of the rule, judge the other parts: pass where they pass, fail where one breaks, and quote the departure's doc line in the evidence.

Done when every rule of `standard.md` has a status and evidence.

## 4. Report

Report one table, the failed rules first:

| rule id | status | evidence | fix |
|---|---|---|---|

Fix is `/ts-dev:ts-arch-rules` for `ts-arch`; for `ts-tests`, a move of the tests, or a departure in the testing doc; for each other rule, `/ts-dev:ts-setup`.

Under the table, write one line: the audit judges the config and does not run the gate; run `bun run ci` for the findings in the code.

Done when the table has a row for every rule of `standard.md`, and the gate line is under it.

## 5. File the failures

Only with `--file`. Where `tasks:tasks-core` is in your available skills, call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session, and file one issue for each failed rule, with each site of that rule, its evidence and the fix in the body. Where `tasks:tasks-core` is not in your available skills, tell the user that filing is skipped because the `tasks` plugin is not installed.

Done when each failed rule has one issue, or the user knows why filing was skipped.
