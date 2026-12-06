---
name: go-setup
description: "Bring a Go project to the go-dev standard: mise tools and the gate, golangci-lint, test tiers, CI, vulnerability scan and GoReleaser, merged into the files it has."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|release|all]"
---

**Bring the Go project in the current repository to the go-dev standard.** Write only after the user agrees to the plan, and commit nothing.

**Area:** $ARGUMENTS. One of `tools`, `lint`, `tests`, `ci`, `release`, `all`. With no argument, set up `all`. For any other value, stop and list the areas.

| Area | Rules | Templates | Targets |
|---|---|---|---|
| tools | `go-mise`, `go-gate`, `go-fmt` | `mise.toml` | the mise config |
| lint | `go-lint` | `golangci.yml` | `<module>/.golangci.yml` |
| tests | `go-tests` | the test tasks of `mise.toml`, `run.build-tags` of `golangci.yml` | the mise config, `<module>/.golangci.yml`, a rename of each tagged test file whose name does not end in `<tier>_test.go` |
| ci | `go-ci`, `go-vuln` | `workflows/ci.yml`, `workflows/vuln.yml`, the `vuln` and `quality` tasks of `mise.toml` | `<repo>/.github/workflows/`, the mise config |
| release | `go-release` | `goreleaser.yaml`, the `goreleaser` pin and `release:check` task of `mise.toml` | `<module>/.goreleaser.yaml`, the mise config |

The mise config is the one the standard names in `<module>`, else a new `<module>/.mise.toml`.

`all` takes every area. `go-arch` belongs to `/go-dev:go-arch-rules` (step 8).

The standard is `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `go-standard`, `go-audit` and `go-arch-rules` read the same file. The templates are in `<base directory for this skill>/assets/`. Where a file is missing, stop and tell the user that the go-dev install is broken.

## 1. Check the tools

- `command -v mise` exits 0. Else stop and point the user to https://mise.jdx.dev to install mise. Go needs no global install: run each `go` command of this skill as `mise exec -- go …`, and step 6 installs the pinned Go.
- `<repo>` is the output of `git rev-parse --show-toplevel`. It holds `.github/workflows/`.
- `<module>` is the directory of `go.mod`: `<repo>` where it holds a `go.mod` and no `go.work`, else ask the user which module (one of the `use` directories of `go.work`). A run sets up one module; tell the user that each other module needs its own run. It holds every other file of the standard, and each `go` and `mise` command of this skill runs in it.

Done when mise runs and `<module>` holds a `go.mod`.

## 2. Find the failed rules

Read the standard. For each rule of the chosen area, read the files that its "How to check" names, and decide `pass`, `fail` or `n-a`.

Done when each rule of the area has a status and evidence: `path:line`, or the missing file or key.

## 3. Fill the placeholders

Fill only the placeholders that the templates of the failed rules hold.

| Placeholder | Value |
|---|---|
| `__MODULE__` | the `module` line of `go.mod` |
| `__BINARY__` | the directory under `cmd/`; where there are several or none, ask |
| `__GO_VERSION__` | `mise latest go@1.N`, at the higher of the minor `1.N` of the `go` line of `go.mod` and `1.23` (the gate runs `go mod tidy -diff`, Go 1.23+). Where this raises the `go` line, tell the user at step 4 |
| `__DEFAULT_BRANCH__` | `git symbolic-ref --short refs/remotes/origin/HEAD` without `origin/`, else ask |

Where the project already pins a tool, in the mise config or as a `version:` input of a workflow, keep that version, and change it only where a rule requires it. Resolve the current version only for a pin the project lacks: `mise latest <tool>` for a tool in `[tools]` (for example `mise latest go:gotest.tools/gotestsum`), and for an action `gh api repos/<owner>/<action>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<action>/commits/<tag> --jq .sha`. Where a command fails, keep the pin of the template and name it in the report.

Done when each placeholder and pin has a value and its source.

## 4. Plan and ask

For each failed rule, list the target to write or merge and the template it comes from (the area table). Fit the templates to the project:

- Keep a test tier task, its tag in `vet` and in `run.build-tags`, and its place in `quality` only where a test file has that tier tag.
- Keep the `goreleaser` pin, the `release:check` task and its place in `quality` only where this run writes `.goreleaser.yaml` or `<module>` holds one.
- List only the changes a failed rule requires. Offer any other change as a separate, optional item.
- List the docs delta of step 7: each target doc, a new one included, what it gets, and each route with the section that holds it (a new section by its heading). Any other doc edit, such as a list that the written files make stale, is an optional item. Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, before you list the delta, so that the plan names the files its rules give.
- Where `<module>` is not `<repo>`, set `working_directory` of `jdx/mise-action` and `defaults.run.working-directory` of each workflow to the path of `<module>` under `<repo>`.

Show the list and ask the user to agree (AskUserQuestion, or a plain question).

Done when the user agreed to the list, or to a part of it.

## 5. Write and merge

Write a missing file from its template. Where `.golangci.yml` exists without `version: "2"`, run `mise exec -- golangci-lint migrate` in `<module>` before the merge. Merge into a file that exists: add or change only the keys a failed rule names, and keep the rest of the project's content, such as extra tools, extra tasks and their order, depguard rules, extra workflow jobs and steps, and comments.

Done when each agreed file is written or merged and holds no `__` placeholder.

## 6. Run the gate

Where mise reports that the config is not trusted, run `mise trust`: the user agreed to the file at step 4. Run `mise install`, then `mise run quality`, then judge the rules of the area again as at step 2. Decide from the message and file of each failure whether the written files cause it, and leave the git state as it is: run no `git stash`, `checkout`, `reset` or `restore` to compare with the old tree. Fix a failure that the written files cause. Report a failure in the project's own code (a lint finding, a failing test, an unformatted file) and leave it to the user.

Done when each rule of the area passes, or each remaining failure is reported with its cause.

## 7. Docs

The docs delta: the project's testing doc (where the project has none, the new file the docs rules give) names the test tiers and the gate `mise run quality`, and the file Claude Code loads routes an edit to the Go tooling to a Skill tool call with `go-dev:go-standard`: `AGENTS.md`, or, where `CLAUDE.md` exists and does not import `@AGENTS.md`, `CLAUDE.md` or the import added to it. Name that file in the delta.

Write the agreed delta: the same files, routes and content as the plan of step 4, by the docs rules that loaded there. A file, route, section or preamble the plan did not list, and a move or cut of existing doc content, is left for the user. Where the docs rules did not load at step 4, list the delta for the user and write no doc.

Done when the agreed delta is in the docs, or listed for the user.

## 8. Report

Report the files written and merged, each pin with its version and source (resolved or template), the gate result, each failure and doc move left for the user, and each rule still failed. Where the project's docs name layers and `.golangci.yml` enables no depguard rules, tell the user to run `/go-dev:go-arch-rules`.

Done when the report has each of these parts.
