---
name: go-setup
description: "Bring a Go module to the go-dev tooling standard: mise tools and tasks, golangci-lint, test tiers, CI, vulnerability scan and goreleaser release, merged into the files it has."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|release|all]"
---

**Bring the Go module in the current project to the go-dev standard.** Write only after the user agrees to the plan, and commit nothing.

**Area:** $ARGUMENTS. One of `tools`, `lint`, `tests`, `ci`, `release`, `all`. With no argument, set up `all`. For any other value, stop and list the areas.

The standard is `<base directory for this skill>/../../references/standard.md`, and the audit script is `<base directory for this skill>/../../libexec/go-audit.py`. The `../..` is the plugin-root layout: `go-standard`, `go-audit` and `go-arch-rules` share these files. The templates are in `<base directory for this skill>/assets/`.

## 1. Check the tools

- `python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))'` must exit 0. Else stop: the audit script needs Python 3.11 or later.
- `command -v mise` must exit 0. Else stop and point the user to https://mise.jdx.dev to install mise. Go needs no global install: run each `go` command of this skill as `mise exec -- go …`, and step 6 installs the pinned Go.
- `command -v yq`: where it is missing, tell the user that the YAML rules report `skip`, so the plan covers only the rules the script can read. mise installs it with `mise use -g yq`.
- `<project dir>` is the directory with the `go.mod` of the module: the repository root, else ask the user.

Done when every required tool is present and `<project dir>` is known.

## 2. Find the failed rules

Run `python3 "<base directory for this skill>/../../libexec/go-audit.py" --json <project dir>`. Read the standard, and keep each `fail` rule of a `must` or `should` severity whose area is in the chosen area (`all` takes every area except `arch-rules`, which step 8 hands to `/go-dev:go-arch-rules`). Keep a `may` rule only where the user asks for it.

Done when you hold the list of failed rules for the area.

## 3. Fill the placeholders

| Placeholder | Value |
|---|---|
| `__MODULE__` | the `module` line of `go.mod` |
| `__BINARY__` | the directory under `cmd/`; where there are several or none, ask |
| `__GO_VERSION__` | `mise latest go`, at the minor of the `go` line of `go.mod` (`mise latest go@1.N`) |
| `__DEFAULT_BRANCH__` | `git symbolic-ref --short refs/remotes/origin/HEAD` without `origin/`, else ask |

Resolve the current version of each other pin at this step: `mise latest <tool>` for a tool in `[tools]` (for example `mise latest go:gotest.tools/gotestsum`), and for an action `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`. Where a command fails, keep the pin of the template and say so in the report.

Done when each placeholder and pin has a value and its source.

## 4. Plan and ask

For each failed rule, list the file to write or merge and the template it comes from:

| Area | Template | Target |
|---|---|---|
| tools | `mise.toml`, `gitignore` | `.mise.toml`, `.gitignore`; `mise exec -- go mod edit -toolchain=none` for `go-mod-no-toolchain` |
| lint | `golangci.yml` | `.golangci.yml` |
| tests | the test tasks of `mise.toml`, the `build-tags` of `golangci.yml` | `.mise.toml`, `.golangci.yml`; a rename of each tagged test file whose name does not end in `<tier>_test.go` |
| ci | `workflows/ci.yml`, `workflows/vuln.yml`, `dependabot.yml` | `.github/workflows/`, `.github/dependabot.yml` |
| release | `goreleaser.yaml`, `workflows/release.yml`, `build.go`, the `build` and `release:*` tasks of `mise.toml` | `.goreleaser.yaml`, `.github/workflows/release.yml`, `internal/build/build.go` where no package carries the stamp yet, `.mise.toml` |

Fit the templates to the project:

- Keep a test tier task, its tag in `vet` and `build-tags`, and `quality:full` only where a test file has that tier tag.
- Where the project has no `.goreleaser.yaml` and the user does not want one, drop the `goreleaser` pin, the `release:*` tasks and `release:check` from `quality`.
- `dependabot.yml` gets one `gomod` entry for each directory with a `go.mod`.
- Where a package already carries `Version`, `Commit` and `Date`, use its import path in the `-X` targets of the `build` task and of goreleaser. Where `build.go` is new, make the `--version` flag of `cmd/__BINARY__` print `build.Line()`.

Show the list and ask the user to agree (AskUserQuestion, or a plain question).

Done when the user agreed to the list, or to a part of it.

## 5. Write and merge

Write a missing file from its template. Merge into a file that exists: add or change only the keys a failed rule names, and keep the rest of the project's content, such as extra tools, extra mise tasks and their order, existing depguard rules, extra workflow jobs and steps, and comments.

Done when each agreed file is written or merged and no `__` placeholder is left in it.

## 6. Run the gate

Where mise reports that the config is not trusted, run `mise trust` in `<project dir>`: the user agreed to the file at step 4. Run `mise install`, then `mise run quality`, then the audit script again. Fix a failure that the written files cause. Report a failure in the project's own code (a lint finding, a failing test, an unformatted file) and leave it to the user.

Done when the audit shows no failed `must` rule in the area, or each remaining failure is reported with its cause.

## 7. Docs

The docs delta: `docs/TESTING.md` names the test tiers and the gates `mise run quality` and `mise run quality:full`, `docs/CODING.md` names depguard and its rules where `.golangci.yml` has them, and `AGENTS.md` routes an edit to the Go tooling to a Skill tool call with `go-dev:go-standard`.

Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and add the delta by its rules. Else list the delta for the user and write no doc.

Done when the delta is in the docs, or listed for the user.

## 8. Report

Report the files written and merged, each pin with its version and source (resolved or template), the gate result, each failure left for the user, and each rule still failed. Where `go-depguard` fails, or the module has layers with no rules yet, tell the user to run `/go-dev:go-arch-rules`.

Done when the report has each of these parts.
