# Running a Plugin

How to launch this marketplace's plugins and drive them by hand to reproduce a bug or verify a change. For the generic launch-and-drive flow, call the Skill tool with the built-in `run` skill.

## Launch all plugins locally

`scripts/claude-dev` starts Claude Code with every plugin in `plugins/` loaded via `--plugin-dir`, forwarding further arguments to `claude`.

```bash
./scripts/claude-dev -p "<prompt>"  # headless: one turn, result on stdout
./scripts/claude-dev                # interactive TUI (human)
```

An agent uses the first form unless a section below names another.

## Drive a plugin to reproduce or verify

- **Skills** — run a user-only skill (`disable-model-invocation: true`, most of them) by name: `./scripts/claude-dev -p "/<plugin>:<skill> <args>"`. Invoke a model-invoked skill (one with `when_to_use`) by *describing the use case*; confirm it triggers, then check the output. For a changed `when_to_use`, run a negative prompt from a project where the skill's context applies, through `<repo root>/scripts/claude-dev` with `--output-format stream-json --verbose`, and confirm no `Skill` call for it.
- **Mods** — load the one plugin with `claude -p "<prompt>" --plugin-dir plugins/<plugin> --debug-file <file>`; the debug file has a `hooks module <plugin>@inline loaded` line and a line for every hook the engine skipped. [OVERVIEW.md](OVERVIEW.md) has the expression that lists the mods. Then confirm the effect as the comment at the top of the mod's hooks module (`plugins/<plugin>/hooks/register.ts` or `.tsx`) says.
  - A pane or a status line shows in an interactive terminal alone. Start one with `tmux new-session -d -s mod -x 180 -y 50 "claude --plugin-dir plugins/<plugin>"`, type with `tmux send-keys -t mod "/tasks-board" Enter`, and read the screen with `tmux capture-pane -t mod -p`. After the check, close it with `tmux kill-session -t '=mod'`: without `=`, tmux can close another session whose name starts with `mod`.

To **reproduce a reported bug**, drive the exact path from the report; where it came from a real session, the transcripts in [MONITORING.md](MONITORING.md#data-source) help recover the input that triggered it. To **verify a change**, re-drive that path afterwards, and for structural changes also run the checks in [TESTING.md](TESTING.md).
