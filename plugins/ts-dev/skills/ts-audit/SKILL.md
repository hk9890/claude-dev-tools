---
name: ts-audit
description: "Check a Bun + TypeScript project against the ts-dev tooling standard and report each rule with its evidence; optionally file one issue per failed rule."
user-invocable: true
disable-model-invocation: true
argument-hint: "[--file]"
---

**Audit the project against the standard.** Argument: $ARGUMENTS

With no argument, report only. With `--file`, also file one issue for each failed `must` or `should` rule. This audit is read-only: it changes no file of the project.

The two plugin files are at the plugin root: `<base directory for this skill>/../../references/standard.md` holds the rules, and `<base directory for this skill>/../../libexec/ts-audit.py` checks the mechanical ones. The `../..` is the plugin-root layout: `ts-standard`, `ts-setup` and `ts-arch-rules` use the same files.

## 1. Check the tools

Run `python3 --version`. Where `python3` is missing or older than 3.11, stop and tell the user to install Python 3.11 or later. Run `yq --version`. Where `yq` is missing or its output does not name mikefarah, tell the user that the workflow and Dependabot rules report `skip`, and that `yq` (mikefarah) fixes it; then go on.

`<project>` is the output of `git rev-parse --show-toplevel`, or the working directory outside a git repository.

Done when Python 3.11+ is present and the user knows whether the YAML rules run.

## 2. Run the script

```bash
python3 "<base directory for this skill>/../../libexec/ts-audit.py" <project>
```

Where it exits 2, stop and give the user its message: the directory has no `package.json`. Where its first line says the project is not a Bun project, tell the user that the Bun rules do not apply.

Done when you have one row for each rule the script prints.

## 3. Judge the judgment rules

Read `standard.md`. For each rule with check `judgment`, and for the judgment part of a `script` rule, read the files of the project that the rule names and decide pass or fail. Cite the file and line that decides it. A rule whose condition does not hold in this project is `n-a`, with the reason.

Done when every rule in `standard.md` has a status and evidence.

## 4. Report

Report one table, `must` rules first, then `should`, then `may`:

| rule id | severity | status | evidence | fix |
|---|---|---|---|---|

Status is pass, fail, skip, n-a or judgment (a judgment rule shows its verdict after the word: `judgment: fail`). Evidence is `path:line`, or the path and what is missing. Fix is the `ts-setup` area that `standard.md` names for the rule (`—`: the project adds it by hand); for `ts-arch` and `ts-barrels` it is also `/ts-dev:ts-arch-rules`. Under the table, tell the user that `/ts-dev:ts-setup [area]` writes the fixes.

Done when the table has a row for every rule in `standard.md`.

## 5. File the failures

Only with `--file`. Where `tasks:tasks-core` is in your available skills, call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session, and file one issue for each failed `must` or `should` rule: one issue per rule, with each site of that rule in its body, its evidence, and the fix. Where `tasks:tasks-core` is not in your available skills, tell the user that filing is skipped because the `tasks` plugin is not installed.

Done when each failed `must` and `should` rule has one issue, or the user knows why filing was skipped.
