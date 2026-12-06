---
name: go-arch-rules
description: "Derive depguard import rules for a Go project from the layers its docs name, write them into .golangci.yml, and check the current imports against them."
user-invocable: true
disable-model-invocation: true
argument-hint: "[layer-doc-path]"
---

**Turn the layer rules of the docs into depguard rules.** Commit nothing.

**Layer doc:** $ARGUMENTS. With no argument, take the doc that `AGENTS.md` routes code changes to (often `docs/CODING.md`) where it names the layers; else ask the user for the path.

Read the standard at `<base directory for this skill>/../../references/standard.md`, rule `go-arch` and the section "Pitfalls". The `../..` is the plugin-root layout: `go-standard`, `go-audit` and `go-setup` read the same file. Where the file is missing, stop and tell the user that the go-dev install is broken.

## 1. Check the tools

- `<repo>` is the output of `git rev-parse --show-toplevel`. The layer doc path is relative to it.
- The modules: where `<repo>` holds a `go.work`, its `use` directories; else the directory of `go.mod`, `<repo>` where it holds a `go.mod`, else ask the user. Steps 2 and 5 run in each module, as the project's lint task does; note which `.golangci.yml` each module reads. `<module>` is the module a command runs in.
- Go: `mise exec -- go version`, else `go version`, runs. Else stop and tell the user to install Go, for example through mise. `<go>` is the form that worked.
- golangci-lint v2: `mise exec -- golangci-lint version`, else `golangci-lint version`, prints 2.x. Else stop and offer `/go-dev:go-setup tools`. `<lint>` is the form that worked.
- Each `.golangci.yml` that a module reads has `version: "2"`. Else stop and offer `/go-dev:go-setup lint`.
- Run `git status --porcelain` and keep its output as `<before>`.

Done when each module holds a `go.mod`, `<go>` and `<lint>` both run, each `.golangci.yml` has `version: "2"`, and `<before>` is kept.

## 2. Read the layers

Read the layer doc. Note each statement about which layer may import which, with the heading it sits under. List the imports the code has now. `<tags>` is the `run.build-tags` list of `.golangci.yml`, joined by commas, else `integration,live`.

```bash
<go> list -tags=<tags> -f '{{.ImportPath}}: {{join .Imports " "}} | {{join .TestImports " "}} {{join .XTestImports " "}}' ./...
```

Assign each first-party package to a layer of the doc.

Done when each statement has its heading, and each first-party package has a layer or is named as outside every layer.

## 3. Derive the rules

For each statement that bans an import, write one depguard rule that avoids each pitfall of the standard:

- `files` entries may also be `$all`, `$test` or `!$test`. Add `"!$test"` where the doc lets tests cross the layer. Where the doc is silent on tests, follow the scope of an existing guard test. Where no guard test sets the scope either, stop before step 4 and ask the user whether tests are exempt, and write that rule only after the answer.
- `deny` is a list of entries `{pkg, desc}`, one per banned package. Where files are exempt from some banned packages and not others, write one rule per banned package, each with its own exemption list.
- Write an allow-only statement as rule `go-arch` of the standard says.
- Each `desc` says the ban in a few words and cites the layer doc and heading: `<layer doc>#<anchor>`.

For each statement that depguard cannot express, name its mechanism from the pitfalls.

Done when each statement is a rule or is named with its mechanism, and the test scope of each rule comes from the doc, a guard test, or the user's answer.

## 4. Write the rules

Merge the rules into each `.golangci.yml` that step 1 noted for the modules the rules cover: add `depguard` to `linters.enable`, and add the rules under `linters.settings.depguard.rules`. Keep each rule that exists. Where a derived rule has the name of an existing rule, keep the existing rule, leave the derived one out, and report the clash (step 6).

Done when every derived rule is written, or its clash is reported, and every rule the file held before is still in it.

## 5. Check the code

Run `<lint> run --enable-only depguard ./...`. Each depguard finding is a current import that breaks a rule. Keep the rule, and report the import with the rule it breaks: the doc or the code is wrong, and the user decides which.

For each rule, add a temporary file in a directory it covers that imports a package it bans, run the same command, confirm a finding names the rule, and delete the file. Where the probe import would make an import cycle (the banned package already imports the covered package), put the probe in a new subdirectory that the rule's `files` cover, as its own package.

Done when each finding of the run is in the report, each rule fired once on its temporary file (a rule whose probe did not fire is reported as unchecked), and `git status --porcelain` differs from `<before>` only in the `.golangci.yml` files.

## 6. Report

Report each rule written (name, files, and each deny entry with its desc), each clash with an existing rule, each current import that breaks a rule, and each statement depguard cannot express with its mechanism. Tell the user that `/go-dev:go-audit` checks the result.

Done when the report has each of these parts.
