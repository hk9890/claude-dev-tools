#!/usr/bin/env bash
# test-go-audit.sh — libexec/go-audit.py of go-dev, against fixture Go projects.
#
# The conforming fixture is built from the go-setup templates with the placeholders
# filled, so the test also proves that the templates meet the standard. Each mutation
# breaks one rule and asserts that this rule flips to fail.
#
# Exit codes: 0 — all assertions passed; 1 — one or more failed; 77 — python3 < 3.11.
# The sed scripts of the mutations hold a literal $: single quotes are meant.
# shellcheck disable=SC2016
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
PLUGIN="$REPO_ROOT/plugins/go-dev"
SCRIPT="$PLUGIN/libexec/go-audit.py"
STANDARD="$PLUGIN/references/standard.md"
ASSETS="$PLUGIN/skills/go-setup/assets"

if ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
  echo "SKIP: go-audit.py needs python3 3.11 or later"
  exit 77
fi
PY="$(python3 -c 'import sys; print(sys.executable)')"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
expect() { local label="$1"; shift; if "$@"; then ok "$label"; else fail "$label"; fi; }

# The script reads YAML only through mikefarah's yq; another yq counts as missing.
HAVE_YQ=0
[[ "$(yq --version 2>/dev/null)" == *mikefarah* ]] && HAVE_YQ=1

WORK="$(mktemp -d)" || { echo "FAIL: mktemp failed" >&2; exit 1; }
trap 'rm -rf "$WORK"' EXIT

fill() {
  sed -e 's|__MODULE__|example.com/fx|g' -e 's|__BINARY__|fx|g' \
      -e 's|__GO_VERSION__|1.27.4|g' -e 's|__DEFAULT_BRANCH__|main|g' "$1" > "$2"
}

# A conforming project: the templates, a depguard rule, and three packages where
# cmd/fx and internal/adapter import internal/core.
make_fixture() {
  local d="$1"
  mkdir -p "$d/.github/workflows" "$d/cmd/fx" "$d/internal/core" "$d/internal/adapter" "$d/internal/build"
  printf 'module example.com/fx\n\ngo 1.27.4\n' > "$d/go.mod"
  fill "$ASSETS/mise.toml" "$d/.mise.toml"
  fill "$ASSETS/goreleaser.yaml" "$d/.goreleaser.yaml"
  fill "$ASSETS/gitignore" "$d/.gitignore"
  fill "$ASSETS/dependabot.yml" "$d/.github/dependabot.yml"
  fill "$ASSETS/build.go" "$d/internal/build/build.go"
  for wf in ci vuln release; do fill "$ASSETS/workflows/$wf.yml" "$d/.github/workflows/$wf.yml"; done
  fill "$ASSETS/golangci.yml" "$d/.golangci.yml"
  sed -i 's|^    - govet$|    - govet\n    - depguard|' "$d/.golangci.yml"
  cat >> "$d/.golangci.yml" <<'EOF'
  settings:
    depguard:
      rules:
        core:
          files:
            - "${base-path}/internal/core/**"
            - "!$test"
          deny:
            - pkg: example.com/fx/internal/adapter
              desc: the core reaches a tool only through a port (docs/CODING.md#layers)
EOF
  printf 'package core\n\nfunc Run() {}\n' > "$d/internal/core/core.go"
  printf '//go:build integration\n\npackage core\n' > "$d/internal/core/core_integration_test.go"
  printf '//go:build live\n\npackage core\n' > "$d/internal/core/core_live_test.go"
  printf 'package adapter\n\nimport "example.com/fx/internal/core"\n\nfunc Use() { core.Run() }\n' > "$d/internal/adapter/adapter.go"
  printf 'package main\n\nimport (\n\t"fmt"\n\n\t"example.com/fx/internal/build"\n\t"example.com/fx/internal/core"\n)\n\nfunc main() { core.Run(); fmt.Println(build.Line()) }\n' > "$d/cmd/fx/main.go"
}

# status <dir> <rule-id> — the status the script reports for one rule.
status() {
  "$PY" "$SCRIPT" "$1" | awk -F'\t' -v id="$2" '$1 == id {print $3}'
}

# YAML rules need yq; without it they report skip, which the mutation would not flip.
YAML_RULES=" go-lint-base go-lint-timeout go-lint-tags go-depguard go-vuln go-ci go-build-stamp go-goreleaser go-release-check go-release-workflow go-licenses go-dependabot "

# mutate <rule-id> <description> <command...> — copy the fixture, run the command in the
# copy, and assert that the rule fails there.
mutate() {
  local id="$1" what="$2"; shift 2
  if [[ "$HAVE_YQ" -eq 0 && "$YAML_RULES" == *" $id "* ]]; then
    echo "SKIP: $id ($what) needs yq"
    return
  fi
  local d="$WORK/m-$PASS-$FAIL-$RANDOM"
  cp -R "$WORK/ok" "$d"
  (cd "$d" && "$@") || { fail "$id: the mutation '$what' did not apply"; return; }
  local got; got="$(status "$d" "$id")"
  if [[ "$got" == fail ]]; then ok "$id fails when $what"; else fail "$id: expected fail when $what, got '$got'"; fi
}

# keep <rule-id> <description> <command...> — as mutate, but the change keeps the project
# conforming, so the rule must still pass.
keep() {
  local id="$1" what="$2"; shift 2
  if [[ "$HAVE_YQ" -eq 0 && "$YAML_RULES" == *" $id "* ]]; then
    echo "SKIP: $id ($what) needs yq"
    return
  fi
  local d="$WORK/k-$PASS-$FAIL-$RANDOM"
  cp -R "$WORK/ok" "$d"
  (cd "$d" && "$@") || { fail "$id: the change '$what' did not apply"; return; }
  local got; got="$(status "$d" "$id")"
  if [[ "$got" == pass ]]; then ok "$id still passes when $what"; else fail "$id: expected pass when $what, got '$got'"; fi
}

make_fixture "$WORK/ok"

# ---- the conforming fixture ---------------------------------------------------------

out="$("$PY" "$SCRIPT" "$WORK/ok")"; code=$?
expect "exit 0 on a Go project (got $code)" test "$code" -eq 0
while IFS=$'\t' read -r id severity st evidence; do
  [[ "$severity" == may ]] && continue
  if [[ "$st" == pass ]]; then ok "conforming fixture: $id passes"
  elif [[ "$st" == skip && "$HAVE_YQ" -eq 0 ]]; then echo "SKIP: $id needs yq"
  else fail "conforming fixture: $id is $st — $evidence"; fi
done <<< "$out"

# ---- one mutation per rule -----------------------------------------------------------

mutate go-mise-tools "gotestsum is pinned to latest" sed -i 's|^"go:gotest.tools/gotestsum" = .*|"go:gotest.tools/gotestsum" = "latest"|' .mise.toml
mutate go-mise-tools "go is pinned to a prefix" sed -i 's|^go = .*|go = "1.27"|' .mise.toml
mutate go-mise-cgo "[env] turns cgo on" sed -i 's|^CGO_ENABLED = "0"|CGO_ENABLED = "1"|' .mise.toml
mutate go-mise-cgo "a -race task has no CGO_ENABLED 1" sed -i '/^\[tasks.test.env\]/,+1d' .mise.toml
mutate go-mod-no-toolchain "go.mod has a toolchain line" sh -c 'echo "toolchain go1.27.4" >> go.mod'
mutate go-mod-no-toolchain "the go.mod minor differs from mise" sed -i 's|^go 1.27.4|go 1.26|' go.mod
mutate go-tasks "the vuln task is missing" sed -i 's|^\[tasks.vuln\]|[tasks.vulncheck]|' .mise.toml
mutate go-quality-gate "quality does not reach tidy:check" sed -i 's|"lint", "tidy:check", |"lint", |' .mise.toml
mutate go-quality-full "quality:full is missing" sed -i '/^\[tasks."quality:full"\]/,$d' .mise.toml
mutate go-fmt "fmt:check does not fold stderr" sed -i 's| -l \. 2>&1| -l .|' .mise.toml
mutate go-fmt "fmt:check lacks -local" sed -i 's|goimports -local example.com/fx -l|goimports -l|' .mise.toml
mutate go-fmt ".golangci.yml has a formatters section" sh -c 'printf "formatters:\n  enable: [gofmt]\n" >> .golangci.yml'
mutate go-tidy-check "tidy:check does not use -diff" sed -i 's|go mod tidy -diff|go mod tidy|' .mise.toml
mutate go-test-race "the test task has no -race" sed -i 's|pkgname-and-test-fails -- -race ./...|pkgname-and-test-fails -- ./...|' .mise.toml
mutate go-test-tiers "an integration test is not named for its tier" mv internal/core/core_integration_test.go internal/core/core_test.go
mutate go-test-tiers "a test file has a tag that is not a tier" sh -c 'printf "//go:build slow\n\npackage core\n" > internal/core/slow_test.go'
mutate go-gitignore "*.test is not ignored" sed -i '/^\*\.test$/d' .gitignore
mutate go-coverage "test:coverage:summary is missing" sed -i 's|^\[tasks."test:coverage:summary"\]|[tasks.cover]|' .mise.toml
mutate go-lint-base "errcheck is not enabled" sed -i '/^    - errcheck$/d' .golangci.yml
mutate go-lint-base "linters.default is standard" sed -i 's|^  default: none|  default: standard|' .golangci.yml
mutate go-lint-timeout "run.timeout is 10m" sed -i 's|timeout: 5m|timeout: 10m|' .golangci.yml
mutate go-lint-tags "build-tags lacks integration" sed -i '/^    - integration$/d' .golangci.yml
mutate go-lint-tags "vet lacks -tags=live" sed -i 's| && go vet -tags=live ./...||' .mise.toml
mutate go-depguard "a files glob does not start at base-path" sed -i 's|"\${base-path}/internal/core/\*\*"|"**/internal/core/**"|' .golangci.yml
mutate go-depguard "a deny has no desc" sed -i '/desc: the core reaches/d' .golangci.yml
mutate go-depguard "depguard is not enabled" sed -i '/^    - depguard$/d' .golangci.yml
mutate go-depguard "an open deny also matches a sibling package" sh -c 'mkdir internal/adapterx && printf "package adapterx\n" > internal/adapterx/x.go'
mutate go-vuln "the vuln workflow has no schedule" sed -i '/^  schedule:$/,/cron:/d' .github/workflows/vuln.yml
mutate go-vuln "quality reaches vuln" sed -i 's|"test", "test:integration"\]|"test", "test:integration", "vuln"]|' .mise.toml
mutate go-ci "CI re-spells go test outside mise run" sh -c 'printf "      - run: go test ./...\n" >> .github/workflows/ci.yml'
mutate go-ci "CI does not use mise-action" sed -i '/jdx\/mise-action/d' .github/workflows/ci.yml
mutate go-build-stamp "goreleaser sets no Date" sed -i '/build.Date=/d' .goreleaser.yaml
mutate go-goreleaser "the build has no -trimpath" sed -i '/^      - -trimpath$/d' .goreleaser.yaml
mutate go-goreleaser "there are no sboms" sed -i '/^sboms:$/,/artifacts: archive/d' .goreleaser.yaml
mutate go-release-check "quality runs no goreleaser check" sed -i 's|"build", "release:check", |"build", |' .mise.toml
mutate go-release-workflow "the release workflow has no tag guard" sed -i 's|"\$GITHUB_REF_TYPE" != tag|-z "$GITHUB_REF_NAME"|' .github/workflows/release.yml
mutate go-release-workflow "the release workflow is not valid YAML" sh -c 'printf "jobs: [\n" >> .github/workflows/release.yml'
mutate go-release-workflow "the gate job holds a write token" sed -i 's|^  quality:$|  quality:\n    permissions:\n      contents: write|' .github/workflows/release.yml
mutate go-dependabot "dependabot has no gomod entry" sed -i 's|package-ecosystem: gomod|package-ecosystem: pip|' .github/dependabot.yml
mutate go-release-workflow "the tag guard compares to branch" sed -i 's|"\$GITHUB_REF_TYPE" != tag|"$GITHUB_REF_TYPE" != branch|' .github/workflows/release.yml
mutate go-release-workflow "no job and no top level sets permissions" sed -i '/^permissions:$/,/^  contents: read$/d' .github/workflows/release.yml
mutate go-lint-base ".golangci.yml is a list at the top level" sh -c 'printf -- "- a\n" > .golangci.yml'
mutate go-ci "a workflow file holds only a string" sh -c 'printf "just text\n" > .github/workflows/ci.yml'
mutate go-depguard "a deny entry is a plain string" sed -i 's|^            - pkg: example.com/fx/internal/adapter$|            - example.com/fx/internal/adapter|; /desc: the core reaches/d' .golangci.yml

mutate go-test-tiers "a word in a group is a tag that is not a tier" sh -c 'printf "//go:build !windows && (slow || race)\n\npackage core\n" > internal/core/slow_test.go'

# ---- changes that keep the project conforming -----------------------------------------

keep go-release-workflow "a release-drafter workflow sorts before release.yml" sh -c 'printf "name: Drafter\non:\n  push:\njobs:\n  draft:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo draft\n" > .github/workflows/release-drafter.yml'
keep go-lint-tags "a unit test has a negated tag" sh -c 'printf "//go:build !integration\n\npackage core\n" > internal/core/unit_test.go'
keep go-depguard "a deny ends in / for the subtree" sh -c 'sed -i "s|^            - pkg: example.com/fx/internal/adapter\$|            - pkg: example.com/fx/internal/adapter/|" .golangci.yml && mkdir internal/adapter/x && printf "package x\n" > internal/adapter/x/x.go'
keep go-test-tiers "a unit test excludes both tiers in a negated group" sh -c 'printf "//go:build !(integration || live)\n\npackage core\n" > internal/core/unit_test.go'
keep go-lint-tags "a unit test excludes both tiers in a negated group" sh -c 'printf "//go:build !(integration || live)\n\npackage core\n" > internal/core/unit_test.go'
keep go-test-tiers "a test file needs the race detector" sh -c 'printf "//go:build race\n\npackage core\n" > internal/core/race_test.go'
keep go-test-tiers "a test file needs a toolchain feature" sh -c 'printf "//go:build goexperiment.synctest && !msan && (purego || netgo || osusergo || asan)\n\npackage core\n" > internal/core/sync_test.go'
for at in mise.toml .config/mise.toml .config/mise/config.toml mise/config.toml .mise/config.toml; do
  keep go-tasks "the mise config is at $at" sh -c "mkdir -p \"\$(dirname $at)\" && mv .mise.toml $at"
done
keep go-quality-gate "quality runs a task with a flag before its name" sed -i 's|"test", "test:integration"\]|"test:integration"]\nrun = "mise run --force test"|' .mise.toml
keep go-release-workflow "the tag guard spells \${GITHUB_REF_TYPE}" sed -i 's|"\$GITHUB_REF_TYPE" != tag|"${GITHUB_REF_TYPE}" != tag|' .github/workflows/release.yml
keep go-release-workflow "the tag guard spells \${{ github.ref_type }}" sed -i 's|"\$GITHUB_REF_TYPE" != tag|"${{ github.ref_type }}" != "tag"|' .github/workflows/release.yml
for id in go-vuln go-ci go-release-check go-release-workflow; do
  keep "$id" "another workflow file is not valid YAML" sh -c 'printf "jobs: [\n" > .github/workflows/broken.yml'
done
if [[ "$HAVE_YQ" -eq 1 ]]; then
  bad="$WORK/bad-wf"
  cp -R "$WORK/ok" "$bad"
  printf 'jobs: [\n' > "$bad/.github/workflows/broken.yml"
  evidence="$("$PY" "$SCRIPT" "$bad" | awk -F'\t' '$1 == "go-ci" {print $4}')"
  expect "go-ci names the workflow file that does not parse (got '$evidence')" test -n "$(grep -F .github/workflows/broken.yml <<< "$evidence")"
fi
keep go-build-stamp "goreleaser writes the module as {{ .ModulePath }}" sed -i 's|-X example.com/fx/internal/build|-X {{ .ModulePath }}/internal/build|' .goreleaser.yaml

# The filled build.go template must compile.
if command -v go >/dev/null; then
  if (cd "$WORK/ok" && GOFLAGS=-mod=mod go vet ./internal/build/ 2>&1); then
    ok "the build.go template compiles and passes go vet"
  else
    fail "the build.go template does not pass go vet"
  fi
else
  echo "SKIP: go not on PATH, so the build.go template is not compiled"
fi

# ---- n-a, usage, --json, no yq ----------------------------------------------------------

na="$WORK/na"
mkdir -p "$na"
printf 'module example.com/na\n\ngo 1.27.4\n' > "$na/go.mod"
printf 'package na\n' > "$na/na.go"
for id in go-depguard go-goreleaser go-build-stamp go-release-workflow; do
  got="$(status "$na" "$id")"
  expect "$id is n-a in a module with one package and no goreleaser (got '$got')" test "$got" == n-a
done

code=0; "$PY" "$SCRIPT" "$WORK" >/dev/null 2>&1 || code=$?
expect "exit 2 on a directory with no go.mod (got $code)" test "$code" -eq 2
code=0; "$PY" "$SCRIPT" >/dev/null 2>&1 || code=$?
expect "exit 2 with no argument (got $code)" test "$code" -eq 2

if "$PY" "$SCRIPT" --json "$WORK/ok" | python3 -c 'import json, sys; d = json.load(sys.stdin); assert all({"id", "severity", "status", "evidence"} <= set(r) for r in d)'; then
  ok "--json prints an array of {id, severity, status, evidence}"
else
  fail "--json output does not parse as the documented array"
fi

nyq="$WORK/bin"
mkdir -p "$nyq"
ln -s "$(command -v git)" "$nyq/git"
code=0; noyq_out="$(PATH="$nyq" "$PY" "$SCRIPT" "$WORK/ok")" || code=$?
expect "exit 0 without yq on PATH (got $code)" test "$code" -eq 0
for id in $YAML_RULES; do
  line="$(awk -F'\t' -v id="$id" '$1 == id' <<< "$noyq_out")"
  if [[ "$line" == *$'\tskip\tyq not on PATH' ]]; then ok "$id skips without yq"; else fail "$id without yq: '$line'"; fi
done

kyq="$WORK/kbin"
mkdir -p "$kyq"
ln -s "$(command -v git)" "$kyq/git"
printf '#!/bin/sh\necho "yq 3.2.3"\n' > "$kyq/yq"
chmod +x "$kyq/yq"
code=0; kyq_out="$(PATH="$kyq" "$PY" "$SCRIPT" "$WORK/ok")" || code=$?
expect "exit 0 with a yq that is not mikefarah's (got $code)" test "$code" -eq 0
for id in $YAML_RULES; do
  line="$(awk -F'\t' -v id="$id" '$1 == id' <<< "$kyq_out")"
  if [[ "$line" == *$'\tskip\t'*"$kyq/yq"*mikefarah* ]]; then ok "$id skips with a yq that is not mikefarah's"; else fail "$id with another yq: '$line'"; fi
done

# ---- the script and standard.md name the same rules -----------------------------------------

in_list() {
  local needle="$1" item; shift
  for item in "$@"; do [[ "$item" == "$needle" ]] && return 0; done
  return 1
}
mapfile -t script_rules < <(grep -oE "^    \('go-[a-z-]+', '(must|should|may)'" "$SCRIPT" | sed -E "s/^    \('([a-z-]+)', '([a-z]+)'/\1 \2/")
mapfile -t standard_rules < <(grep -oE '^\| go-[a-z-]+ \| (must|should|may) \|' "$STANDARD" | sed -E 's/^\| ([a-z-]+) \| ([a-z]+) \|/\1 \2/')
mapfile -t judgment_only < <(grep -E '^\| go-[a-z-]+ \| [a-z]+ \| [^|]+ \| \*\*judgment\*\*' "$STANDARD" | sed -E 's/^\| ([a-z-]+) .*/\1/')
[[ "${#script_rules[@]}" -gt 0 && "${#standard_rules[@]}" -gt 0 ]] || fail "no rule ids parsed from the script or standard.md"
for rule in "${script_rules[@]}"; do
  expect "standard.md has ${rule% *} at severity ${rule#* }, as the script does" in_list "$rule" "${standard_rules[@]}"
done
for rule in "${standard_rules[@]}"; do
  id="${rule% *}"
  if in_list "$id" "${judgment_only[@]}"; then
    expect "$id is judgment-only and stays out of the script" test -z "$(grep -F "('$id'," "$SCRIPT")"
  else
    expect "$id of standard.md is in the script" in_list "$rule" "${script_rules[@]}"
  fi
done

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
