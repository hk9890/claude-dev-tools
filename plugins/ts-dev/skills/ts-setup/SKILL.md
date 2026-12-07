---
name: ts-setup
description: "Bring a Bun + TypeScript project to the ts-dev standard: merge the missing config from templates, install the tools, and run the gate."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|all]"
---

**Bring the project to the standard.** Area: $ARGUMENTS

Write only after the user agrees to the plan. Commit by the project's change workflow where its docs give one (a branch or worktree, a gate before each commit), and push or merge nothing; where they give none, commit nothing. After the plan, stop and ask before a change the user did not agree to; a fix that makes a file this run wrote work as planned needs no new agreement.

With no argument, the area is `all`. With a word that is not `tools`, `lint`, `tests`, `ci` or `all`, ask the user which area.

The rules are in `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `ts-standard` and `ts-audit` read the same file. Where the file is missing, stop and tell the user. The templates are in `<base directory for this skill>/assets/`, each at the path it takes in the project. Each area owns these rules and templates:

| area | rules | templates |
|---|---|---|
| tools | `ts-mise`, `ts-gate`, `ts-build` | `.mise.toml`, `package-scripts.json` (merges into `package.json`; it is not a file of the project), `.dependency-cruiser.cjs` (the base that `check:boundaries` runs, where `src/` has layers) |
| lint | `ts-tsconfig`, `ts-eslint` | `tsconfig.json`, `eslint.config.js` |
| tests | `ts-tests` | none: a gap is a finding for the user |
| ci | `ts-ci`, `ts-audit-deps` | `.github/workflows/ci.yml`, `.github/workflows/security.yml` |

No area writes the layer rules of `ts-arch`: they are the project's own, in `.dependency-cruiser.cjs`.

## 1. Check the tools

Run `command -v mise` and `command -v bun`. Where `mise` is missing, stop and tell the user to install it. Where `bun` is missing, go on: step 4 installs it with `mise install`. Run each `bun` command of this skill as `mise exec -- bun …`, so that it runs the pinned Bun.

`<project>` is the output of `git rev-parse --show-toplevel`, or the working directory outside a git repository. Run every command of this skill from `<project>`. Where `<project>` has no `package.json`, stop and tell the user that this is not a JavaScript or TypeScript project. Run `git status --porcelain` and keep its output as `<before>`.

Done when `mise` is present, `<project>` has a `package.json`, and `<before>` is kept.

## 2. Check the area

For each rule of the chosen area, read the files that its "how to check" in `standard.md` names, and decide pass, fail or n-a with `path:line` evidence. Apply the departure lines of `standard.md`.

Done when each rule of the area has a status and evidence.

## 3. Plan and ask

For each failed rule, name the template that fixes it and the project file it writes or merges. Where the area is `tools` or `all`, `src/` has layers and `.dependency-cruiser.cjs` is missing, plan it: `ts-gate` fails without it. Fill the placeholders from the project:

- `__ENTRY__` — the source entry: the `src/` file that `bin`, `module` or `main` in `package.json` maps to (`dist/cli.js` → `src/cli.ts`), else `src/index.ts` where it exists. Where the field points into an output directory, ask the user which `src/` file it is built from. Where the project has no entry file, leave out the `build` script and the build step of `ci`, unless the user asks for a build.
- `__DEFAULT_BRANCH__` — `git symbolic-ref --short refs/remotes/origin/HEAD` without `origin/`, else `main`.
- `__BUN_VERSION__` — where the project already pins Bun at an exact version, in any file (a mise config, `packageManager`, a workflow `bun-version`), keep that version: where that file is a mise config, write no other pin; else the mise config pins the same version. Where exact pins disagree, ask the user which version wins, and plan to align each other pin to it, or to remove it where the plan replaces its step (`oven-sh/setup-bun` by `jdx/mise-action`). `bun audit` needs Bun 1.2.15 or later: a kept pin below it needs a raise in the plan. Else the output of `mise latest bun`; where it fails, ask the user.

Where a project workflow already pins an action of the templates at a `uses:` SHA, keep that pin. Resolve each other action pin in the workflow templates to its current release: `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, and write the SHA with the tag as a comment. Where `gh` fails, keep the template pin and name it in the report.

Where the `build` script runs `tsc`, name it in the plan with `ts-build` and propose the `build` script of `package-scripts.json`.

Where a project script of a template name runs another tool (a `lint` without `eslint`), plan to replace it. Name each project script that does the work of a template script (`typecheck` = `check:types`).

Where plain `bun test` also runs tests that CI does not run today (e2e, a real runtime), plan `ci` to run the project's own test scripts in place of `bun test`, with a departure line for the testing doc.

Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, before you list the docs delta, so that the plan names the files its rules give. List the docs delta, each target doc with what it gets and each route with the section that holds it (a new section by its heading); any other doc edit is an optional item: where `src/` has layers, the coding doc names them and what goes in each, and points to `.dependency-cruiser.cjs` for the import rules; the testing doc names the test layers, the gate `bun run ci` and each departure line; the route of a tooling edit to `ts-dev:ts-standard` goes in `AGENTS.md`, or in `CLAUDE.md` where it exists and does not import `@AGENTS.md`, since Claude Code loads only `CLAUDE.md`. The route works only where the plugin is enabled: where the project's `.claude/settings.json` does not enable `ts-dev`, the delta adds `"ts-dev@<marketplace>": true` to its `enabledPlugins`, with `<marketplace>` the name its other entries give this marketplace, else `claude-dev-tools`.

Name each check that the plan turns on for code it did not check before, such as a lint rule, linted or type-checked tests, or a strict compiler option: it can fail on the project's existing code, and step 5 reports each such finding. Offer any change that no failed rule requires as an optional item, marked recommended or not, with the reason. A change to a pin that this step kept is never recommended. The plan holds no change to the project's code: a finding in it is fixed only after the report of step 7, where the user asks for it. Plan a `.gitignore` entry for each output that the written files make and the project does not ignore (`node_modules/`, the build output such as `dist/`).

Name the version of each dev dependency that step 4 adds or upgrades: the latest one, unless another dependency limits it. `typescript-eslint` names the `typescript` versions it supports in its `peerDependencies`: take the newest `typescript` in that range.

Show the user the plan: each file, write or merge, the rules it fixes, each script it replaces, each new check, the docs delta, the dev dependencies that step 4 adds, and each listed dev dependency older than the templates need (`eslint` 9.22, `typescript-eslint` 8, `typescript` 5), which step 4 upgrades. Ask the user to agree before you write.

Done when the user agreed to the plan, or changed it.

## 4. Write

Where the change workflow names a branch or worktree, create it before the first write; in a new worktree, take `<project>` again inside it, and run each later command there. Write each agreed file. Where the project file does not exist, copy the template and fill its placeholders. Where it exists, merge, and keep every part of the project's own. In both cases, put the project's test directory (`test/` or `tests/`) in `tsconfig.json` `include` and in the ESLint `files` globs.

- `package.json` — add each missing script of `package-scripts.json`, and write each replacement the user agreed to. Where another script of the same name exists, keep its commands and add only the missing step (`check` that does not run `lint` gets `&& bun run lint`). Keep `check:boundaries` only where `.dependency-cruiser.cjs` exists or this run writes it; where you drop it, also remove `&& bun run check:boundaries` from `check`.
- The mise config — add or change only the `bun` pin. Where the project has none, write the template as `.mise.toml`.
- `tsconfig.json` — set each option that `ts-tsconfig` names, and set `module` to `esnext` where it is not `esnext` or `preserve`: `moduleResolution: bundler` needs it. Where the `build` script still runs `tsc`, leave `noEmit` unset and report the conflict. Where `rootDir` excludes the tests that `include` covers, remove `rootDir`. Where this run sets `noEmit`, remove the options that only shape emitted output (`outDir`, `declaration`, `declarationMap`, `sourceMap`). Keep the other options, `paths` and `include` entries.
- The ESLint config — add the typed blocks to the one that exists; keep the project's blocks after them. Where the project has none and `package.json` `type` is not `module`, write the template as `eslint.config.mjs`. Keep the project's `type` as it is.
- `.dependency-cruiser.cjs` — only where `src/` has layers. Add `no-circular`, `no-unresolvable` and the missing `options`; keep each existing rule.
- A workflow — where the project has one with the same job, add the missing steps to it; else write the template.

Where mise reports that the config is not trusted, run `mise trust`: the user agreed to the file at step 3. Then run `mise install`, so that `bun` is present. Then add each dev dependency that a written script or file uses and `package.json` does not list: `typescript` and `@types/bun` for `check:types` and `tsconfig.json`, `eslint` and `typescript-eslint` for `lint` and the ESLint config, `dependency-cruiser` for `check:boundaries`. Use `mise exec -- bun add -d <pkg>@<version>`, with the version of the plan; upgrade each agreed dev dependency the same way.

Done when each agreed file is written or merged, no part of the project's own is lost, and `package.json` lists each dev dependency that the written files use.

## 5. Install and run the gate

```bash
mise exec -- bun install
mise exec -- bun run ci
```

`bun run ci` stops at the first failed step, and so does a script it chains such as `check`. Where it fails, run each leaf check on its own (`check:types`, `lint`, `check:boundaries`, the build, the tests), so that one failure does not hide the others. Report each failure with the first lines of its output. Where a failure comes from a config of the lint area that the project does not have (`tsconfig.json`, the ESLint config), tell the user to run `/ts-dev:ts-setup lint`. Where `check:boundaries` reports `0 modules` cruised, report it with the pitfall of `standard.md` that names it. Decide from the failure's message and the file it names whether the written files cause it (a config that does not load, options that conflict); fix such a failure, then run the gate again. Leave the git state as it is: no `git stash`, `checkout`, `reset` or `restore` to compare with the old tree. Keep the project's code as it is: a new lint or type rule that fails on existing code is a finding for the user. Report its count and each file and line: the gate stays red until it is fixed, so offer the fix as a separate step after the report. Then check the area again, as in step 2.

Done when the gate ran and each rule of the area has its new status.

## 6. Docs

This skill ships no doc template. Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and write with it only the docs delta that the user agreed to at step 3. Where it is not, give the user that delta as a list. A move of existing doc content is outside the delta: keep it for the report under "left for you".

Done when the agreed delta is written, or the user has the list.

## 7. Report

Commit the written files where the intro says to commit. Commit only where the project's gate is green, and only the files this run wrote; with a red gate, or where a file this run wrote held uncommitted changes in `<before>`, hold the commit and give the reason in the report.

Report the files written and merged, the rules each fixes, each pin with its version and source (kept, resolved or template), the commits, each dev dependency that step 4 added with the version in `package.json`, the gate result, the rules that still fail, and under "left for you" what the user does next, each move of existing doc content included. Where `src/` has layers, also judge `ts-arch` as `ts-audit` does, and name each part of it that fails under "left for you": the layer rules go into `.dependency-cruiser.cjs`, and the coding doc points there.

Done when the report names each rule of the area as pass, fixed, still failing, or n-a.
