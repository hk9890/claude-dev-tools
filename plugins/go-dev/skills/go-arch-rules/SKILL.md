---
name: go-arch-rules
description: "Derive depguard import rules for a Go module from the layers its docs name, write them into .golangci.yml, and check the current imports against them."
user-invocable: true
disable-model-invocation: true
argument-hint: "[layer-doc-path]"
---

**Turn the layer rules of the docs into depguard rules.** Commit nothing.

**Layer doc:** $ARGUMENTS. With no argument, take the doc that `AGENTS.md` routes code changes to (often `docs/CODING.md`) where it names the layers; else ask the user for the path.

Read the standard at `<base directory for this skill>/../../references/standard.md`, rules `go-depguard` and `go-non-import-rules` and the section "depguard pitfalls". The `../..` is the plugin-root layout: `go-standard`, `go-audit` and `go-setup` read the same file.

## 1. Check the tools

- `command -v go`: must exist. Else stop and tell the user to install Go, for example through mise.
- golangci-lint v2: `mise exec -- golangci-lint version`, else `golangci-lint version`, must print 2.x. Else stop and offer `/go-dev:go-setup tools`. `<lint>` is the form that worked.

Done when go and `<lint>` both run.

## 2. Read the layers

Read the layer doc. Note each statement about which layer may import which, with the heading it sits under. List the imports the code has now:

```bash
go list -tags=integration,live -f '{{.ImportPath}}: {{join .Imports " "}} | {{join .TestImports " "}} {{join .XTestImports " "}}' ./...
```

Take the `-tags` list from `run.build-tags` of `.golangci.yml`, where it has one. Assign each first-party package to a layer of the doc.

Done when each statement has its heading, and each first-party package has a layer or is named as outside every layer.

## 3. Derive the rules

For each statement that bans an import, write one depguard rule:

- `files` entries start with `${base-path}` (or are `$all`, `$test`, `!$test`); add `"!$test"` where the doc lets tests cross the layer.
- `deny` is a list of entries `{pkg, desc}`, one per banned package. `pkg` is the module path of the banned package: end it with `$` where the ban is one exact package. For the package and its subtree, write two entries, `<path>$` and `<path>/`.
- Each `desc` says the ban in a few words and cites the layer doc and heading: `<layer doc>#<anchor>`.

For each statement that depguard cannot express, name the mechanism from `go-non-import-rules`: `forbidigo` or an AST test for a ban on a call, a test with `golang.org/x/tools/go/packages` for a ban on what a package reaches through others.

Done when each statement is a rule or is named with its mechanism.

## 4. Write the rules

Merge the rules into `.golangci.yml`: add `depguard` to `linters.enable`, and add the rules under `linters.settings.depguard.rules`. Keep each rule that exists; where an existing rule of the same name says a different thing, keep it and report the difference.

Done when `.golangci.yml` holds every derived rule and every rule it held before.

## 5. Check the code

Run `<lint> run --enable-only depguard ./...`. Each depguard finding is a current import that breaks a rule. Keep the rule, and report the import with the rule it breaks: the doc or the code is wrong, and the user decides which.

Done when the run shows no depguard finding, or each finding is in the report.

## 6. Report

Report each rule written (name, files, and each deny entry with its desc), each current import that breaks one, and each statement depguard cannot express with its mechanism. Tell the user that the layer doc must name depguard and each rule (`go-depguard`), and list the lines it lacks. Tell the user that `/go-dev:go-audit` checks the result.

Done when the report has each of these parts.
