# Coding Guide

What a change to this plugin marketplace needs in order to work.

## Portability

A plugin's skills, agents, and workflows run in whatever repository the user installs them into. Write them against what every project has — the working tree, git, the harness's own tools — never against a layout or a tool they do not check for, such as `plugins/`, a `docs/` tree, or `mise`.

Depend on a specific technology only where the dependency is declared:

| The plugin needs | Do |
|---|---|
| another plugin | name it in `dependencies` ([below](#declaring-plugin-dependencies)) |
| another plugin, only where it is installed | no entry: check that its skill is in the session's available skills, and state what the caller does without it (`worktree-flow:worktree-review`) |
| a user-only skill of another plugin, to offer it | no entry and no check, because the available skills never list it: print its slash command for the user to type, and name its plugin (`project-auto-work:test-tests`) |
| a CLI tool or runtime | check at skill load, and stop with guidance when it is missing |
| a CLI tool, only where it is installed | check at the step that uses it, name the missing tool, and state what the caller does without it (triage in `project-auto-work`) |
| one platform, which is its point | name the plugin for it (`keep-awake-linux`) |
| one platform, which is not its point | name the platform in the description and the README row, and stop on any other at the first step that runs (`tui-dev`) |

- Build a path to Claude Code's own files (transcripts, settings) from `${CLAUDE_CONFIG_DIR:-$HOME/.claude}`.
- In a call of another plugin's skill, say in plain words what the caller wants, and act only on what that skill reports. Never name its steps, sections or exact result words: their plugin changes them without notice.
- Give each of two plugins its own copy of a text both need, and name neither copy in the other. A test under `tests/` can keep the two the same, as `test-shared-vocabulary.sh` does.

## Declaring plugin dependencies

The harness installs every plugin in `plugin.json`'s `dependencies` with the parent ([full behavior](https://code.claude.com/docs/en/plugin-dependencies)).

- Write bare names only, `"dependencies": ["instruction-writing"]`, with no version constraint ([decision 0001](decisions/0001-all-plugins-ship-under-one-version-and-one-repo-tag.md)). No check rejects a constraint.
- Declare no CLI tool there: the harness installs no binaries.

A plugin with an `output-styles/` directory names it in `plugin.json` `"outputStyles"`.

## Locating a plugin's own files at runtime

Every skill is loaded with a `Base directory for this skill: <absolute path>` line, correct in every install shape. Build paths from it: `<base directory for this skill>/workflows/<file>`.

- Put a file one skill owns under that skill, and one that two or more skills share at the plugin root: a doc or a workflow in `references/`, an executable in `libexec/`. A plugin-root `workflows/` holds only a workflow launched by name ([decision 0003](decisions/0003-files-that-skills-of-one-plugin-share-live-at-the-plugin-root.md)).
- Reach a shared file with `<base directory for this skill>/../../<dir>/<file>`, and say in the skill that the plugin-root layout applies, or the `../..` reads as a mistake. `project-auto-work` is the worked example.
- Never `find` the plugin: it can select a stale cached version. Stop and tell the user when a needed file is missing.
- `${CLAUDE_PLUGIN_ROOT}` is substituted in hook commands, `settings.json`, and a skill's `` !`…` `` lines and `allowed-tools`, and so is `${CLAUDE_SKILL_DIR}` in a skill. Neither is in a `Bash` call's environment.

### Reaching another plugin's files

Reach another plugin's files only where that plugin's skill names them: its install directory is not derivable from this one's. `project-review:project-review-docs` is the worked example.

1. Declare the plugin in `dependencies`, and tell the skill to stop and report a broken install when it is missing.
2. Call the Skill tool with its skill, even where it loaded earlier in the session, and say in plain words which of the files it names the caller wants.
3. Make each path absolute against the `Base directory for this skill:` line of that load; where the call answers that the skill is already loaded, take the line of the earlier load.
4. Pass the paths in explicitly (a workflow arg, a script flag) and validate them there.

## State across `Bash` calls

Each `Bash` call starts a fresh shell: a variable a skill assigns in one call is empty in the next.

- Print every value a later step needs, and name it in later steps with one placeholder, defined at the step that prints it (`<scratch>` in `test-tests`).
- Make a scratch dir or a temp file under the session scratchpad, or `${TMPDIR:-/tmp}` where the session has none: the file tools can be barred from `/tmp`. A dir that a project's test suite runs in stays under `/tmp`: the long scratchpad path pushes a socket the suite binds past the 108-byte limit.
- Stop a process started with `run_in_background` by calling `TaskStop` with the task id the start returned. No later shell holds its PID.

## SKILL.md conventions

Load the authoring rubric first, by the [Writing skills route](../AGENTS.md#writing-skills). The directory name and the frontmatter `name:` match; choose the name by the naming rule in [REVIEWING.md](REVIEWING.md#quality-rules).

**Schema A — user-only.** The default; nearly every skill here uses it.

```yaml
---
name: <skill-name>
description: "<one-line summary>"
user-invocable: true
disable-model-invocation: true
---
```

**Schema B — model-discoverable.** Only where a sibling or an agent loads the skill by name, or the model should fire it unprompted from context. A skill that only *could* auto-invoke, or that another skill only offers to the user, stays Schema A ([decision 0002](decisions/0002-a-skill-is-user-only-unless-the-skill-tool-must-reach-it.md)).

```yaml
---
name: <skill-name>
description: "<one-line summary>"
when_to_use: "Use when … Triggers on '…', '…'. Also loaded by name when … Not for … (`<sibling>`)."
---
```

- Never mix them: `disable-model-invocation: true` contradicts `when_to_use:`.
- Where an argument opens a branch, name that branch in `when_to_use` in the user's words (`--all` as 'for every package').
- Where a Schema B skill's domain overlaps a sibling's, disambiguate in **both** directions in the same change: exclude the sibling here, add the reverse pointer there.
- Declare `argument-hint` and consume `$ARGUMENTS` together, and say what an empty argument does ([REVIEWING.md](REVIEWING.md#quality-rules)).
