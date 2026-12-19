# Coding Guide

What a change to this plugin marketplace needs in order to work.

## Adding a new plugin

1. Create `plugins/<plugin-name>/` with the layout in [OVERVIEW.md](OVERVIEW.md): `mise run check-consistency` fails on a plugin-root folder it does not list. Name it for what it does: `claude plugin validate` refuses a name that starts with `claude-`, `anthropic-` or `cc-plugin-`.
2. Write `.claude-plugin/plugin.json` with `name`, `version`, `description`, `author`. Set `version` to whatever `.claude-plugin/marketplace.json` `metadata.version` already carries, not `1.0.0` — all plugins ship in lockstep under one repo tag ([decision 0001](decisions/0001-all-plugins-ship-under-one-version-and-one-repo-tag.md)), and `mise run check-consistency` fails on a second distinct version string.
3. Register it in `.claude-plugin/marketplace.json` under `plugins` with `name`, `source`, `description`, `version`, `author`, `category`, `keywords`. `description` must be **byte-identical** to `plugin.json`'s and `version` must match it — the CI `consistency` job compares both.
4. Add a row to the plugin table in `README.md`, in `marketplace.json` order.
5. Add its two-letter monogram to `MONOGRAMS` in `scripts/generate-plugin-icons.py`, and a colour to `CATEGORY_COLORS` for a new category, then run `python3 scripts/generate-plugin-icons.py`.

A plugin with an `output-styles/` directory, new or not, names it in `plugin.json` `"outputStyles"`.

## Renaming a plugin

The new name obeys step 1 of [Adding a new plugin](#adding-a-new-plugin).

1. Rename the plugin's directory, `name` in its `plugin.json`, its `name` and `source` in `.claude-plugin/marketplace.json`, and its `README.md` row.
2. Add the old-to-new entry to the top-level `renames` map in `.claude-plugin/marketplace.json`. Claude Code follows it when an installed name is no longer found and migrates the user's `enabledPlugins`; without it every existing install loses the plugin, and no gate catches the omission.
3. Rename every `<old-name>:<skill>` reference and every `dependencies` entry that names the plugin. `mise run check-consistency` checks only references to plugins that exist, and nothing checks `dependencies`.
4. Re-key its `MONOGRAMS` entry in `scripts/generate-plugin-icons.py` and run the generator.
5. Carry the rename in the release notes ([RELEASING.md](RELEASING.md#release-notes)).

## Adding a canonical doc

Register a new canonical topic doc in three plugins; each owns its own list of the canonical docs and names no other plugin's list:

1. `instruction-writing`, under `plugins/instruction-writing/skills/writing-project-docs/`: the name in the `## Canonical topic set` block and an ownership block (Audience, Inside, Not inside, Size) in `references/project-setup.md`, a worked example at `examples/docs/<NAME>.md`, and a route in `examples/AGENTS.md`.
2. `project-review`, under `plugins/project-review/skills/project-review-docs/`: the name in `CANONICAL_DOCS` in `scripts/manifest.py`, in topic-set order, its size limit in `SIZE_LIMITS` there, one use case in `USE_CASE_DOCS` in `scripts/history.py` and in `USE_CASES` in `workflows/review-docs.js`, and the name in the canonical-topic list of the NON-STANDARD prompt in `workflows/review-docs.js`.
3. `project-execute`: a row in the earned-topic table of `plugins/project-execute/skills/project-exec-init/SKILL.md`. Without it `/project-exec-init` never writes the doc.

A canonical tree (`decisions/`) takes the same steps, with three differences. It has no use case and no Size: its route fires on edits to the paths its records govern, which no history label isolates. Its example is a folder holding at least one `NNNN-slug.md` record. In `scripts/manifest.py` it also needs the pattern that classifies its records (`DECISION_FILE_RE`) and the reach of a link to its folder (`folder_docs`), and in `workflows/review-docs.js` the prompt its records are judged by as a set (`recordsPrompt`) and the placement block for a record outside the tree's shape.

No test checks the example route, the NON-STANDARD prompt list or the exec-init row.

## Portability

A plugin's skills, agents, and workflows run in whatever repository the user installs them into. Write them against what every project has — the working tree, git, the harness's own tools — never against a layout or a tool they do not check for, such as `plugins/`, a `docs/` tree, or `mise`.

Depend on a specific technology only where the dependency is declared:

- Another plugin → `dependencies` in `plugin.json` (below).
- Another plugin, used only where it is installed → no entry: check that its skill is in the session's available skills, and state what the caller does without it. `worktree-flow:worktree-review` is the worked example: where `project-review-change` is absent, it reports the rules review as skipped.
- A user-only skill of another plugin, offered to the user → no entry and no check, because a user-only skill is never in the available skills: print its slash command for the user to type, and name the plugin it needs. `project-auto-work`'s `test-tests` is the worked example: its "Not covered" section offers `/project-review:project-review-codebase`.
- A CLI tool or runtime → a load-time check that stops with guidance when it is missing (below).
- A CLI tool used only where it is installed → check for it at the step that uses it, name the missing tool, and state what the caller does without it. `project-auto-work`'s triage is the worked example: without `taskmgr` it relays the report instead of filing it.
- A whole platform that is the point of the plugin → name the plugin for it, so the constraint is visible before install. `keep-awake-linux` is the worked example: logind is the point of the plugin, and where `systemd-inhibit` is absent its mod holds nothing and says so once in a toast.
- A whole platform that is not the point of the plugin → name the platform in the description and the README row, and stop on any other platform at the first step that runs. `tui-dev` is the worked example: terminal UIs are its point, its sandbox is Linux-only, and its guide stops on any other OS.

A path to Claude Code's own files (transcripts, settings) starts at `${CLAUDE_CONFIG_DIR:-$HOME/.claude}`, where Claude Code keeps them when the variable is set; `revier`'s `prompting.md` is the worked example. `mise run check-consistency` fails on a bare `~/.claude` under `plugins/`.

A call of another plugin's skill says in plain words what the caller wants, and acts only on what that skill reports. It never names that skill's steps, sections or exact result words: their plugin changes them without notice. `tasks-start` is the worked example: it asks `revier:revier` to resume a session, and the resume steps stay in `revier`. `mise run check-consistency` fails on "its step <n>" and on a phrase quoted from that skill, in a paragraph that names it. Text that two plugins both need is each plugin's own, such as the settled/open split in `project-review` and `project-auto-work`: neither names the other's copy. A test under `tests/` can keep the two the same, as `test-shared-vocabulary.sh` does for that split.

## Declaring plugin dependencies

The harness auto-installs every plugin listed in `plugin.json`'s `dependencies` at the parent's scope, and chains enable/disable ([full behavior](https://code.claude.com/docs/en/plugin-dependencies)).

- **Bare names only** — `"dependencies": ["instruction-writing"]`, with no version constraint ([decision 0001](decisions/0001-all-plugins-ship-under-one-version-and-one-repo-tag.md)). No test, script or CI job rejects a version constraint.
- **A CLI tool is not a dependency** — `tasks` → `taskmgr`, `tui-dev` → `kitty`. The harness installs no binaries: check at skill load (Phase 0) and stop with guidance when absent.

## Locating a plugin's own files at runtime

Every skill is loaded with a `Base directory for this skill: <absolute path>` line, correct in every install shape. Build paths from it:

```
<base directory for this skill>/workflows/<the-file-you-need>
```

- A file one skill owns sits under that skill; one shared by two or more skills sits at the plugin root ([OVERVIEW.md](OVERVIEW.md)), reached with `<base directory for this skill>/../../<dir>/<file>`. Shared content takes this layout, not a skill of its own ([decision 0003](decisions/0003-files-that-skills-of-one-plugin-share-live-at-the-plugin-root.md)).
- Say in the skill that the plugin-root layout applies, or the `../..` reads as a mistake.
- A workflow two skills launch sits in the plugin-root `references/`, as `project-auto-work`'s `triage.js` does. A plugin-root `workflows/` holds only a workflow launched by name ([decision 0003](decisions/0003-files-that-skills-of-one-plugin-share-live-at-the-plugin-root.md)).
- An executable that two or more skills run sits in the plugin-root `libexec/` and runs by its path, never from `bin/` on PATH ([decision 0003](decisions/0003-files-that-skills-of-one-plugin-share-live-at-the-plugin-root.md)).
- `project-auto-work` is the worked example: `test-app` and `test-tests` climb `../..` to `references/triage.md`, which runs `libexec/triage-plan.py`.
- Never `find` the plugin: it can select a stale cached version. Print the path you build ([State across `Bash` calls](#state-across-bash-calls)).
- `${CLAUDE_PLUGIN_ROOT}` is substituted in hook commands, `settings.json`, and a skill's `` !`…` `` lines and `allowed-tools`, and so is `${CLAUDE_SKILL_DIR}` in a skill — neither is in a `Bash` call's environment. `web-dev`'s `web-drive` runs `bash "${CLAUDE_SKILL_DIR}/scripts/playwright-guide.sh"` that way.
- Stop and tell the user when a needed file is missing; never improvise a path.

### Reaching another plugin's files

A plugin reaches another plugin's files only where that plugin's skill names them. `../..` stops at the plugin root, a sibling's install directory is not derivable from this one's — versioned separately in a cached install, unversioned in a dev checkout — and the sibling renames its files without notice.

- Call the Skill tool with the sibling's skill, even where it loaded earlier in the session, and say in plain words which of the files it names the caller wants. Make each absolute against the `Base directory for this skill:` line it prints. Where it answers that the skill is already loaded, it prints no such line: take the line of that earlier load.
- Pass those paths in explicitly (a workflow arg, a script flag) and validate them at that boundary.
- Declare the sibling in `dependencies`, and say in the skill what to do when it is absent — a missing dependency is a broken install, not an optional extra.

`project-review:project-review-docs` is the worked example: it calls the Skill tool with `instruction-writing:writing-project-docs`, passes each file that skill names as its standard as `standardFiles`, and rejects an empty list or a relative path before spawning an agent.

## State across `Bash` calls

Each `Bash` call starts a fresh shell: a variable a skill assigns in one call is empty in the next.

- Print every value a later step needs — a path, a temp dir — and name it in later steps with one placeholder, defined at the step that prints it. `test-tests`' `<scratch>` is the worked example.
- Make a scratch dir or temp file the file tools write to under the session scratchpad, or `${TMPDIR:-/tmp}` where the session has none: under `permissions.blockWritesOutsideWorkingDirectories` they cannot write to `/tmp`. `test-app`'s `<session-tmp>` is the worked example. A dir that a project's test suite runs in stays under `/tmp`, as `test-tests`' does: the long scratchpad path pushes a socket the suite binds past the 108-byte limit.
- Stop a process started with `run_in_background` by calling `TaskStop` with the task id the start returned. No later shell holds its PID. `web-dev`'s `references/start-app.md` is the worked example.

## Mods

A mod is a plugin whose `hooks/hooks.json` names a hooks module under `modules`; Claude Code 2.1.287 and later runs it in-process. Claude Code's built-in `plugin-authoring` skill carries the API and the write-validate-test loop: call the Skill tool with `plugin-authoring` before the first edit. **Local delta:**

- **Worked examples** — `keep-awake-linux` (a child process, timers, and a pane a timer refreshes), `worktree-flow` (a `tool.call` guard), `tasks` (a command, a pane, and a `$.state` contract).
- **Layout** — `hooks/hooks.json` holds `{ "modules": ["./register.ts"] }`, `.tsx` when the module draws. Tests go in `plugins/<plugin>/tests/*.test.ts`, where `claude plugin test` reads them ([TESTING.md](TESTING.md)). A module that keeps `$.state` values declares them in `types/index.d.ts`, named in `plugin.json` as `"types"`.
- **One code path** — a behaviour moves to the module whole: delete the settings hook and its script in the same change.
- **Validate early** — run `claude plugin validate --strict plugins/<plugin>` after every edit ([TESTING.md](TESTING.md#mod-tests--claude-plugin-test)). It refuses an event name that is not a string literal, a `$` call not written in full (`$.ui.status(...)`, never `const ui = $.ui`), and `$` passed anywhere but a top-level function of the same file.
- **Where nothing draws** — panes and the status line show in the terminal and the desktop app only. Do not settle it at `session.start`: the desktop app joins after it, with a `session.attach` event, and can leave. Read `$.session.surfaces()` when the feature runs: `tasks` does at each `/tasks-board` and answers as text where neither is attached.
- **Command names** — a name registered with `$.command.register` is global, and `/tasks` is Claude Code's own.
- **Footprint and naming** — the rules are in [REVIEWING.md](REVIEWING.md#quality-rules).
- **Generated files** — a `--plugin-dir` load writes `.claude-plugin/types/` and `tsconfig.json` into the plugin; both are gitignored. After one such load, `npx -p typescript tsc -p plugins/<plugin>` type-checks the module and its tests.

## SKILL.md conventions

For every `SKILL.md` under `plugins/<plugin-name>/skills/<skill-name>/`. Load the authoring rubric first, by the [Writing skills route](../AGENTS.md#writing-skills).

### Naming

Directory name and frontmatter `name:` must match. Choose the name by the naming rule in [REVIEWING.md](REVIEWING.md#quality-rules).

### Frontmatter

**Schema A — user-only.** The default; nearly every skill here uses it.

```yaml
---
name: <skill-name>
description: "<one-line summary>"
user-invocable: true
disable-model-invocation: true
---
```

**Schema B — model-discoverable.** Only where the `Skill` tool must reach the skill: siblings or agents load it by name (`tasks:tasks-core`, `instruction-writing:writing-project-docs`), or the model should fire it unprompted from context (`writing-skills`). A skill another skill only offers to the user stays Schema A ([Portability](#portability)). `when_to_use` carries positive triggers and exclusions; where an argument opens a branch, name that branch in the user's words (`--all` as 'for every package'), not the argument syntax.

```yaml
---
name: <skill-name>
description: "<one-line summary>"
when_to_use: "Use when … Triggers on '…', '…'. Also loaded by name when … Not for … (`<sibling>`)."
---
```

- A skill that only *could* auto-invoke stays Schema A ([decision 0002](decisions/0002-a-skill-is-user-only-unless-the-skill-tool-must-reach-it.md)).
- Never mix them — `disable-model-invocation: true` alongside `when_to_use:` is contradictory.
- Where a Schema B skill's domain overlaps a sibling's, disambiguate in **both** directions in the same change: exclude the sibling here, add the reverse pointer there. A one-sided carve-out still lets shared queries land on the wrong skill.

### `argument-hint` and `$ARGUMENTS`

Declare `argument-hint` and consume `$ARGUMENTS` together, or the skill advertises an argument it ignores — or hides one it takes.

```yaml
argument-hint: "[what-to-review]"
```

What an empty argument must do is a quality rule in [REVIEWING.md](REVIEWING.md#quality-rules).
