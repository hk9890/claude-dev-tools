# Marketplace Overview

The [plugin table in README.md](../README.md#plugins) lists every plugin.

## Repo layout

```
claude-dev-tools/
  .claude/               # repo-committed Claude Code settings, and saved Workflow-tool scripts (workflows/)
  .claude-plugin/
    marketplace.json     # repo-level manifest: every plugin, its version and description
  .github/               # CI workflows and Dependabot config
  docs/                  # developer topic guides
  plugins/               # one subdirectory per plugin
  scripts/               # repo maintenance scripts
  tests/                 # script, workflow and repo-level test suites
```

## Plugin directory layout

```
plugins/<plugin-name>/
  .claude-plugin/
    plugin.json          # per-plugin manifest: name, version, description, author
    icon.png             # made by scripts/generate-plugin-icons.py, never by hand
  agents/                # subagents (.md)
  assets/                # static files the plugin serves or bundles
  commands/              # slash commands (.md)
  evals/                 # plugin eval cases (mise run test-triggers)
  hooks/                 # hooks.json, and the hooks module it names when the plugin is a mod
  libexec/               # executables the plugin runs by path (decision 0003)
  output-styles/         # output styles (.md)
  references/            # .md or workflow .js shared by two or more of its skills, reached with ../..
  scripts/               # build-time scripts, not loaded at runtime
  skills/                # <skill-name>/SKILL.md + optional assets/, references/, scripts/, examples/, workflows/
  tests/                 # a mod's *.test.ts or *.test.tsx — every other test lives in the repo's tests/
  themes/                # color themes, made by scripts/generate-themes.mjs of catppuccin-themes, never by hand
  types/                 # a mod's $.state contract (index.d.ts)
  workflows/             # Workflow-tool scripts (.js) launched by name
  .mcp.json              # MCP servers the plugin bundles
  NOTICE.md              # third-party notices for adapted text
```

## Finding things

```bash
ls plugins/*/skills/*/SKILL.md                                 # every skill in the marketplace
git grep -ln 'name: <skill>' -- 'plugins/*/skills/*/SKILL.md'  # which plugin ships a skill
git grep -n '<plugin>:<skill>' -- plugins                      # references by qualified name
ls -d plugins/*/hooks                                          # which plugins define hooks
git grep -l '"modules"' -- 'plugins/*/hooks/hooks.json'        # which of them are mods
git ls-files 'plugins/*/agents/*.md' 'plugins/*/workflows/*.js' 'plugins/*/skills/*/workflows/*.js' 'plugins/*/references/*.js'
```

## External references

- [Claude Code plugin docs](https://code.claude.com/docs/en/plugins) — the plugin and marketplace format this repo targets.
