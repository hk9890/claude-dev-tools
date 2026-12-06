#!/usr/bin/env bash
# test-ts-audit.sh — the ts-dev audit script against fixture projects.
#
# The conforming fixture is built from ts-setup's own templates, so a template that
# drifts from the standard fails here too. Each mutation breaks one rule and asserts
# that rule flips to fail.
#
# Without mikefarah's yq on PATH the YAML rules are expected to report skip.
#
# Exit codes: 0 — all assertions passed; 1 — one or more failed; 77 — python3 < 3.11.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
PLUGIN="$REPO_ROOT/plugins/ts-dev"
SCRIPT="$PLUGIN/libexec/ts-audit.py"
STANDARD="$PLUGIN/references/standard.md"
ASSETS="$PLUGIN/skills/ts-setup/assets"

PY="$(command -v python3 || true)"
if [[ -z "$PY" ]] || ! "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 11))'; then
  echo "SKIP: python3 3.11+ not on PATH"
  exit 77
fi

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

assert_eq() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then ok "$label"; else
    fail "$label — expected $(printf '%q' "$expected"), got $(printf '%q' "$actual")"; fi
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# status <dir> <rule-id> — the status column of that rule's line.
status() { "$PY" "$SCRIPT" "$1" | awk -F'\t' -v id="$2" '$1 == id { print $3 }'; }

# edit <file> <python expression over s> — rewrite a file in place.
edit() { "$PY" - "$1" "$2" <<'EOF'
import sys
path, expr = sys.argv[1], sys.argv[2]
s = open(path).read()
open(path, "w").write(eval(expr))
EOF
}

# A conforming Bun project, assembled from the setup templates.
BASE="$WORK/base"
mkdir -p "$BASE/src/core" "$BASE/src/ui"
cp -R "$ASSETS/." "$BASE/"
"$PY" - "$BASE" <<'EOF'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
fragment = json.loads((root / "package-scripts.json").read_text())
(root / "package-scripts.json").unlink()
package = {"name": "fixture", **fragment}
(root / "package.json").write_text(json.dumps(package, indent=2))
for path in root.rglob("*"):
    if path.is_file():
        text = path.read_text()
        for key, value in {"__PACKAGE__": "fixture", "__BUN_VERSION__": "1.4.5",
                           "__ENTRY__": "src/index.ts", "__DEFAULT_BRANCH__": "main"}.items():
            text = text.replace(key, value)
        path.write_text(text)
EOF
printf '{"lockfileVersion": 1}\n' > "$BASE/bun.lock"
printf 'node_modules/\ndist/\n' > "$BASE/.gitignore"
printf 'export const a = 1;\n' > "$BASE/src/core/a.ts"
printf 'export const b = 2;\n' > "$BASE/src/ui/b.ts"

leftover="$(grep -rl '__[A-Z_]*__' "$BASE" || true)"
assert_eq "templates: every placeholder is one the test fills" "" "$leftover"

# ---- the conforming project ---------------------------------------------------------

# The YAML rules need yq. Without it they report skip, and the cases that edit a
# workflow or dependabot.yml are skipped.
YAML_RULES=" ts-ci ts-audit-deps ts-release-workflow ts-dependabot "
HAVE_YQ="$(yq --version 2>&1 | grep -o mikefarah || true)"
[[ -n "$HAVE_YQ" ]] || echo "NOTE: mikefarah's yq not on PATH: the YAML rules are expected to skip"
expected() {  # expected <rule-id> <status> — the status, or skip for a YAML rule without yq
  if [[ -z "$HAVE_YQ" && "$YAML_RULES" == *" $1 "* ]]; then echo skip; else echo "$2"; fi
}

out="$("$PY" "$SCRIPT" "$BASE")"; code=$?
assert_eq "conforming: exit 0" "0" "$code"
mapfile -t MUSTS < <(awk -F'\t' '$2 == "must" { print $1 }' <<< "$out")
for id in "${MUSTS[@]}" ts-bun-engines ts-package ts-eslint-floating-promises ts-build ts-ci ts-release-workflow ts-dependabot ts-gitignore; do
  assert_eq "conforming: $id passes" "$(expected "$id" pass)" "$(awk -F'\t' -v id="$id" '$1 == id { print $3 }' <<< "$out")"
done
assert_eq "conforming: ts-knip fails without knip.json" "fail" "$(status "$BASE" ts-knip)"

# ---- one mutation per rule ----------------------------------------------------------

mutate() {  # mutate <name> <rule-id> <command...> — copy the base, run the command in it, expect fail
  local name="$1" id="$2"; shift 2
  local dir="$WORK/$name"
  cp -R "$BASE" "$dir"
  (cd "$dir" && "$@")
  assert_eq "$name: $id fails" "$(expected "$id" fail)" "$(status "$dir" "$id")"
}

# case_dir <name> — a fresh copy of the base project; prints its path.
case_dir() { cp -R "$BASE" "$WORK/$1"; echo "$WORK/$1"; }

mutate bun-latest      ts-bun-pin                  edit .mise.toml 's.replace("1.4.5", "latest")'
mutate bun-prefix      ts-bun-pin                  edit .mise.toml 's.replace("1.4.5", "1.4")'
mutate no-engines      ts-bun-engines              edit package.json 's.replace("\"engines\"", "\"x-engines\"")'
mutate commonjs        ts-package                  edit package.json 's.replace("\"module\"", "\"commonjs\"")'
mutate binary-lock     ts-package                  mv bun.lock bun.lockb
mutate no-ci-script    ts-scripts                  edit package.json 's.replace("\"ci\":", "\"x-ci\":")'
mutate check-no-lint   ts-scripts                  edit package.json 's.replace(" && bun run lint", "")'
mutate ci-no-test      ts-scripts                  edit package.json 's.replace("bun run build && bun test", "bun run build")'
mutate bounds-no-cruise ts-scripts                 edit package.json 's.replace("depcruise --config .dependency-cruiser.cjs src", "echo ok")'
mutate tsc-emits       ts-scripts                 edit package.json 's.replace("tsc --noEmit", "tsc")'
mutate not-strict      ts-tsconfig                 edit tsconfig.json 's.replace("\"strict\": true", "\"strict\": false")'
mutate node-resolution ts-tsconfig                 edit tsconfig.json 's.replace("\"bundler\"", "\"node\"")'
mutate no-test-include ts-tsconfig                 edit tsconfig.json 's.replace(", \"test/**/*.ts\"", "")'
mutate no-project-svc  ts-eslint                   edit eslint.config.js 's.replace("projectService: true", "project: true")'
mutate any-warns       ts-eslint                   edit eslint.config.js 's.replace("\"@typescript-eslint/no-explicit-any\": \"error\"", "\"@typescript-eslint/no-explicit-any\": \"warn\"")'
mutate no-floating     ts-eslint-floating-promises edit eslint.config.js 's.replace("no-floating-promises", "no-other")'
mutate no-cruiser      ts-arch                     rm .dependency-cruiser.cjs
mutate no-precompile   ts-arch                     edit .dependency-cruiser.cjs 's.replace("tsPreCompilationDeps: true", "tsPreCompilationDeps: false")'
mutate no-preload      ts-test-runner              rm test/preload.ts
mutate no-test-root    ts-test-runner              edit bunfig.toml 's.replace("root = ", "x = ")'
mutate tsc-build       ts-build                    edit package.json 's.replace("bun build src/index.ts --target bun --outdir dist", "tsc -p .")'
mutate ci-no-gate      ts-ci                       edit .github/workflows/ci.yml 's.replace("bun run ci", "bun test")'
mutate ci-no-mise      ts-ci                       edit .github/workflows/ci.yml 's.replace("jdx/mise-action", "oven-sh/setup-bun")'
mutate audit-no-sched  ts-audit-deps               edit .github/workflows/security.yml 's.replace("  schedule:\n    - cron: \"23 6 * * 1\"\n", "")'
mutate audit-in-ci     ts-audit-deps               edit package.json 's.replace("bun run build && bun test", "bun run build && bun audit && bun test")'
mutate release-no-tag  ts-release-workflow         edit .github/workflows/release.yml 's.replace("GITHUB_REF_TYPE", "OTHER_NAME")'
mutate release-write   ts-release-workflow         edit .github/workflows/release.yml 's.replace("    permissions:\n      contents: read\n    steps:\n      - name: Refuse", "    permissions:\n      contents: write\n    steps:\n      - name: Refuse")'
mutate no-dependabot   ts-dependabot               edit .github/dependabot.yml 's.replace("package-ecosystem: bun", "package-ecosystem: npm")'
mutate no-gitignore    ts-gitignore                edit .gitignore 's.replace("dist/", "")'
mutate audit-in-gate   ts-audit-deps               bash -c 'rm .github/workflows/security.yml && printf "  schedule:\n    - cron: \"0 6 * * 1\"\n" > on.txt && sed -i -e "/^  pull_request:/r on.txt" -e "s|      - run: bun run ci|      - run: bun audit\n      - run: bun run ci|" .github/workflows/ci.yml'
mutate audit-every-pr  ts-audit-deps               edit .github/workflows/security.yml 's.replace("  pull_request:\n    paths:\n      - package.json\n      - bun.lock\n      - .github/workflows/security.yml\n", "  pull_request:\n")'
mutate ci-fast-only    ts-ci                       edit .github/workflows/ci.yml 's.replace("bun run ci", "bun run ci:fast")'
# shellcheck disable=SC2016  # the $ is shell text inside the fixture, not to expand
mutate release-no-compare ts-release-workflow      edit .github/workflows/release.yml 's.replace("if [ \"$GITHUB_REF_TYPE\" != tag ]; then", "echo \"$GITHUB_REF_TYPE\"; if false; then")'
mutate extends-last-include ts-tsconfig            bash -c 'printf "{\"include\": [\"src/**/*.ts\", \"test/**/*.ts\"]}\n" > a.json && printf "{\"include\": [\"src/**/*.ts\"]}\n" > b.json && sed -i -e "/\"include\"/d" -e "0,/{/s//{ \"extends\": [\".\/a.json\", \".\/b.json\"],/" tsconfig.json'

# ---- false fails and crashes that must not happen ------------------------------------

dir="$(case_dir shorthand)"
edit "$dir/package.json" 's.replace("bun run check:types && bun run lint", "bun check:types && bun lint").replace("\"bun run check && ", "\"bun check && ")'
assert_eq "shorthand: \`bun <script>\` counts as running the script" "pass" "$(status "$dir" ts-scripts)"
edit "$dir/package.json" 's.replace("\"ci\": \"bun check", "\"ci\": \"bun ci")'
assert_eq "shorthand: \`bun ci\` is the Bun command, not the script" "fail" "$(status "$dir" ts-scripts)"

dir="$(case_dir run-flag)"
edit "$dir/package.json" 's.replace("bun run check:types", "bun run --silent check:types")'
assert_eq "run flag: \`bun run --silent <script>\` runs the script" "pass" "$(status "$dir" ts-scripts)"

dir="$(case_dir boundaries-indirect)"
edit "$dir/package.json" 's.replace("\"check:boundaries\": \"depcruise", "\"check:boundaries\": \"bun run cruise\", \"cruise\": \"depcruise")'
assert_eq "boundaries: \`check:boundaries\` that runs depcruise through a script passes ts-arch" "pass" "$(status "$dir" ts-arch)"

dir="$(case_dir extends-own-include)"
printf '{"include": ["src/**/*.ts"]}\n' > "$dir/base.json"
edit "$dir/tsconfig.json" 's.replace("{", "{ \"extends\": [\"./base.json\"],", 1)'
assert_eq "extends: the file's own include overrides the base" "pass" "$(status "$dir" ts-tsconfig)"

assert_eq "dependency-cruiser template: bun is a built-in module" "1" "$(grep -cE 'builtInModules: \{ add: \["bun", "bun:' "$ASSETS/.dependency-cruiser.cjs")"

dir="$(case_dir package-extends)"
mkdir -p "$dir/node_modules/@tsconfig/strictest"
"$PY" - "$dir" <<'EOF'
import json, pathlib, re, sys
root = pathlib.Path(sys.argv[1])
config = json.loads((root / "tsconfig.json").read_text())
options = config["compilerOptions"]
moved = {k: options.pop(k) for k in list(options) if k.startswith("no") or k in ("strict", "isolatedModules", "verbatimModuleSyntax")}
(root / "node_modules/@tsconfig/strictest/tsconfig.json").write_text(json.dumps({"compilerOptions": moved}))
config["extends"] = "@tsconfig/strictest/tsconfig.json"
(root / "tsconfig.json").write_text(json.dumps(config))
EOF
assert_eq "extends: a package base in node_modules is followed" "pass" "$(status "$dir" ts-tsconfig)"
rm -rf "$dir/node_modules"
assert_eq "extends: an unresolved package base skips" "skip" "$(status "$dir" ts-tsconfig)"

dir="$(case_dir project-svc-object)"
edit "$dir/eslint.config.js" 's.replace("projectService: true", "projectService: { allowDefaultProject: [\"*.js\"] }")'
assert_eq "eslint: projectService as an options object passes" "pass" "$(status "$dir" ts-eslint)"

dir="$(case_dir mise-config-dir)"
mkdir -p "$dir/.config"; mv "$dir/.mise.toml" "$dir/.config/mise.toml"
assert_eq "mise: .config/mise.toml counts as the pin" "pass" "$(status "$dir" ts-bun-pin)"

dir="$(case_dir list-package)"; printf '[]\n' > "$dir/package.json"
code=0; "$PY" "$SCRIPT" "$dir" >/dev/null 2>&1 || code=$?
assert_eq "package.json that is a list: exit 2" "2" "$code"

dir="$(case_dir list-tsconfig)"; printf '[]\n' > "$dir/tsconfig.json"
code=0; out="$("$PY" "$SCRIPT" "$dir" 2>&1)" || code=$?
assert_eq "tsconfig.json that is a list: exit 0" "0" "$code"
assert_eq "tsconfig.json that is a list: ts-tsconfig fails" "fail" "$(awk -F'\t' '$1 == "ts-tsconfig" { print $3 }' <<< "$out")"

if [[ -n "$HAVE_YQ" ]]; then
  dir="$(case_dir list-dependabot)"; printf -- '- a\n- b\n' > "$dir/.github/dependabot.yml"
  code=0; out="$("$PY" "$SCRIPT" "$dir" 2>&1)" || code=$?
  assert_eq "dependabot.yml that is a list: exit 0" "0" "$code"
  assert_eq "dependabot.yml that is a list: ts-dependabot fails" "fail" "$(awk -F'\t' '$1 == "ts-dependabot" { print $3 }' <<< "$out")"

  dir="$(case_dir broken-ci)"; printf 'on: [pull_request\n' > "$dir/.github/workflows/ci.yml"
  assert_eq "broken ci.yml: ts-audit-deps still sees security.yml" "pass" "$(status "$dir" ts-audit-deps)"
  assert_eq "broken ci.yml: ts-ci fails and names the file" "1" "$("$PY" "$SCRIPT" "$dir" | awk -F'\t' '$1 == "ts-ci" && $3 == "fail" { print $4 }' | grep -c 'ci.yml is not valid YAML')"

  dir="$(case_dir release-drafter)"; rm "$dir/.github/workflows/release.yml"
  printf 'on:\n  push:\n    branches: [main]\njobs:\n  draft:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: release-drafter/release-drafter@v6\n' > "$dir/.github/workflows/release-drafter.yml"
  assert_eq "release-drafter.yml is not a release workflow: n-a" "n-a" "$(status "$dir" ts-release-workflow)"

  dir="$(case_dir release-guard-forms)"
  # shellcheck disable=SC2016  # the $ is shell text inside the fixture, not to expand
  edit "$dir/.github/workflows/release.yml" 's.replace("\"$GITHUB_REF_TYPE\" != tag", "\"${GITHUB_REF_TYPE}\" != tag")'
  assert_eq "release guard \"\${GITHUB_REF_TYPE}\" != tag passes" "pass" "$(status "$dir" ts-release-workflow)"
  # shellcheck disable=SC2016  # the $ is shell text inside the fixture, not to expand
  edit "$dir/.github/workflows/release.yml" 's.replace("\"${GITHUB_REF_TYPE}\" != tag", "\"${{ github.ref_type }}\" != \"tag\"")'
  assert_eq "release guard \"\${{ github.ref_type }}\" != \"tag\" passes" "pass" "$(status "$dir" ts-release-workflow)"
else
  echo "SKIP: YAML shape, broken workflow and release-drafter cases (yq not on PATH)"
fi

# ---- may rules and n-a --------------------------------------------------------------

dir="$WORK/knip"; cp -R "$BASE" "$dir"
printf '{}\n' > "$dir/knip.json"
edit "$dir/package.json" 's.replace("bun run check && ", "bun run check && knip && ")'
assert_eq "knip: knip.json and ci running knip pass" "pass" "$(status "$dir" ts-knip)"

dir="$WORK/extra"; cp -R "$BASE" "$dir"
edit "$dir/tsconfig.json" 's.replace("\"strict\": true,", "\"strict\": true, // strict\n    \"exactOptionalPropertyTypes\": true, \"noPropertyAccessFromIndexSignature\": true,")'
assert_eq "tsconfig-extra: both flags (JSONC comment) pass" "pass" "$(status "$dir" ts-tsconfig-extra)"
assert_eq "tsconfig-extra: JSONC still passes ts-tsconfig" "pass" "$(status "$dir" ts-tsconfig)"

dir="$WORK/one-layer"; cp -R "$BASE" "$dir"; rm -rf "$dir/src/ui"
assert_eq "one layer: ts-arch is n-a" "n-a" "$(status "$dir" ts-arch)"

dir="$WORK/no-build"; cp -R "$BASE" "$dir"
edit "$dir/package.json" 's.replace("\"build\":", "\"x-build\":").replace(" && bun run build", "")'
assert_eq "no build script: ts-build is n-a" "n-a" "$(status "$dir" ts-build)"

dir="$WORK/no-release"; cp -R "$BASE" "$dir"; rm "$dir/.github/workflows/release.yml"
assert_eq "no release workflow: ts-release-workflow is n-a" "$(expected ts-release-workflow n-a)" "$(status "$dir" ts-release-workflow)"

dir="$WORK/npm"; cp -R "$BASE" "$dir"; rm "$dir/bun.lock"
out="$("$PY" "$SCRIPT" "$dir")"
assert_eq "npm project: first line says not a Bun project" "1" "$(head -n 1 <<< "$out" | grep -c 'not a Bun project')"
assert_eq "npm project: ts-bun-pin is n-a" "n-a" "$(awk -F'\t' '$1 == "ts-bun-pin" { print $3 }' <<< "$out")"
assert_eq "npm project: ts-ci is n-a" "n-a" "$(awk -F'\t' '$1 == "ts-ci" { print $3 }' <<< "$out")"
assert_eq "npm project: ts-tsconfig still runs" "pass" "$(awk -F'\t' '$1 == "ts-tsconfig" { print $3 }' <<< "$out")"

# ---- usage, JSON, yq missing --------------------------------------------------------

mkdir -p "$WORK/empty"
code=0; "$PY" "$SCRIPT" "$WORK/empty" >/dev/null 2>&1 || code=$?
assert_eq "no package.json: exit 2" "2" "$code"
code=0; "$PY" "$SCRIPT" >/dev/null 2>&1 || code=$?
assert_eq "no argument: exit 2" "2" "$code"

if "$PY" "$SCRIPT" --json "$BASE" | "$PY" -c 'import json, sys; rows = json.load(sys.stdin); assert all(set(r) == {"id", "severity", "status", "evidence"} for r in rows)'; then
  ok "--json: parses, each row has id, severity, status, evidence"
else
  fail "--json: does not parse or a row lacks a key"
fi

NOBIN="$WORK/nobin"; mkdir -p "$NOBIN"
out="$(PATH="$NOBIN" "$PY" "$SCRIPT" "$BASE")"; code=$?
assert_eq "no yq: exit 0" "0" "$code"
for id in ts-ci ts-audit-deps ts-release-workflow ts-dependabot; do
  assert_eq "no yq: $id skips" "skip" "$(awk -F'\t' -v id="$id" '$1 == id { print $3 }' <<< "$out")"
done
assert_eq "no yq: skip reason names yq" "1" "$(awk -F'\t' '$1 == "ts-ci" { print $4 }' <<< "$out" | grep -c 'yq not on PATH')"
assert_eq "no yq: TOML rules still run" "pass" "$(awk -F'\t' '$1 == "ts-bun-pin" { print $3 }' <<< "$out")"

OTHERYQ="$WORK/otheryq"; mkdir -p "$OTHERYQ"
printf '#!/bin/sh\necho "yq 3.4.3"\n' > "$OTHERYQ/yq"; chmod +x "$OTHERYQ/yq"
out="$(PATH="$OTHERYQ" "$PY" "$SCRIPT" "$BASE")"
assert_eq "other yq: ts-ci skips" "skip" "$(awk -F'\t' '$1 == "ts-ci" { print $3 }' <<< "$out")"
assert_eq "other yq: skip reason names mikefarah" "1" "$(awk -F'\t' '$1 == "ts-ci" { print $4 }' <<< "$out" | grep -c "not mikefarah's yq")"

code=0; "$PY" -c 'import runpy, sys; sys.version_info = (3, 10, 0); sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name="__main__")' "$SCRIPT" "$BASE" >/dev/null 2>&1 || code=$?
assert_eq "python older than 3.11: exit 2" "2" "$code"

# ---- the script and standard.md name the same rules -----------------------------------

script_ids="$(grep -oE '^    "ts-[a-z-]+": "(must|should|may)",' "$SCRIPT" | cut -d'"' -f2 | sort)"
standard_script_ids="$(grep -oE '^\| .ts-[a-z-]+. \| [^|]+\| script \|' "$STANDARD" | cut -d'`' -f2 | sort)"
standard_all_ids="$(grep -oE '^\| .ts-[a-z-]+. \|' "$STANDARD" | cut -d'`' -f2 | sort)"
[[ -n "$script_ids" ]] || fail "no rule ids found in the script"
missing_in_standard="$(comm -23 <(echo "$script_ids") <(echo "$standard_all_ids"))"
missing_in_script="$(comm -13 <(echo "$script_ids") <(echo "$standard_script_ids"))"
assert_eq "every script rule id is in standard.md" "" "$missing_in_standard"
assert_eq "every non-judgment standard.md id is in the script" "" "$missing_in_script"
printed_ids="$("$PY" "$SCRIPT" "$BASE" | cut -f1 | sort)"
assert_eq "the script prints one line per rule id" "$script_ids" "$printed_ids"

printf '\nResults: %d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
