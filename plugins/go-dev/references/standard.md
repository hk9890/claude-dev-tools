# Go standard

The tooling standard of a Go module: tool pins, tasks, lint, tests, CI and release. `libexec/go-audit.py` checks each rule not marked **judgment**; the agent judges the rest by reading the project.

**Severity.** `must`: the gate is not trustworthy without it. `should`: the default; a project can keep a different choice where its docs give the reason. `may`: an option, never a failure the user must fix.

**Area.** The `go-setup` area that writes the fix. `arch-rules` means `/go-dev:go-arch-rules`.

**Files.** `.goreleaser.yaml` means `.goreleaser.yaml` or `.goreleaser.yml`. `.mise.toml` means the first of `.mise.toml`, `mise.toml`, `.config/mise.toml`, `.config/mise/config.toml`, `mise/config.toml` and `.mise/config.toml` that exists. A workflow file that does not parse is named in the evidence of each workflow rule, and the rule judges the other workflow files; a release workflow file that does not parse fails `go-release-workflow`.

**Build tags.** A tag of a `//go:build` line is a word that no `!` covers, also no `!` before a group that holds it: `//go:build !(integration || live)` has no tag. Platform and toolchain words are not tags: GOOS and GOARCH values, `unix`, `cgo`, `gc`, `gccgo`, `ignore`, `race`, `msan`, `asan`, `purego`, `netgo`, `osusergo`, `goexperiment.*` and `go1.N`.

## Tools and tasks

All tools run through mise, so a developer and CI run the same versions with one command.

| Id | Severity | Area | Rule | Reason |
|---|---|---|---|---|
| go-mise-tools | must | tools | `.mise.toml` `[tools]` pins an exact version of `go` (not needed where a committed `go.work` has a `toolchain` line), and with the `go:` backend `gotest.tools/gotestsum`, `golang.org/x/tools/cmd/goimports`, `github.com/golangci/golangci-lint/v2/cmd/golangci-lint` and `golang.org/x/vuln/cmd/govulncheck`; `goreleaser` where `.goreleaser.yaml` exists. No `latest`, no prefix such as `1.27`. | A floating version changes the gate without a commit. |
| go-mise-cgo | must | tools | `[env] CGO_ENABLED = "0"`, and each task that runs `-race` sets `CGO_ENABLED = "1"` in its own env. | The binary stays static; the race detector needs cgo. |
| go-mod-no-toolchain | should | tools | `go.mod` has no `toolchain` line, and its `go 1.N` minor is the minor of the mise `go`. | mise owns the toolchain; a `toolchain` line newer than the mise `go` makes `go` download a second one. |
| go-tasks | must | tools | Tasks `build`, `fmt`, `fmt:check`, `vet`, `lint`, `tidy:check`, `vuln`, `test`, `quality` exist. The names are the contract; the commands are the project's. | Agents and CI call the same names in every project. |
| go-quality-full | should | tests | Where a test file has a tier tag, a `quality:full` task runs `quality` and then the slow tiers. | One command runs every tier before a hand-off. |
| go-quality-gate | must | tools | `quality` depends on, or runs, `fmt:check`, `vet`, `lint`, `tidy:check`, `build` and `test`. | `quality` is the one pre-commit gate; CI runs the same task. |
| go-fmt | must | tools, lint | `fmt:check` runs `goimports -local <module path> -l`, folds stderr into its output (`2>&1`) and fails when the output is not empty. `.golangci.yml` has no `formatters` section. | `-l` alone exits 0 on unformatted files, and a goimports error on stderr passes unseen. One formatter, so lint and `fmt` never disagree. |
| go-tidy-check | should | tools | `tidy:check` runs `go mod tidy -diff`. | It fails on an untidy module and writes nothing. |
| go-coverage | may | tests | A `test:coverage:summary` task reports coverage per package. No gate on the number. | Coverage shows gaps; a threshold invites tests written for the number. |
| go-gitignore | should | tools | `.gitignore` covers `/bin/`, `/dist/`, `coverage.out` and `*.test`. | Build output stays out of commits. |

## Lint

| Id | Severity | Area | Rule | Reason |
|---|---|---|---|---|
| go-lint-base | must | lint | `.golangci.yml` has `version: "2"`, `linters.default: none`, and `linters.enable` holds at least `staticcheck`, `errcheck`, `ineffassign`, `unused` and `govet`. No `run.tests: false`. | An explicit list does not change when golangci-lint changes its defaults. Test code gets the same checks. |
| go-lint-timeout | should | lint | `run.timeout: 5m`. | golangci-lint v2 has no timeout by default, so a hung run blocks CI until the job limit. |
| go-lint-tags | must | lint | `run.build-tags` holds every tag of a `//go:build <tag>` line in a `*_test.go` file, and the `vet` task passes `-tags` for each of them. | Without the tag, lint and vet never see the tagged tests. |
| go-depguard | must | arch-rules | Applies where one first-party package imports another; else `n-a`. `depguard` is enabled; each `files` entry starts with `${base-path}`, `!${base-path}`, `$all`, `$test` or `!$test`; each `deny` entry has a non-empty `desc`. The script fails a `deny` without a trailing `$` where another first-party package path starts with it and continues with a letter, not a `/`. **judgment**: each `desc` names the docs section that states the rule; the layer doc names depguard and each rule. | The layer rules of the docs are enforced by the linter, not by review. See [depguard pitfalls](#depguard-pitfalls). |
| go-non-import-rules | should | arch-rules | **judgment**: a rule about what code may call (a behaviour) is a `forbidigo` rule or an AST test; a rule about what a package may reach through other packages (transitive) is a test with `golang.org/x/tools/go/packages`. | depguard sees only the direct imports of a file. |

### depguard pitfalls

- `deny` matches by import-path prefix: `example.com/m/internal/core` also denies `example.com/m/internal/coreutil` and every package below `core`. End the path with `$` to deny one exact package. To deny a package and its subtree, write two entries, `<path>$` and `<path>/`.
- depguard matches `files` globs against the absolute path. `**/internal/core/**` matches every file of a checkout that sits under a directory `.../internal/core/`, and a relative glob such as `internal/core/**` matches nothing. Start each glob with `${base-path}`.
- depguard sees the direct imports of a file only. A ban on what a package reaches through others needs a `go/packages` test.
- A ban on a call, not an import, needs `forbidigo` or an AST test.

## Tests

| Id | Severity | Area | Rule | Reason |
|---|---|---|---|---|
| go-test-tiers | should | tests | The tier tags are `integration` and `live`. Each file with `//go:build <tier>` has a name that ends in `<tier>_test.go`. **judgment**: a live test skips with a reason when its substrate (a service, a binary, a credential) is missing. | The name shows the tier without opening the file. A missing substrate is not a code failure. |
| go-test-race | must | tests | Each test task that `quality` runs passes `-race`. | A data race fails the gate, not production. |
| go-doc-check | should | tests | **judgment**: a test checks the links and anchors of the docs and runs in `quality`. | Agents follow the doc links; a dead link sends them nowhere. |

## CI

| Id | Severity | Area | Rule | Reason |
|---|---|---|---|---|
| go-vuln | must | ci | The `vuln` task runs `govulncheck ./...`. A workflow apart from the quality workflow runs `mise run vuln` on `schedule` (also on `workflow_dispatch` and on a pull request that changes `go.mod` or `go.sum`). `quality` does not reach `vuln`. | govulncheck needs the network, and a new advisory turns it red without a code change: it reports, it does not block an unrelated merge. |
| go-ci | should | ci | A workflow on `pull_request` uses `jdx/mise-action` and runs `mise run quality`. No step runs `go test`, `go vet` or `golangci-lint` outside `mise run`. | CI runs the local gate, so a green local run predicts a green CI run. |
| go-dependabot | should | ci | `.github/dependabot.yml` has a `gomod` entry for each directory with a `go.mod`. | Module updates arrive as reviewed PRs. |

## Release

| Id | Severity | Area | Rule | Reason |
|---|---|---|---|---|
| go-build-stamp | should | release | Where `.goreleaser.yaml` exists, the mise `build` task and the goreleaser `ldflags` set the same `-X` targets: `Version`, `Commit` and `Date`. **judgment**: `--version` prints the same form of `Version` from both builds (with or without the `v`, the same in both): compare the `Version` value of the build task (for example `git describe`, with a `v`) with the goreleaser `ldflags` value (`{{ .Version }}` has no `v`), and any prefix strip in the code that prints it. | A local build and a release build report themselves the same way. |
| go-goreleaser | must | release | Where `.goreleaser.yaml` exists: `version: 2`; each build has `CGO_ENABLED=0` in `env`, `-trimpath` in `flags` and `-s -w` in `ldflags`; `signs` runs `cosign` with `--bundle`; `sboms` is present. | Static, reproducible, signed binaries with an SBOM. |
| go-release-check | should | release | Where goreleaser is configured, a pull-request workflow runs `goreleaser release --snapshot`, or `goreleaser check` at least. | A broken release config fails on the PR, not on release day. |
| go-release-workflow | should | release | The release workflow triggers on `workflow_dispatch`, stops unless `GITHUB_REF_TYPE` (or `github.ref_type`) is `tag`, and runs a gate job without write permissions before the job that publishes. `n-a` where there is no release workflow and no `.goreleaser.yaml`. | A re-tag cannot publish by accident, and third-party code in the gate never holds a write token. |
| go-licenses | may | release | Where `.goreleaser.yaml` exists, the release bundles the licences of the linked modules: a goreleaser `before` hook that runs `go-licenses`, or a third-party licence file in the archives. | Some licences require their text to ship with the binary. |
