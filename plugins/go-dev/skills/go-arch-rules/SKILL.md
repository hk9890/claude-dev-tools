---
name: go-arch-rules
description: "Derive depguard import rules for a Go project from the layers its docs name, write them into .golangci.yml, and check the current imports against them."
user-invocable: true
disable-model-invocation: true
argument-hint: "[layer-doc-path]"
---

**Turn the layer rules of the docs into depguard rules.** Write only after the user agrees to the plan. Commit by the project's change workflow where its docs give one, and push or merge nothing; where they give none, commit nothing.

**Layer doc:** $ARGUMENTS. With no argument, the layer docs are each doc that `AGENTS.md` routes to, and each doc those docs link, that states an import rule (often `docs/CODING.md`, or an architecture doc); where none does, ask the user for the path.

Read the standard at `<base directory for this skill>/../../references/standard.md`, rule `go-arch` and the section "Pitfalls". The `../..` is the plugin-root layout: `go-standard`, `go-audit` and `go-setup` read the same file. Where the file is missing, stop and tell the user that the go-dev install is broken.

## 1. Check the tools

- `<repo>` is the output of `git rev-parse --show-toplevel`. The layer doc path is relative to it.
- The modules:
  1. Where `<repo>` holds a `go.work`, its `use` directories.
  2. Else, where `<repo>` holds a `go.mod`, `<repo>`.
  3. Else, the directory of each `go.mod` that `git ls-files '*go.mod'` lists outside `vendor/` and `testdata/`; where it lists none, stop and tell the user that this is not a Go project.

  Steps 2 and 6 run in each module, as the project's lint task does; note which `.golangci.yml` each module reads, in the module or a parent directory. `<module>` is the module a command runs in.
- Go: `mise exec -- go version`, else `go version`, runs. Else stop and tell the user to install Go, for example through mise. `<go>` is the form that worked.
- golangci-lint v2: `mise exec -- golangci-lint version`, else `golangci-lint version`, prints 2.x. Else stop and offer `/go-dev:go-setup tools`. `<lint>` is the form that worked.
- Each `.golangci.yml` that a module reads has `version: "2"`. Else stop and offer `/go-dev:go-setup lint`.
- Run `git status --porcelain` and keep its output as `<before>`.

Done when each module holds a `go.mod`, `<go>` and `<lint>` both run, each `.golangci.yml` has `version: "2"`, and `<before>` is kept.

## 2. Read the layers

Read each layer doc. Note each statement about which layer may import which, with the heading it sits under. List the imports the code has now. `<tags>` is the `run.build-tags` list of `.golangci.yml`, joined by commas, else `integration,live`.

```bash
<go> list -tags=<tags> -f '{{.ImportPath}}: {{join .Imports " "}} | {{join .TestImports " "}} {{join .XTestImports " "}}' ./...
```

Assign each first-party package to a layer of each layer doc.

Done when each statement has its heading, and each first-party package has a layer or is named as outside every layer.

## 3. Derive the rules

For each statement that bans an import, write one depguard rule that avoids each pitfall of the standard:

- `files` entries may also be `$all`, `$test` or `!$test`. Add `"!$test"` where the doc lets tests cross the layer. Where the doc is silent on tests, follow the scope of an existing guard test. Where no guard test sets the scope either, ask the user at step 4 whether tests are exempt.
- `deny` is a list of entries `{pkg, desc}`, one per banned package. Where files are exempt from some banned packages and not others, write one rule per banned package, each with its own exemption list.
- Write an allow-only statement as rule `go-arch` of the standard says.
- Each `desc` says the ban in a few words and cites the layer doc and heading: `<layer doc>#<anchor>`.

For each statement that depguard cannot express, name its mechanism from the pitfalls.

Done when each statement is a rule or is named with its mechanism, and the test scope of each rule comes from the doc or a guard test, or is a question for step 4.

## 4. Plan and ask

Compare each derived rule with the rules each `.golangci.yml` holds. Where an existing rule states the same ban, keep it where it avoids each pitfall and cites a doc section that exists; else plan to replace it with the derived rule, and show both. Where an existing rule of the same name states another ban, plan to keep it and leave the derived one out.

Show the user each rule to add, each replacement with the old and the new rule, each clash, and each test-scope question of step 3, and ask the user to agree (AskUserQuestion, or a plain question).

Done when the user agreed to the plan, or to a part of it.

## 5. Write the rules

Where the change workflow names a branch or worktree, create it before the first write; in a new worktree, take `<repo>`, the modules and `<before>` again inside it, and run each later command there. Merge the agreed rules into each `.golangci.yml` that step 1 noted for the modules the rules cover: add `depguard` to `linters.enable`, add the new rules under `linters.settings.depguard.rules`, and write each agreed replacement in place of the old rule. Keep each other rule that exists.

Done when every agreed rule and replacement is written, and every other rule the file held before is still in it.

## 6. Check the code

Run `<lint> run --enable-only depguard ./...`. Each depguard finding is a current import that breaks a rule. Keep the rule, and report the import with the rule it breaks: the doc or the code is wrong, and the user decides which.

For each rule, add a temporary file in a directory it covers that imports a package it bans, run the same command, confirm a finding names the rule, and delete the file. Where the probe import would make an import cycle (the banned package already imports the covered package), put the probe in a new subdirectory that the rule's `files` cover, as its own package.

Done when each finding of the run is in the report, each rule fired once on its temporary file (a rule whose probe did not fire is reported as unchecked), and `git status --porcelain` differs from `<before>` only in the `.golangci.yml` files.

## 7. Report

Commit the `.golangci.yml` files where the intro says to commit. Commit only where the project's gate is green, and only the files this run wrote; with a red gate, or where a file this run wrote held uncommitted changes in `<before>`, hold the commit and give the reason in the report.

Report each rule written or replaced (name, files, and each deny entry with its desc), each clash with an existing rule, the commits, each current import that breaks a rule, each rule whose probe did not fire with the reason, each first-party package outside every layer, and each statement depguard cannot express with its mechanism. Tell the user that `/go-dev:go-audit` checks the result.

Done when the report has each of these parts.
