---
name: ts-setup
description: "Bring a Bun + TypeScript project to the ts-dev tooling standard: write or merge the missing config from templates, install the tools, and run the gate."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|release|all]"
---

**Bring the project to the standard.** Area: $ARGUMENTS

With no argument, the area is `all`; with any other word, ask the user which area. Each area owns the rules that `standard.md` gives it, and the templates below.

The plugin-root files are `<base directory for this skill>/../../references/standard.md` (the rules) and `<base directory for this skill>/../../libexec/ts-audit.py` (the check). The `../..` is the plugin-root layout: `ts-standard`, `ts-audit` and `ts-arch-rules` use the same files. The templates are in `<base directory for this skill>/assets/`, at the path they take in the project:

| area | templates |
|---|---|
| tools | `.mise.toml`, `package-scripts.json` (merges into `package.json`; it is not a file of the project), and the `.gitignore` lines `node_modules/` and `dist/` |
| lint | `tsconfig.json`, `eslint.config.js`, `.dependency-cruiser.cjs` |
| tests | `bunfig.toml`, `test/preload.ts` |
| ci | `.github/workflows/ci.yml`, `.github/workflows/security.yml`, `.github/dependabot.yml` |
| release | `.github/workflows/release.yml` |

## 1. Check the tools

Run `python3 --version`, `command -v mise`, `command -v bun` and `yq --version`. Stop with install guidance where `python3` is missing or older than 3.11, or where `mise` is missing. Where `bun` is missing, go on: step 4 installs it with `mise install`. Where `yq` is missing or its output does not name mikefarah, tell the user that the audit reports the workflow and Dependabot rules `skip`, so step 2 judges them by reading the files.

`<project>` is the output of `git rev-parse --show-toplevel`, or the working directory outside a git repository.

Done when each tool is present or its gap is told to the user.

## 2. Audit

```bash
python3 "<base directory for this skill>/../../libexec/ts-audit.py" --json <project>
```

Where it exits 2, stop and give the user its message. Where the Bun rules report `n-a` with the evidence "not a Bun project", stop and tell the user that this standard is for Bun projects. Read `standard.md`, and in the chosen area keep:

- each `must` and `should` rule with status `fail`, and each judgment rule that fails when you read the project;
- each rule with status `skip`: read the files it names and judge it; keep it where it fails;
- each `may` rule with status `fail`, marked optional;
- in the `release` area, `ts-release-workflow` with status `n-a` because the project has no release workflow, marked optional.

Done when you have the list of failed and optional rules in the chosen area.

## 3. Plan and ask

For each failed rule, name the template that fixes it, and for each template the project file it writes or merges. Fill the placeholders from the project:

- `__PACKAGE__` — `name` in `package.json`.
- `__ENTRY__` — the entry file: `bin`, `module` or `main` in `package.json`, else `src/index.ts` where it exists. Where the project has no entry file, leave out the `build` script, the `build` step of `ci`, and the `bun run build` step and the `dist/*` upload of `release.yml`, unless the user asks for a build.
- `__DEFAULT_BRANCH__` — `git symbolic-ref --short refs/remotes/origin/HEAD` without `origin/`, else `main`.
- `__BUN_VERSION__` — the output of `mise latest bun`; where it fails, the `bun` version of the project's `.mise.toml`, else ask the user.

Resolve each action pin in the workflow templates to its current release: `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, and write the SHA with the tag as a comment. Where `gh` fails, keep the template pin and name it in the report.

Show the user the plan: each file, write or merge, the rules it fixes, and the dev dependencies that step 4 adds. List the optional rules apart; write one only where the user selects it. `ts-knip` has no template: where the user selects it, add `knip` as a dev dependency, a `knip.json` of `{}`, and `&& knip` in the `ci` script. Ask the user to agree before you write.

Done when the user agreed to the plan, or changed it.

## 4. Write

Write each agreed file. Where the project file does not exist, copy the template and fill its placeholders. Where it exists, merge, and keep every part of the project's own:

- `package.json` — add each missing script of `package-scripts.json`, `type` and `engines.bun`. Where a script of the same name exists, keep its commands and add only the missing step (`check` that does not run `lint` gets `&& bun run lint`). Keep `check:boundaries` only where `.dependency-cruiser.cjs` exists or this run writes it; where you drop it, also remove `&& bun run check:boundaries` from `check`.
- `.mise.toml` — add or change only the `bun` line in `[tools]`.
- `tsconfig.json` — set each option the rule names; keep the other options, `paths` and `include` entries.
- `eslint.config.js` — add the typed blocks; keep the project's blocks after them. Where the config is `.mjs` or `.ts`, merge into that file.
- `.dependency-cruiser.cjs` — only where `ts-arch` is not `n-a`. Add `no-circular`, `no-unresolvable` and the missing `options`; keep each existing rule.
- `bunfig.toml` — set `[test]` `root` and `preload`; keep the other keys. Write `test/preload.ts` only where no preload file exists.
- A workflow — where the project has one with the same job, add the missing steps to it; else write the template.
- `.gitignore` — append each missing line.

Where the lint area runs, first run `mise install`, so that `bun` is present. Then add the dev dependencies that the files use: `bun add -d typescript@6 typescript-eslint eslint @types/bun`, and `dependency-cruiser` where `.dependency-cruiser.cjs` exists. Keep TypeScript at 6 until typescript-eslint supports 7 (`standard.md`, the TypeScript pitfall).

Done when each agreed file is written or merged, and no project-specific part is lost.

## 5. Install and run the gate

```bash
mise install
bun install
bun run ci
```

Report each failure of `bun run ci` with the first lines of its output. Leave the project's code as it is: a new lint or type rule that fails on existing code is a finding for the user. Run the audit of step 2 again.

Done when the gate ran and the audit ran again.

## 6. Docs

This skill ships no doc template. The project docs need this delta: `docs/CODING.md` names dependency-cruiser and its rules, `docs/TESTING.md` names the test layers and the gate `bun run ci`, and `AGENTS.md` routes a tooling edit to `ts-dev:ts-standard`. Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and add that delta with it. Where it is not, give the user the delta as a list.

Done when the delta is written, or the user has the list.

## 7. Report

Report the files written and merged, the rules each fixes, each pin with its version and source (resolved or template), the gate result, the rules that still fail after the second audit, and what the user must do next. Where the project has 2 or more layers under `src/`, tell the user to run `/ts-dev:ts-arch-rules` to write the layer rules. Commit nothing.

Done when the report names each rule of the area as fixed, still failing, or `n-a`.
