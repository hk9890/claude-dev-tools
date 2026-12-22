---
name: ts-setup
description: "Check a Bun + TypeScript project against the ts-dev standard, then bring it there: merge the missing config from templates, install the tools, and run the gate."
user-invocable: true
disable-model-invocation: true
argument-hint: "[tools|lint|tests|ci|all]"
---

**Bring the project to the standard.** Area: $ARGUMENTS

For the files this run writes, the rules file named below takes the place of a project route to `ts-dev:ts-standard`. For each other tooling edit, also later in this session, call the Skill tool with `ts-dev:ts-standard`, even where it loaded earlier in this session. Write only after the user agrees to the plan. After the plan, stop and ask before a change the user did not agree to; a fix that makes a file this run wrote work as planned needs no new agreement.

With no argument, the area is `all`. With a word that is not `tools`, `lint`, `tests`, `ci` or `all`, ask the user which area.

The rules are in `<base directory for this skill>/../../references/standard.md`. The `../..` is the plugin-root layout: `ts-standard` reads the same file. Where the file is missing, stop and tell the user that the ts-dev install is broken. The templates are in `<base directory for this skill>/assets/`, each at the path it takes in the project; several are dotfiles (`.mise.toml`, `.dependency-cruiser.cjs`, `.github/`), so list them with `ls -A`. Each area owns these rules and templates:

| area | rules | templates |
|---|---|---|
| tools | `ts-mise`, `ts-gate`, `ts-build` | `.mise.toml`, `package-scripts.json` (merges into `package.json`; it is not a file of the project), the `noEmit` of `tsconfig.json` (for `ts-build`), `.dependency-cruiser.cjs` (the base that `check:boundaries` runs, where `src/` has layers) |
| lint | `ts-tsconfig`, `ts-eslint` | `tsconfig.json`, `eslint.config.js` |
| tests | `ts-tests` | none: a gap is a finding for the user |
| ci | `ts-ci`, `ts-audit-deps` | `.github/workflows/ci.yml`, `.github/workflows/security.yml` |

No area adds, removes or changes a layer rule or path of `ts-arch`: they are the project's own, in `.dependency-cruiser.cjs`. A `comment` that step 3 offers to rewrite is no rule change.

## 1. Check the tools

Run `command -v mise` and `command -v bun`. Where `mise` is missing, tell the user to install it; step 2 still runs. Where `bun` is missing, go on: step 4 installs it with `mise install`. Run each `bun` command of this skill as `mise exec -- bun …`, so that it runs the pinned Bun.

`<project>` is the output of `git rev-parse --show-toplevel`, or the working directory outside a git repository; there the run writes in place and commits nothing, and the plan says so. Run every command of this skill from `<project>`. Where `<project>` has no `package.json`, stop and tell the user that this is not a JavaScript or TypeScript project. In a git repository, run `git status --porcelain` and keep its output as `<before>`; outside one, `<before>` is empty.

In a git repository, `<remote>` is the remote of the current branch's upstream (an upstream whose remote is `.` counts as none), else the only remote of the repository; where there are several and no upstream, ask the user which one. `<default>` is the name after `refs/heads/` in `git ls-remote --symref <remote> HEAD`, else the branch that `git symbolic-ref --short refs/remotes/<remote>/HEAD` names without `<remote>/`; where both fail, or the repository has no remote, ask the user. Run `git fetch <remote> +refs/heads/<default>:refs/remotes/<remote>/<default>`. Where it runs, `<base>` is `<remote>/<default>`. Where the fetch fails, `<base>` is `<remote>/<default>` as last fetched where `refs/remotes/<remote>/<default>` exists, else ask the user. Where the repository has no remote, `<base>` is the local `<default>`; where that is missing too, ask the user. With no fresh fetch, the check of commits behind `<base>` below is skipped, and the plan says so.

In a git repository where `HEAD` has a commit, do this search and the next check; else skip both. Look for an earlier setup change that is not shipped. The candidates are:

  - each branch or worktree whose name holds `ts-setup`;
  - the current branch, where it is not `<default>` and its commits that `<base>` lacks (`git log <base>..HEAD --name-only`), or its uncommitted files, touch a template target of any area, whatever the area of this run (the `scripts` of `package.json`, the mise config, `tsconfig.json`, the ESLint config, `.dependency-cruiser.cjs`, and the workflow files the templates write: `ci.yml`, `security.yml`).

  A candidate is shipped where `<base>` holds its tip, or, where `gh` is installed (`command -v gh`), where its pull request was merged or closed (`gh pr list --head <branch> --state all`). The current branch is the exception: where `<base>` holds its tip and no such pull request exists, it is a fresh branch or a merged one, so ask the user which. Show the user each candidate that is not shipped, with the target files it touches, and ask whether to continue in it; where the only one is the current branch, its name holds `ts-setup` and it has commits that `<base>` lacks, continue in it without the question. To continue in another, go into it now and take `<project>` and `<before>` again there. Show the user the uncommitted files that `git status --porcelain` lists in the change you continue, and ask which of them earlier setup runs wrote: those count as files of this run, so they are removed from `<before>` and go into the commit. Every later step runs there.

In a git repository where `HEAD` has a commit, and where this run continues an earlier setup change or the current branch is `<default>`, run `git rev-list --count HEAD..<base>` there; on another branch, skip this check: step 3 starts the change from `<base>` where it can. Where the count is above 0, tell the user the count and each template target that `git diff --name-only HEAD...<base>` lists, and ask whether to bring `<default>` in first, the way the project does it; on a yes, do it now, before step 2 reads the files.

Done when `mise` is present or the user knows it is missing, `<project>` has a `package.json`, `<before>` is kept, an earlier setup change is continued or set aside, and a branch behind `<default>` is brought up to date or the user said to go on.

## 2. Check the rules

In a git repository, keep `git rev-parse HEAD` as `<checked>`: the commit this step checks; where `HEAD` has no commit yet, `<checked>` is empty. For each rule of `standard.md`, read the files that its "how to check" names, in this run (a result of an earlier run or turn is no evidence), apply the departure lines of `standard.md`, and decide pass, fail or n-a. A rule that breaks any part of its "how to check" is fail. Judge a rule that a doc departs from also without the departure: where it passes so, the departure is no longer needed. Evidence is the `path:line` with the checked keys quoted, the path and what is missing, or for n-a the condition that does not hold; for `ts-arch`, also each rule path that the standard finds matching no file, and each doc line that states an import rule. Show the user one table, the failed rules first: rule id, status, evidence, and for a failed rule its fix: the area of this skill that owns it, for `ts-arch` the `comment` and doc edits that step 3 offers with the area `all`, and each rule or path fault, which stays the user's, or for `ts-tests` a move of the tests or a departure in the testing doc. Under the table, name each departure that is no longer needed, and say that the table judges the config only, and, where `package.json` has a `ci` script, that `bun run ci` shows the findings in the code; else that the area `tools` adds it.

Where every rule of the area passes or is n-a, say so: step 3 then plans, besides its optional items, only the docs delta, the removal of each departure that is no longer needed, and, with the area `ci` or `all`, a raise of a kept Bun pin below the `bun audit` floor of `__BUN_VERSION__`, with no template or placeholder. Where mise is missing, the run ends here with the table. Else ask the user whether to plan the changes, in this run, after the table and before any action of a later step: the invocation of this skill, and an instruction given before it, do not answer this question. Where they want only the check, the run ends here with the table.

Done when each rule of `standard.md` has a status and evidence, the user has the table, and the user has said in this run whether to plan, or mise is missing.

## 3. Plan and ask

For each failed rule of the area, name the template that fixes it and the project file it writes or merges. Where the area is `tools` or `all`, `src/` has layers and `.dependency-cruiser.cjs` is missing, plan it: `ts-gate` fails without it. Fill the placeholders from the project:

- `__ENTRY__` — the source entry: the `src/` file that `bin`, `module` or `main` in `package.json` maps to (`dist/cli.js` → `src/cli.ts`), else `src/index.ts` where it exists. Where the field points into an output directory, ask the user which `src/` file it is built from. Where the project has no entry file, leave out the `build` script and the build step of `ci`, unless the user asks for a build.
- `__DEFAULT_BRANCH__` — `<default>`; outside a git repository, ask the user.
- `__BUN_VERSION__` — where the project already pins Bun at an exact version, in any file (a mise config, `.bun-version`, `packageManager`, a workflow `bun-version`), keep that version: where that file is a mise config, write no other pin; else the mise config pins the same version. Where exact pins disagree, ask the user which version wins, and plan to align each other pin to it, or to remove it where the plan replaces its step (`oven-sh/setup-bun` by `jdx/mise-action`). `bun audit` needs Bun 1.2.15 or later: with the area `ci` or `all`, a kept pin below it needs a raise in the plan. Else the output of `mise latest bun`; where it fails, ask the user.

Where a project workflow already pins an action of the templates at a `uses:` SHA, keep that pin. Resolve each other action pin in the workflow templates to its current release: `gh api repos/<owner>/<repo>/releases/latest --jq .tag_name`, then `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, and write the SHA with the tag as a comment. Where `gh` fails, keep the template pin and name it in the report.

Where the area is `ci` or `all` and a job other than the gate's installs Bun without the mise pin (`oven-sh/setup-bun` with no `bun-version-file` or with one that names another file, or any other install step), in any workflow: where the step is `oven-sh/setup-bun` and the mise config is `.tool-versions`, plan to set `bun-version-file: .tool-versions`; else, where the mise config pins `bun` or this run writes that pin, plan to replace that step with `jdx/mise-action`, with `cache: false` in a job that signs or publishes; else name that step in the plan as a gap that the area `tools` closes.

Where the `build` script runs `tsc`, name it in the plan with `ts-build` and propose the `build` script of `package-scripts.json`.

Where a project script of a template name runs another tool (a `lint` without `eslint`), plan to replace it. Name each project script that does the work of a template script (`typecheck` = `check:types`).

Where plain `bun test` also runs tests that CI does not run today (e2e, a real runtime), plan `ci` to run the project's own test scripts in place of `bun test`, with a departure line for the testing doc.

Where `instruction-writing:writing-project-docs` is in your available skills, first call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, so that the plan names the files its rules give. List the docs delta: each target doc, a new one included, what it gets, and each route with the section that holds it (a new section by its heading). The delta holds only what the docs lack, so a route or section that is already there is not written again. Its items:

- `AGENTS.md`: the route of a tooling edit to `ts-dev:ts-standard`, written as a call of the Skill tool even where it or a setup skill loaded earlier in the session, and the route of each doc other than `AGENTS.md` and `CLAUDE.md` that the delta creates, or writes to while `AGENTS.md` does not route to it.
- `CLAUDE.md`, where it does not import `@AGENTS.md`: that import line, since a `CLAUDE.md` or `CLAUDE.local.md` keeps Claude Code from reading `AGENTS.md` by itself; where it is missing, a new `CLAUDE.md` with that line alone, so that `AGENTS.md` also loads beside a `CLAUDE.local.md`. Its other content stays for the user.
- `.claude/settings.json`, where it does not enable `ts-dev`: `"ts-dev@<marketplace>": true` in `enabledPlugins`, with `<marketplace>` the name its other entries give this marketplace, else `claude-dev-tools`. Without it, the route does nothing.
- The testing doc: the test layers, the gate `bun run ci` once `package.json` has `ci` or this run writes it, and each departure line.
- The coding doc, where `src/` has layers: the layers and what goes in each, and a pointer to `.dependency-cruiser.cjs` for the import rules.
- Each doc whose text the written files make wrong (another gate command, a lint or test command, an install step for a tool that mise now pins): that text, replaced.

Any other doc edit is an optional item.

Name each check that the plan turns on for code it did not check before, such as a lint rule, linted or type-checked tests, or a strict compiler option: it can fail on the project's existing code, and step 5 reports each such finding. Offer any change that neither a failed rule nor a pin raise of this step requires as an optional item, marked recommended or not, with the reason; the removal of each departure that is no longer needed is recommended. Any change to a pin that this step kept, other than a raise it requires, is never recommended. The plan holds no change to the project's code: a finding in it is fixed only after the report of step 7, where the user asks for it. Plan a `.gitignore` entry for each output that the written files make and the project does not ignore (`node_modules/`, the build output such as `dist/`).

With the area `all`, where `ts-arch` fails, offer as optional items the edits its evidence names: each rule `comment` that does not state what it bans and why, with its new text drawn from what the coding doc and the code of that layer say; and the removal of each import rule that a doc `AGENTS.md` routes to states, recommended only where `.dependency-cruiser.cjs` holds the same rule (else the removal drops the rule). Name each dependency-cruiser rule or path that the evidence finds at fault, such as a path that matches no file.

In a git repository, name where the change starts: the earlier setup change that step 1 continued, else, where `<checked>` is empty, a new branch on the unborn `HEAD`; else a new branch from `<base>` where `git diff --name-only <checked> <base>` lists no template target, so that the check holds there too; else ask the user whether the change builds on `<checked>` or starts from `<base>`, which step 4 then reads again.

Name the version of each dev dependency that step 4 adds or upgrades: the latest one, unless another dependency limits it. `typescript-eslint` names the `typescript` versions it supports in its `peerDependencies`: take the newest `typescript` in that range.

Where the plan is empty and no file of an earlier setup change waits for its commit, the run ends with the table of step 2; where one waits, go on to the gate and the commit. Else show the user the plan: each file, write or merge, the rules it fixes, each script it replaces, each new check, the docs delta, the dev dependencies that step 4 adds, and each listed dev dependency older than the templates need (`eslint` 9.22, `typescript-eslint` 8, `typescript` 5), which step 4 upgrades. Ask the user to agree before you write.

Done when the user agreed to the plan, or changed it, or the plan is empty.

## 4. Write

In a git repository, before the first write, start the setup as one change, apart from the user's other work: in its own branch or worktree from the start that step 3 named (where that is `<base>`, with `--no-track`, so that a push cannot go to `<default>`), the way the project and this session start a change, with `ts-setup` in its branch name inside the project's branch naming, unless step 1 went into an earlier one. In a new branch or worktree, take `<project>` and `<before>` again there, read each target of the plan again, ask the user where one differs from what step 2 read, and run each later command there. Write each agreed file. Where the project file does not exist, copy the template and fill its placeholders. Where it exists, merge, and keep every part of the project's own. With the area `lint` or `all`, also put the project's test directory (`test/` or `tests/`) in `tsconfig.json` `include` and in the ESLint `files` globs.

- `package.json` — add each missing script of `package-scripts.json`, and write each replacement the user agreed to. Where another script of the same name exists, keep its commands and add only the missing step (`check` that does not run `lint` gets `&& bun run lint`). Keep `check:boundaries` only where `.dependency-cruiser.cjs` exists or this run writes it; where you drop it, also remove `&& bun run check:boundaries` from `check`.
- The mise config — add or change only the `bun` pin. Where the project has none, write the template as `.mise.toml`.
- `tsconfig.json` — with the area `tools` only, set only `noEmit`, unless the conflict below holds, and remove the options that only shape emitted output, and where `tsconfig.json` is missing, name it as a gap that the area `lint` closes; else set each option that `ts-tsconfig` names, and set `module` to `esnext` where it is not `esnext` or `preserve`: `moduleResolution: bundler` needs it. Where a script of `package.json` runs `tsc` without `--noEmit` (a `build` that emits, `--emitDeclarationOnly`), leave `noEmit` and the emit options as they are, and report the conflict. Where `rootDir` excludes the tests that `include` covers, remove `rootDir`. Where this run sets `noEmit`, remove the options that only shape emitted output (`outDir`, `declaration`, `declarationMap`, `sourceMap`). Keep the other options, `paths` and `include` entries.
- The ESLint config — add the typed blocks to the one that exists; keep the project's blocks after them. Where the project has none and `package.json` `type` is not `module`, write the template as `eslint.config.mjs`. Keep the project's `type` as it is.
- `.dependency-cruiser.cjs` — only where `src/` has layers. Add `no-circular`, `no-unresolvable` and the missing `options`; keep each existing rule.
- A workflow — where the project has one with the same job, add the missing steps to it; else write the template. Change each Bun install step that step 3 planned.

Where mise reports that the config is not trusted, run `mise trust`: the user agreed to the file at step 3. Then run `mise install`, so that `bun` is present. Then add each dev dependency that a written script or file uses and `package.json` does not list: `typescript` and `@types/bun` for `check:types` and `tsconfig.json`, `eslint` and `typescript-eslint` for `lint` and the ESLint config, `dependency-cruiser` for `check:boundaries`. Use `mise exec -- bun add -d <pkg>@<version>`, with the version of the plan; upgrade each agreed dev dependency the same way.

Done when each agreed file is written or merged, no part of the project's own is lost, and `package.json` lists each dev dependency that the written files use.

## 5. Install and run the gate

```bash
mise exec -- bun install
mise exec -- bun run ci
```

`bun run ci` stops at the first failed step, and so does a script it chains such as `check`. Where it fails, run each leaf check on its own (`check:types`, `lint`, `check:boundaries`, the build, the tests), so that one failure does not hide the others. Report each failure with the first lines of its output. Where a failure comes from a config of the lint area that the project does not have (`tsconfig.json`, the ESLint config), tell the user to run `/ts-dev:ts-setup lint`. Where `check:boundaries` reports `0 modules` cruised, report it with the pitfall of `standard.md` that names it. Decide from the failure's message and the file it names whether the written files cause it (a config that does not load, options that conflict); fix such a failure, then run the gate again. Leave the git state as it is: no `git stash`, `checkout`, `reset` or `restore` to compare with the old tree. Keep the project's code as it is: a new lint or type rule that fails on existing code is a finding for the user. Report its count and each file and line: the gate stays red until it is fixed, so offer the fix as a separate step after the report. Then judge each rule again by the criteria of step 2, without its questions.

Done when the gate ran and each rule has its new status.

## 6. Docs

This skill ships no doc template. Where `instruction-writing:writing-project-docs` is in your available skills, call the Skill tool with `instruction-writing:writing-project-docs`, even where it loaded earlier in this session, and write with it only the docs delta and the optional doc items that the user agreed to at step 3, such as the removal of a departure no longer needed. Where it is not, give the user that delta and the agreed doc items as a list. A move of existing doc content that the delta does not list is left for the report under "left for you".

Done when the agreed delta and doc items are written, or the user has the list.

## 7. Commit and report

Commit the files this run wrote, the way the project commits a change, once the gate is green. With a red gate, or where a file this run wrote held uncommitted changes in `<before>`, hold the commit and give the reason in the report.

Report the files written and merged, the rules each fixes, each pin with its version and source (kept, resolved or template), the commits, each dev dependency that step 4 added with the version in `package.json`, the gate result, the table of step 2 with each rule's new status, and under "left for you" what the user does next, each move of existing doc content included. Where this run wrote the `enabledPlugins` entry or listed it for the user, also say under what is left for the user that the entry installs nothing: each contributor runs `claude plugin marketplace add hk9890/claude-dev-tools` once, then `claude plugin install ts-dev@<marketplace> --scope project` in each clone, or once with `--scope user`. Push or merge nothing: with a commit, tell the user that the change is ready to ship, and that the push and the pull request are theirs, the way the project does them.

Done when the report names each rule of `standard.md` as pass, fixed, still failing, or n-a.
