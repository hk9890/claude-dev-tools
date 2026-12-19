# Reviewing

Local review rules. The review skills that apply them are `project-review:project-review-change`, the rules review of a diff, and `worktree-flow:worktree-review`, a PR review that pushes its fixes; the user runs `/project-review-codebase` and `/project-review-docs` for the whole-tree and docs audits. **Local delta:** the rules below win where they conflict with those skills.

## What to prioritise

- **Quality gates stay green.** Flag any change that breaks, skips, or weakens `mise run test` or `mise run check-consistency` ([TESTING.md](TESTING.md)).
- **Skill triggering.** For Schema B skills, `when_to_use` is load-bearing: review wording changes for trigger accuracy, sibling overlap, and the bidirectional carve-out ([CODING.md](CODING.md)). A trigger on an identifier names its shape or a context condition, not one example alone. Flag a new skill reaching for Schema B where Schema A, the default, would do ([decision 0002](decisions/0002-a-skill-is-user-only-unless-the-skill-tool-must-reach-it.md)).
- **A new canonical doc lands in three plugins or in none.** Flag a change that skips a step of [Adding a canonical doc](MARKETPLACE.md#adding-a-canonical-doc), most of all the example route and the `project-exec-init` row, which no test checks.

## Quality rules

Each is a condition to check on the diff.

- **A plugin sends a project only to what the install delivers.** A file under `plugins/` tells a project to use its own plugin's files, a plugin it declares or checks for ([CODING.md](CODING.md#portability)), and the project's own tree. Flag any instruction to a project that reaches past that: to run, read, copy, import or link a file of this repository outside an installed plugin (`scripts/`, `docs/`, `tests/`, `.github/`), or to clone, check out or fetch this repository. A comment for this repository's maintainers and the `homepage` and `repository` fields of `plugin.json` give a project no instruction.

- **Skill and agent text.** A changed `SKILL.md`, a file it bundles or shares, or a file under a plugin's `agents/` meets the `instruction-writing:writing-skills` rubric. Call the Skill tool with `instruction-writing:writing-skills` and the changed paths, even where it loaded earlier in this session, and apply every rule of it and of the `writing-hygiene.md` it points to; reading the file is not loading the skill. Then run `plugin-dev:skill-reviewer` on each changed `SKILL.md`; each point it raises that the rubric backs is a finding:

  ```
  Review the skill at plugins/my-plugin/skills/my-skill/SKILL.md
  ```

  It is an aid, not a gate: of the `plugin-dev` tools, only `plugin-dev:plugin-validator` blocks a PR ([CHANGE-WORKFLOW.md](CHANGE-WORKFLOW.md)). The rubric binds the lines the change wrote: a defect on an older line of the same file is a non-blocking suggestion.
- **Doc text.** A new, changed or moved Markdown file outside `plugins/` and `tests/` meets the `instruction-writing:writing-project-docs` standard. Call the Skill tool with `instruction-writing:writing-project-docs` and an argument that says the review only reads its standard, even where it loaded earlier in this session, and apply every rule of the files it names as its standard to the lines the change wrote and to the name and place of each doc it creates or moves.
- **`argument-hint` shape.** The hint names the shape in a short bracketed placeholder, because the slash-command picker truncates anything longer, and spells out an enum-valued argument: `[low|medium|high|ultra]`, not `[level]`.
- **Empty argument.** A skill that takes an argument states what an empty one does — defaults it ("with no argument, review the whole test suite") or asks.
- **Skill names.** A new or renamed skill shares one prefix with its siblings, so they sort and read as a family: the plugin's domain word where it has one (`worktree-`, `project-review-`, `tasks-`), otherwise a word the siblings agree on (`writing-` in `instruction-writing`, `test-` in `project-auto-work`). A "main" skill may take the plugin's own name (`github-releases:github-releases`).
  - ✅ `worktree-flow:worktree-ship`, `instruction-writing:writing-skills`
  - ❌ `worktree-flow:ship` — bare verb, shared with no sibling

  The exception is a plugin whose names trigger on their own, each a distinct concept rather than a generic operation, where a shared prefix would only dilute them — every skill in `challenge` (`grill`, `kiss`, `are-you-sure`, `what-do-you-mean`).
- **Command names.** A name registered with `$.command.register` leads with the plugin's domain word (`tasks-board`).
- **Guard wording.** A change to what a plugin's guard hook asks, denies or allows updates every line under `plugins/`, in `README.md` and in `docs/` that names that verdict.
- **Mod footprint.** A mod runs unsandboxed, so it reaches only the `$` namespaces its feature needs; the `calls:` line `claude plugin validate` prints is the footprint a user audits before installing.
- **Minimum version of a mod.** The `README.md` row of a mod says "needs Claude Code <version>+", with the oldest version whose mod API the mod uses: 2.1.287 where it uses nothing newer.

## Out of scope / non-blocking

- Style-only findings. Shell style belongs to ShellCheck (`mise run lint`); markdown and JSON have no formatter, and reviews do not stand in for one.
- Anything the deterministic checkers already cover: cross-references, version lockstep, the plugin-root layout and, in a call of another plugin's skill, "its step <n>" and a phrase quoted from that skill (`mise run check-consistency`), route resolution (`validate-routes.py`), and the `CLAUDE.md` = `@AGENTS.md` contract and canonical inventory (`manifest.py`). Run them per [TESTING.md](TESTING.md#docs-validation) instead of re-checking their scope by eye.
