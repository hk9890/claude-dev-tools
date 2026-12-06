---
name: ts-arch-rules
description: "Turn the layers a Bun + TypeScript project documents into dependency-cruiser import rules, each citing its doc section, and check that the current imports keep them."
user-invocable: true
disable-model-invocation: true
argument-hint: "[layer-doc-path]"
---

**Write the import rules of the documented layers.** Layer doc: $ARGUMENTS

Write only after the user agrees to the plan. Commit by the project's change workflow where its docs give one, and push or merge nothing; where they give none, commit nothing.

With no argument, the layer docs are each doc that the project's `AGENTS.md` routes to, and each doc those docs link, that states an import rule (usually `docs/CODING.md`, or an architecture doc). Where none does, ask the user which doc states the layers.

Read `<base directory for this skill>/../../references/standard.md`, the row `ts-arch` and the section "Pitfalls of dependency-cruiser", before you write a rule. The `../..` is the plugin-root layout: `ts-standard`, `ts-audit` and `ts-setup` read the same file. Where the file is missing, stop and tell the user.

## 1. Check the tools

`<project>` is the output of `git rev-parse --show-toplevel` (the git top level), or the working directory outside a git repository. Run every command of this skill from `<project>`. Run `git status --porcelain` and keep its output as `<before>`.

Run each `bun` and `bunx` command of this skill as `mise exec -- …`, so that it runs the pinned Bun. Run `mise exec -- bun --version`; where it fails, stop and tell the user to install mise and run `mise install` where the mise config pins `bun`. Where `package.json` lists `dependency-cruiser` and `node_modules/.bin/depcruise` is missing, run `mise exec -- bun install`. Then run `node_modules/.bin/depcruise --version` and `test -f .dependency-cruiser.cjs`. Where either fails, stop and tell the user to run `/ts-dev:ts-setup tools`, which adds both where `src/` has layers. The local binary is the check: `bunx` downloads depcruise where it is not installed.

Done when `bun` runs, the local depcruise prints a version, `.dependency-cruiser.cjs` exists, and `<before>` is kept.

## 2. Read the layers

Read each layer doc. Keep each statement about what a part of the code may or may not depend on, with its section anchor (`docs/CODING.md#layers`). A section that only points to `.dependency-cruiser.cjs` states no rule: keep it as a question for the report. Then read the tree: list the directories under `src/` that hold source, and the current edges:

```bash
mise exec -- bunx depcruise --config .dependency-cruiser.cjs --output-type text src
```

Where the doc names a layer that has no directory, or a directory under `src/` is in no layer, keep it as a question for the report.

Done when each statement of each layer doc is in your list with its anchor, and each `src/` directory is mapped to a layer or kept as a question.

## 3. Plan and ask

For each statement, derive one rule for the `forbidden` list of `.dependency-cruiser.cjs`:

- A direct ban ("core does not import ui") — `from.path` and `to.path`, anchored at `^src/`.
- A ban through other modules ("core never reaches the database driver") — `to.reachable: true`.
- A single public surface per layer ("other layers import a layer through its index.ts") — the commented `cross-layer-through-barrel` rule in the project's `.dependency-cruiser.cjs` (`ts-setup` writes it). Where it is absent, write `from.path "^src/([^/]+)"`, `to.path "^src/[^/]+/.+"` and `to.pathNot ["^src/$1/", "^src/[^/]+/index\\.ts$"]`. The `$1` in `to.pathNot` is the first group that `from.path` captured, so an import inside one layer stays free.

Give each rule a `name` in kebab-case, `severity: "error"`, and a `comment` that states the rule and ends with its doc anchor in parentheses. Keep every rule that is already there; where an existing rule states the same thing, change only its `comment`. Where a derived rule has the `name` of an existing rule that states another thing, keep the existing rule, leave the derived one out, and keep the clash for the report.

Where a statement is not an import rule, keep it for the report with the mechanism that the pitfalls of `standard.md` name for it.

Show the user each rule to add, each `comment` to change with the old and the new text, each clash, and each question of step 2, and ask the user to agree (AskUserQuestion, or a plain question).

Done when the user agreed to the plan, or to a part of it, and each other statement is kept with its mechanism.

## 4. Write the rules

Where the change workflow names a branch or worktree, create it before the first write; in a new worktree, take `<project>` and `<before>` again inside it, and run each later command there. Write the agreed rules into `.dependency-cruiser.cjs`.

Done when every agreed rule is written, and every rule the file held before is still in it.

## 5. Check the current imports

```bash
mise exec -- bunx depcruise --config .dependency-cruiser.cjs src
```

Where the output says `0 modules` cruised, stop and tell the user, with the pitfall of `standard.md` that names it. For each violation, keep the rule, the importing file and the imported file. Leave the code and the rule as they are: a violation is a finding for the user, who decides whether the code or the doc is wrong.

Done when depcruise ran and each violation is in your list.

## 6. Report

Commit `.dependency-cruiser.cjs` where the intro says to commit. Commit only where the project's gate is green, and only the files this run wrote; with a red gate, or where a file this run wrote held uncommitted changes in `<before>`, hold the commit and give the reason in the report. Then report:

- Each rule written or changed: name, from → to, doc anchor.
- Each clash from step 3: the derived rule and the existing rule of the same name.
- Each violation from step 5.
- Each statement that is not an import rule, with its mechanism.
- Each question from step 2.
- Where `docs/CODING.md` (or the layer doc) does not name dependency-cruiser and each rule, the lines to add.
- The commits.

Done when every statement of each layer doc appears in the report once.
