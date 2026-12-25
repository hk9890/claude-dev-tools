# Marketplace

How to add or rename a plugin, and how to add a canonical doc to the standard that three plugins share.

## Adding a new plugin

1. Create `plugins/<plugin-name>/` with the layout in [OVERVIEW.md](OVERVIEW.md): `mise run check-consistency` fails on a plugin-root folder it does not list. Name it for what it does: `claude plugin validate` refuses a name that starts with `claude-`, `anthropic-` or `cc-plugin-`.
2. Write `.claude-plugin/plugin.json` with `name`, `version`, `description`, `author`. Set `version` to whatever `.claude-plugin/marketplace.json` `metadata.version` already carries, not `1.0.0` — all plugins ship in lockstep under one repo tag ([decision 0001](decisions/0001-all-plugins-ship-under-one-version-and-one-repo-tag.md)), and `mise run check-consistency` fails on a second distinct version string.
3. Register it in `.claude-plugin/marketplace.json` under `plugins` with `name`, `source`, `description`, `version`, `author`, `category`, `keywords`. `description` must be **byte-identical** to `plugin.json`'s and `version` must match it — the CI `consistency` job compares both.
4. Add a row to the plugin table in `README.md`, in `marketplace.json` order.
5. Add its two-letter monogram to `MONOGRAMS` in `scripts/generate-plugin-icons.py`, and a colour to `CATEGORY_COLORS` for a new category, then run `python3 scripts/generate-plugin-icons.py`.

## Renaming a plugin

The new name obeys step 1 of [Adding a new plugin](#adding-a-new-plugin).

1. Rename the plugin's directory, its `tests/<old-name>/` directory, `name` in its `plugin.json`, its `name` and `source` in `.claude-plugin/marketplace.json`, and its `README.md` row.
2. Add the old-to-new entry to the top-level `renames` map in `.claude-plugin/marketplace.json`. Claude Code follows it when an installed name is no longer found and migrates the user's `enabledPlugins`; without it every existing install loses the plugin, and no gate catches the omission.
3. Rename every `<old-name>:<skill>` reference and every `dependencies` entry that names the plugin. `mise run check-consistency` checks only references to plugins that exist, and nothing finds a stale name in `dependencies`. Then fix what `git grep -n '<old-name>' -- AGENTS.md docs tests scripts` still finds.
4. Re-key its `MONOGRAMS` entry in `scripts/generate-plugin-icons.py` and run the generator.
5. Carry the rename in the release notes ([RELEASING.md](RELEASING.md#release-notes)).

## Adding a canonical doc

Register a new canonical topic doc in three plugins; each owns its own list of the canonical docs and names no other plugin's list:

1. `instruction-writing`, under `plugins/instruction-writing/skills/writing-project-docs/`: the name in the `## Canonical topic set` block and an ownership block (Audience, Inside, Not inside, Size) in `references/project-setup.md`, a worked example at `examples/docs/<NAME>.md`, and a route in `examples/AGENTS.md`.
2. `project-review`, under `plugins/project-review/skills/project-review-docs/`: the name in `CANONICAL_DOCS` in `scripts/manifest.py`, in topic-set order, its size limit in `SIZE_LIMITS` there, one use case in `USE_CASE_DOCS` in `scripts/history.py` and in `USE_CASES` in `workflows/review-docs.js`, and the name in the canonical-topic list of the NON-STANDARD prompt in `workflows/review-docs.js`.
3. `project-execute`: a row in the earned-topic table of `plugins/project-execute/skills/project-exec-init/SKILL.md`. Without it `/project-exec-init` never writes the doc.

A canonical tree (`decisions/`) takes the same steps, with three differences. It has no use case and no Size: its route fires on edits to the paths its records govern, which no history label isolates. Its example is a folder holding at least one `NNNN-slug.md` record. In `scripts/manifest.py` it also needs the pattern that classifies its records (`DECISION_FILE_RE`) and the reach of a link to its folder (`folder_docs`), and in `workflows/review-docs.js` the prompt its records are judged by as a set (`recordsPrompt`) and the placement block for a record outside the tree's shape.

No test checks the example route, the NON-STANDARD prompt list or the exec-init row.
