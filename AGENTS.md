# AGENTS.md — claude-dev-tools routing

## Repository purpose

Plugin marketplace for Claude Code. Each subdirectory under `plugins/` is one independently installable plugin. Other projects install the plugins and use nothing else of this repository.

## Use-case routing

Every route below is **mandatory, not advisory**. Load the document BEFORE the first action of that kind — loading it afterwards does not count, and no route becomes skippable because the task looks small.

### Research, planning, analysis

**MUST read [docs/OVERVIEW.md](docs/OVERVIEW.md) before your first `grep`, `rg`, `Glob`, or `ls` in this repo.** It is the map — repo and plugin layout, and the expressions that locate things fast.

### Coding and file changes

**MUST read [docs/CODING.md](docs/CODING.md) before creating or editing ANY file under `plugins/` or `scripts/`, or `.claude-plugin/marketplace.json`.** It owns portability, dependency declarations, runtime path resolution, and the `SKILL.md` conventions.

### Adding or renaming a plugin

**MUST read [docs/MARKETPLACE.md](docs/MARKETPLACE.md) before adding or renaming a plugin, or adding a canonical doc.** It owns the steps, some of which no gate checks.

### Changing a mod

**MUST read [docs/MODS.md](docs/MODS.md) before creating or editing ANY file under a plugin's `hooks/`, `types/` or `tests/`.** It owns the mod conventions.

### Changing a decided design

**MUST read the records in [docs/decisions/](docs/decisions/) that bear on the change before editing `.claude-plugin/marketplace.json`, a `plugins/*/.claude-plugin/plugin.json`, `scripts/check-internal-consistency.py`, `plugins/tui-dev/hooks/register.ts`, `plugins/tui-dev/skills/*/SKILL.md`, or the frontmatter of a `SKILL.md`, or adding a skill, or adding or moving a file under a plugin-root `references/`, `libexec/`, `bin/` or `workflows/`, and call the Skill tool with `instruction-writing:writing-project-docs` before creating or replacing a record.** Each holds a decision in force, and a change against one is the user's call — name the record and ask.

### Writing skills

**MUST call the Skill tool with `instruction-writing:writing-skills` before creating or editing a `SKILL.md`, a file it bundles or shares, or a file under a plugin's `agents/`, even where it loaded earlier in this session.** It owns the invocation choice, the listing entry, the information hierarchy, and pruning.

### Testing a plugin

**MUST read [docs/TESTING.md](docs/TESTING.md) before running or writing tests**, or editing ANY file under `tests/` or `.github/workflows/`. It owns the mise tasks, the script-test layout, and the CI gates.

### Run a plugin to reproduce a bug or verify a change

**MUST read [docs/RUNNING.md](docs/RUNNING.md) before launching a plugin locally** or driving a skill, command, or hook by hand. It owns `scripts/claude-dev`, the per-mod launch, and the check that confirms each mod's effect.

### Commit, branch, PR workflow

**MUST read [docs/CHANGE-WORKFLOW.md](docs/CHANGE-WORKFLOW.md) before ANY git operation** — commit, branch, push, or opening a PR. It owns branch naming, the pre-push gates, and the PR flow.

### Reviewing changes

**MUST read [docs/REVIEWING.md](docs/REVIEWING.md) before reviewing a PR or a diff.** It carries the quality rules a finished change is held to, and the local review priorities and out-of-scope conventions the generic review skills cannot know.

### Releasing plugins

**MUST read [docs/RELEASING.md](docs/RELEASING.md) before cutting a release** or bumping plugin versions. It owns the release gates, the version choice, the release steps, and the release-notes structure.

### Analyze plugin usage

**MUST read [docs/MONITORING.md](docs/MONITORING.md) before your first read of a `~/.claude/projects/**/*.jsonl` transcript or run of `scripts/pick-sessions.py` or the `review-sessions` workflow.** It owns the session review procedure, the private store each run is kept in, and the transcript format.
