---
name: go-setup
description: "Check a Go project against the go-dev standard, then bring it there: mise tools and the gate, golangci-lint, test tiers, CI, vulnerability scan and GoReleaser, merged into the files it has."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|release|all]"
---

**Bring the Go project in the current repository to the go-dev standard.** For the files this run writes, the standard file named below takes the place of a project route to `go-dev:go-standard`. For each other tooling edit, also later in this session, call the Skill tool with `go-dev:go-standard`, even where it loaded earlier in this session. Write only after the user agrees to the plan. After the plan, stop and ask before a change the user did not agree to; a fix that makes a file this run wrote work as planned needs no new agreement.

**Area:** $ARGUMENTS. One of `tools`, `lint`, `tests`, `ci`, `release`, `all`. With no argument, set up `all`. For any other value, stop and list the areas.

| Area | Rules | Templates | Targets |
|---|---|---|---|
| tools | `go-mise`, `go-gate`, `go-fmt` | `.mise.toml` | the mise config |
| lint | `go-lint` | `.golangci.yml` | the `.golangci.yml` the module reads (in `<module>` or a parent directory), else a new `<module>/.golangci.yml` |
| tests | `go-tests` | the test tasks and the `CGO_ENABLED` of `[env]` of `.mise.toml`, `run.build-tags` of `.golangci.yml` | the mise config, the `.golangci.yml` the module reads, a rename of each tagged test file whose name does not end in `<tier>_test.go` |
| ci | `go-ci`, `go-vuln` | `.github/workflows/ci.yml`, `.github/workflows/vuln.yml`, the `vuln` and `quality` tasks of `.mise.toml` | `<repo>/.github/workflows/`, the mise config |
| release | `go-release` | `.goreleaser.yaml`, the `goreleaser` pin and `release:check` task of `.mise.toml`; `.github/workflows/release.yml` only as the optional item of step 4 | `<module>/.goreleaser.yaml`, the mise config, `<repo>/.github/workflows/` |

The mise config is the one the standard names for `<module>`, else a new `<module>/.mise.toml`. mise runs a task in its config root: the directory of the config file, or for `.config/mise.toml` the directory that holds `.config/`. Where that root is a parent directory of `<module>`, each task this run writes there gets `dir = "{{config_root}}/<path>"`, with `<path>` the path of `<module>` under that root, and the plan names each `[env]` key this run writes there (`GOTOOLCHAIN`, `CGO_ENABLED`): it applies to every directory under that config.

`all` takes every area. No area adds, removes or changes a depguard rule or path of `go-arch`: they are the project's own, in `.golangci.yml`. A `desc` or allow-list comment that step 4 offers to rewrite is no rule change.

The standard is `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `go-standard` reads the same file. The templates are in `<base directory for this skill>/assets/`, each at the path it takes in a new project; all are hidden from a plain `ls`, so list them with `find <base directory for this skill>/assets -type f`. Where a file is missing, stop and tell the user that the go-dev install is broken.

## 1. Check the tools

- `command -v mise` exits 0. Else point the user to https://mise.jdx.dev to install mise; step 2 still runs. Go needs no global install: run each `go` command of this skill as `mise exec -- go …`, and step 6 installs the pinned Go.
- `<repo>` is the output of `git rev-parse --show-toplevel`. It holds `.github/workflows/`.
- `<module>` is the directory of the `go.mod` this run sets up:
  1. Where `<repo>` holds a `go.work`, ask the user which of its `use` directories, or all of them for a check only.
  2. Else, where `<repo>` holds a `go.mod`, `<repo>`.
  3. Else, the directory of the `go.mod` that `git ls-files '*go.mod'` lists outside `vendor/` and `testdata/`; where it lists several, ask the user which, or all of them for a check only; where it lists none, stop and tell the user that this is not a Go project.

  A run sets up one module; tell the user that each other module needs its own run. Where the user named all modules, step 2 judges each, its evidence names the module of each site, a row fails where one module fails, and the run ends with that table. Each file of the standard is where its location paragraph puts it, and each `go` and `mise` command of this skill runs in `<module>`, except where a step says otherwise.
- Run `git status --porcelain` and keep its output as `<before>`.
- `<remote>` is the remote of the current branch's upstream (an upstream whose remote is `.` counts as none), else the only remote of the repository; where there are several and no upstream, ask the user which one. `<default>` is the name after `refs/heads/` in `git ls-remote --symref <remote> HEAD`, else the branch that `git symbolic-ref --short refs/remotes/<remote>/HEAD` names without `<remote>/`; where both fail, or the repository has no remote, ask the user.
- Run `git fetch <remote> +refs/heads/<default>:refs/remotes/<remote>/<default>`. Where it runs, `<base>` is `<remote>/<default>`. Where the fetch fails, `<base>` is `<remote>/<default>` as last fetched where `refs/remotes/<remote>/<default>` exists, else ask the user. Where the repository has no remote, `<base>` is the local `<default>`; where that is missing too, ask the user. With no fresh fetch, the check of commits behind `<base>` below is skipped, and the plan says so.
- Where `HEAD` has no commit yet, skip this search and the next check. Else look for an earlier setup change that is not shipped. The candidates are:

  - each branch or worktree whose name holds `go-setup`;
  - the current branch, where it is not `<default>` and its commits that `<base>` lacks (`git log <base>..HEAD --name-only`), or its uncommitted files, touch a target of any row of the area table, whatever the area of this run; a workflow counts only where it is a file the templates write (`ci.yml`, `vuln.yml`, `release.yml`), and a test file not at all.

  A candidate is shipped where `<base>` holds its tip, or, where `gh` is installed (`command -v gh`), where its pull request was merged or closed (`gh pr list --head <branch> --state all`). The current branch is the exception: where `<base>` holds its tip and no such pull request exists, it is a fresh branch or a merged one, so ask the user which. Show the user each candidate that is not shipped, with the target files it touches, and ask whether to continue in it; where the only one is the current branch, its name holds `go-setup` and it has commits that `<base>` lacks, continue in it without the question. To continue in another, go into it now and take `<repo>`, `<module>` and `<before>` again there. Show the user the uncommitted files that `git status --porcelain` lists in the change you continue, and ask which of them earlier setup runs wrote: those count as files of this run, so they are removed from `<before>` and go into the commit. Every later step runs there.
- Where this run continues an earlier setup change, or the current branch is `<default>`, run `git rev-list --count HEAD..<base>` there; on another branch, skip this check: step 4 starts the change from `<base>` where it can. Where the count is above 0, tell the user the count and each file of a target of the area table that `git diff --name-only HEAD...<base>` lists, and ask whether to bring `<default>` in first, the way the project does it; on a yes, do it now, before step 2 reads the files.

Done when mise runs or the user knows it is missing, `<module>` holds a `go.mod`, `<before>` is kept, an earlier setup change is continued or set aside, and a branch behind `<default>` is brought up to date or the user said to go on.

## 2. Check the rules

Read the standard. Keep `git rev-parse HEAD` as `<checked>`: the commit this step checks; where `HEAD` has no commit yet, `<checked>` is empty. Where `cmd/` holds a binary and no GoReleaser config that the standard names exists, ask the user whether the project ships binaries: the area `release` and the rule `go-release` apply only where it does. For each rule of the standard, read the files that its "How to check" names, in this run, and decide `pass`, `fail` or `n-a`: a result of an earlier run or turn is no evidence. A rule that breaks any part of its "How to check" is `fail`. Apply the departure lines at the top of the standard, and judge a rule that a doc departs from also without the departure: where it passes so, the departure is no longer needed. Evidence is `path:line` with the checked keys quoted, or the name of the file or key that is missing; for `go-arch`, quote each rule's name with its `desc` or allow-list comment, each `files` glob that matches no file and each `deny` or `allow` path under the `module` path that matches no package, the doc line that points to `.golangci.yml`, and each doc line that states an import rule. A deny or allow path that is the `<path>/` partner of a `<path>$` entry that matches is no fault. The packages are the union of `mise exec -- go list -e -tags=<the tier tags> ./...` in `<module>` and in each module nested under it, and the directories of `git ls-files '*.go'` under `<module>` (a package that builds only on another OS); where Go cannot run yet, the directories alone, and say so in the evidence.

Show the user one table, the `fail` rows first, then `n-a`, then `pass`: rule, status, evidence, and for a failed rule its fix: the area of this skill that owns it, or for `go-arch` the `desc`, comment and doc edits that step 4 offers with the area `all`, and each rule or path fault, which stays the user's. Under the table, name each departure that is no longer needed, and say that the table judges the config only, and, where the mise config has a `quality` task, that `mise run quality` shows the findings in the code; else that the area `tools` adds it.

Where every rule of the area passes or is `n-a`, say so: step 3 then fills no placeholder but still checks the floors of the Go pin in its last paragraph, and step 4 plans, besides its optional items, only the docs delta, the removal of each departure that is no longer needed, and each pin raise that step 3 finds. Where mise is missing, or the user named all modules, the run ends here with the table. Else ask the user whether to plan the changes, in this run, after the table and before any action of a later step: the invocation of this skill, and an instruction given before it, do not answer this question. Where they want only the check, the run ends here with the table.

Done when each rule of the standard has a status and evidence, the user has the table, and the user has said in this run whether to plan, or mise is missing, or the user named all modules.

## 3. Fill the placeholders

Fill only the placeholders that the templates of the failed rules of the area hold.

| Placeholder | Value |
|---|---|
| `__MODULE__` | the `module` line of `go.mod` |
| `__BINARY__` | the directory under `cmd/`; where there are several or none, ask |
| `__GO_VERSION__` | `mise latest go@1.N`, at the higher of the minor `1.N` of the `go` line of `go.mod` and `1.23` (the gate runs `go mod tidy -diff`, Go 1.23+). Where this raises the `go` line, tell the user at step 4 |
| `__DEFAULT_BRANCH__` | `<default>` |

Where the project already pins a tool or an action at an exact version, in the mise config, `.tool-versions`, a `version:` input or a `uses:` SHA of a workflow, keep that version, and change it only where a rule requires it. A pin in the mise config, `.tool-versions` or a `uses:` SHA stays in its file, with no second pin. A tool version that a workflow input pins (`version:` of `golangci-lint-action` or `goreleaser-action`) moves to the mise config `[tools]`, and the plan replaces that step after `jdx/mise-action`: `golangci-lint-action` by `mise run lint` (or by `mise run quality` where the plan adds it to that workflow), `goreleaser-action` by a `run: goreleaser <its args>` step with its `env`, with `cache: false` on `jdx/mise-action` in a job that publishes (`goreleaser release` without `--snapshot`) or has write access, from its own `permissions`, the workflow's or the repository default. Run each `mise latest` and `mise exec` of this step from a directory outside the project, such as the system temp directory: there the project's mise config, its trust and its `GOTOOLCHAIN` do not apply. Resolve the current version only for a pin the project lacks: `mise latest <tool>` for a tool in `[tools]` (for example `mise latest go:gotest.tools/gotestsum`), and for an action `gh api repos/<owner>/<action>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<action>/commits/<tag> --jq .sha`. Where a command fails, keep the pin of the template and name it in the report.

A Go tool builds only with a Go at least as new as the `go` line of its own `go.mod`. For each Go tool pin, the kept and template ones included, read that line: `mise exec go@<Go pin> -- go mod download -json <tool-module>@v<version>` (mise installs that Go where it is missing) prints the path of that `go.mod` as `GoMod`, where `<tool-module>` is the module that holds the tool (`golang.org/x/tools` for `golang.org/x/tools/cmd/goimports`, `github.com/golangci/golangci-lint/v2` for golangci-lint). Where it is above the Go pin, take the newest version whose line is not, or plan a raise of the Go pin, and put the choice in the plan of step 4. The gate needs Go 1.23 or later for `go mod tidy -diff`, so a kept Go pin below it needs a raise in the plan. The `go` line of `<module>/go.mod` is a floor too: with `GOTOOLCHAIN=local`, every `go` command fails where the Go pin is below it, so a kept Go pin below it needs a raise in the plan.

Done when each placeholder and pin has a value and its source.

## 4. Plan and ask

For each failed rule of the area, list the target to write or merge and the template it comes from (the area table). Fit the templates to the project:

- Keep a test tier task, its tag in `vet` and in `run.build-tags`, and its place in `quality` only where a test file has that tier tag. Where `test:integration` stays and no test file has a negated tier constraint (`//go:build !integration`), `quality` runs it in place of `test`; else `quality` runs `test`, and `test:integration` where it stays. The tasks in `depends` run at the same time: where a project task that `quality` reaches already runs the same tests (a coverage task), keep the test task above in `quality`, take the other task out of `depends`, and name the change in the plan.
- Keep the `goreleaser` pin, the `release:check` task and its place in `quality` only where this run writes `.goreleaser.yaml` or a GoReleaser config that the standard names exists.
- List only the changes a failed rule requires and the pin changes that step 3 requires. Offer any other change as a separate, optional item, marked recommended or not, with the reason; the removal of each departure that is no longer needed is recommended. Any other change to a pin that step 3 kept is never recommended. The plan holds no change to the project's code: a finding in it is fixed only after the report of step 8, where the user asks for it.
- With the area `release` or `all`, where the project ships binaries and no workflow publishes a release (`goreleaser release`, itself, through a mise task or an action, or another tool such as `gh release create`), offer `release.yml` as an optional item: recommended, except where a doc of the project says that its releases are made another way. Say in the item that each pushed `v*` tag then publishes a release, and that it needs the `goreleaser` pin and the GoReleaser config, the project's or those of this plan. Read what that config publishes or signs besides the GitHub release (a tap in another repository, `dockers`, `signs`, an announcer): the job has only `contents: write` and `GITHUB_TOKEN`, so put each further permission, login step and secret in the item, and name each secret that the user must create before the first tag. Resolve the pins of its actions by the pin rules of step 3, also where every rule of the area passes. Keep its `mise run quality` step, and the words on the gate in its header, only where the mise config has `quality` or this run writes it. GoReleaser refuses a dirty tree: where a task that `quality` reaches leaves a file in the tree that git does not ignore, such as the binary of `go build ./...` in a module with one package, plan its `.gitignore` entry too.
- With the area `all`, where `go-arch` fails, offer as optional items the edits its evidence names: each `desc` or allow-list comment that does not state what it bans and why, with its new text drawn from what the coding doc and the package comments say of that layer; and the removal of each import rule that a doc `AGENTS.md` routes to states, recommended only where `.golangci.yml` holds the same rule (else the removal drops the rule). Name each depguard rule or path that the evidence finds at fault, such as a path that matches no package.
- Name where the change starts: the earlier setup change that step 1 continued, else, where `<checked>` is empty, a new branch on the unborn `HEAD`; else a new branch from `<base>` where `git diff --name-only <checked> <base>` lists no target, so that the check holds there too; else ask the user whether the change builds on `<checked>` or starts from `<base>`, which step 5 then reads again.
- Plan a `.gitignore` entry for each output that the written files make and the project does not ignore, such as `dist/` of GoReleaser.
- Name each check that the plan turns on for code it did not check before, such as a linter, linted tests or a build tag: it can fail on the project's existing code, and step 6 reports each such finding.
- Where `instruction-writing:writing-project-docs` is in your available skills, first call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, so that the plan names the files its rules give. List the docs delta: each target doc, a new one included, what it gets, and each route with the section that holds it (a new section by its heading). The delta holds only what the docs lack, so a route or section that is already there is not written again. Its items:

  - `AGENTS.md`: the route of a tooling edit to `go-dev:go-standard`, written as a call of the Skill tool even where it or a setup skill loaded earlier in the session, and the route of each doc other than `AGENTS.md` and `CLAUDE.md` that the delta creates, or writes to while `AGENTS.md` does not route to it.
  - `CLAUDE.md`, where it does not import `@AGENTS.md`: that import line, since a `CLAUDE.md` or `CLAUDE.local.md` keeps Claude Code from reading `AGENTS.md` by itself; where it is missing, a new `CLAUDE.md` with that line alone, so that `AGENTS.md` also loads beside a `CLAUDE.local.md`. Its other content stays for the user.
  - `.claude/settings.json`, where it does not enable `go-dev`: `"go-dev@<marketplace>": true` in `enabledPlugins`, with `<marketplace>` the name its other entries give this marketplace, else `claude-dev-tools`. Without it, the route does nothing.
  - The testing doc (where the project has none, the new file the docs rules give): the test tiers, and the gate `mise run quality` once the mise config has `quality` or this run writes it.
  - The coding doc, where the project has layers: the layers and what goes in each, and a pointer to `.golangci.yml` for the import rules.
  - Each doc whose text the written files make wrong (another gate command, a lint or test command, an install step for a tool that mise now pins): that text, replaced.

  Any other doc edit is an optional item.
- Where `<module>` is not `<repo>`, set `working_directory` of `jdx/mise-action` and `defaults.run.working-directory` of each workflow to the path of `<module>` under `<repo>`.

Where the list is empty and no file of an earlier setup change waits for its commit, the run ends with the table of step 2; where one waits, go on to the gate and the commit. Else show the list and ask the user to agree (AskUserQuestion, or a plain question).

Done when the user agreed to the list, or to a part of it, or the list is empty.

## 5. Write and merge

Before the first write, start the setup as one change, apart from the user's other work: in its own branch or worktree from the start that step 4 named (where that is `<base>`, with `--no-track`, so that a push cannot go to `<default>`), the way the project and this session start a change, with `go-setup` in its branch name inside the project's branch naming, unless step 1 went into an earlier one. In a new branch or worktree, take `<repo>`, `<module>` and `<before>` again there, read each target of the plan again, ask the user where one differs from what step 2 read, and run each later command there. Write a missing file from its template. Where mise reports that a config is not trusted, at this step or the next, run `mise trust`: the user agreed to the file at step 4. Where `.golangci.yml` exists without `version: "2"`, run `mise exec -- golangci-lint migrate` in `<module>` before the merge. It drops the comments: copy each comment of the backup it writes next to the config (`.golangci.bck.yml` or the same name with another extension) back to its key, then delete the backup. Merge into a file that exists: add or change only the keys a failed rule names, and keep the rest of the project's content, such as extra tools, extra tasks and their order, depguard rules, extra workflow jobs and steps, and comments.

Done when each agreed file is written or merged and holds no `__` placeholder.

## 6. Run the gate

Run `mise install`, then `mise run --continue-on-error quality`, so that one failed task does not hide the others, then judge each rule again by the criteria of step 2, without its questions. Decide from the message and file of each failure whether the written files cause it, and leave the git state as it is: run no `git stash`, `checkout`, `reset` or `restore` to compare with the old tree. Fix a failure that the written files cause. Report a failure in the project's own code (a lint finding, a failing test, an unformatted file) with its count and each file and line, and leave it to the user: the gate stays red until it is fixed, so offer the fix as a separate step after the report.

Done when each rule of the area passes, or each remaining failure is reported with its cause.

## 7. Docs

Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and write with it the agreed delta and each agreed optional doc item, such as the removal of a departure no longer needed: the same files, routes and content as the plan of step 4. A file, route, section or preamble the plan did not list, and a move or cut of existing doc content that the plan did not list, is left for the user. Where it is not in your available skills, list the delta and the agreed doc items for the user, and write no doc.

Done when the agreed delta and doc items are in the docs, or listed for the user.

## 8. Commit and report

Commit the files this run wrote, the way the project commits a change, once the gate is green. With a red gate, or where a file this run wrote held uncommitted changes in `<before>`, hold the commit and give the reason in the report.

Report the files written and merged, each pin with its version and source (kept, resolved or template), the commits, the gate result, the table of step 2 with each rule's new status, and each failure and doc move left for the user. Where this run wrote the `enabledPlugins` entry or listed it for the user, also say under what is left for the user that the entry installs nothing: each contributor runs `claude plugin marketplace add hk9890/claude-dev-tools` once, then `claude plugin install go-dev@<marketplace> --scope project` in each clone, or once with `--scope user`. Push or merge nothing: with a commit, tell the user that the change is ready to ship, and that the push and the pull request are theirs, the way the project does them.

Done when the report has each of these parts.
