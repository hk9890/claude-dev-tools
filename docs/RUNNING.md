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
- **Mods** — load the one plugin with `claude -p "<prompt>" --plugin-dir plugins/<plugin> --debug-file <file>`; the debug file has a `hooks module <plugin>@inline loaded` line and a line for every hook the engine skipped. [OVERVIEW.md](OVERVIEW.md) has the expression that lists the mods. Then confirm the effect:
  - `keep-awake-linux` — send any prompt and find `$.process.spawn (keep-awake-linux): systemd-inhibit` in the debug file. `claude -p "/keep-awake-info" --plugin-dir plugins/keep-awake-linux` lists the blocks of the other sessions alone: a command starts no turn, so that run holds none.
  - `tasks` — `claude -p "/tasks-board" --plugin-dir plugins/tasks` prints the board as text — a first line `tasks: In progress (N)`, then the `Ready` and `Blocked` groups — because no pane can draw under `-p`.
  - `worktree-flow` — launch with `--plugin-dir <repo root>/plugins/worktree-flow`, `--permission-mode bypassPermissions` and `--output-format stream-json --verbose`: in the default mode the permission layer stops step 3 with `This command requires approval`.
    1. Make two throwaway repositories (`git init` in the scratchpad, with one commit each) and run from the first, so a guard that fails adds nothing to this one.
    2. Ask for `git worktree add ../x`: its `tool_result` starts `Use the EnterWorktree tool for a persistent worktree`.
    3. Ask for `git -C <absolute path of the second repository> worktree add wt -b <branch>`: its result holds `Preparing worktree`.
    4. Remove it: `git -C <the second repository> worktree remove wt`, then `git -C <the second repository> branch -D <branch>`.
  - `revier` — with `--output-format stream-json --verbose`, ask for `revier agent focus no-such-project`: its `tool_result` starts `This revier command opens, raises or closes a window`, in the default mode too; the command moves nothing where the guard fails.
  - `werft` — needs a werft with `werft run`, as the skill stops on an older one. Ask for "Get a VM and run uname -a in it. Keep it running." with `--permission-mode default` and `--output-format stream-json --verbose`. The result event lists no `permission_denials`; after the exit the debug file has `$.process.run (werft): sh with`, and `werft --json leases` lists no lease whose owner is `claude-<session id>`. For the desktop commands, ask the same way for "Get a VM with its desktop logged in, run uname -a in it, take a screenshot and say what it shows.": the result event lists no `permission_denials`, and the answer describes the screen.
  - `web-dev` — with `--output-format stream-json --verbose` and `--permission-mode default`, so a guard that fails opens no window, ask for `xdg-open https://example.com`: its `tool_result` starts `This command opens a browser window`. Then, from a throwaway directory with `--plugin-dir <repo root>/plugins/web-dev` and `--permission-mode bypassPermissions`, ask for `playwright-cli list` and see it run.
  - `tui-dev` — with `--permission-mode default` and `--output-format stream-json --verbose`, ask it to load the `tui-dev:tui-drive` skill and quote its `Wrapper:` line: the answer holds the path, and the result event lists no `permission_denials`.
  - A pane or a status line shows in an interactive terminal alone. Start one with `tmux new-session -d -s mod -x 180 -y 50 "claude --plugin-dir plugins/<plugin>"`, type with `tmux send-keys -t mod "/tasks-board" Enter`, and read the screen with `tmux capture-pane -t mod -p`. After the check, close it with `tmux kill-session -t '=mod'`: without `=`, tmux can close another session whose name starts with `mod`.
  - `status-line` — start it in tmux as above, at `-x 160`. Under the prompt, row 1 ends with the first 8 characters of the session id and row 2 starts with the model; `Cache` and `Turn` show `--` until the first answer, and no field moves when a value changes. `tmux resize-window -t mod -x 80` drops the session id, the meters and the labels.

To **reproduce a reported bug**, drive the exact path from the report; where it came from a real session, the transcripts in [MONITORING.md](MONITORING.md#data-source) help recover the input that triggered it. To **verify a change**, re-drive that path afterwards, and for structural changes also run the checks in [TESTING.md](TESTING.md).
