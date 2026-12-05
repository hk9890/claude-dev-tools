---
name: tui-drive
description: "Use a terminal UI in a headless, sandboxed terminal through tui-test: keys, screen text and cells, screenshots in the user's kitty colours, and a recording of each feature working."
when_to_use: "Use when a task needs to start, drive or check a terminal UI (a full-screen or interactive terminal app), or to show the user a TUI feature working. Triggers on 'drive the TUI', 'screenshot the TUI', 'press a key in the TUI', 'record the TUI feature'. Also loaded by name when a project's run docs or another skill send a TUI here. Not for a web UI (`web-dev:web-drive`), or a CLI that prints and exits (the built-in `run`)."
allowed-tools: Bash(bash "${CLAUDE_SKILL_DIR}/scripts/tui-dev-guide.sh"*)
---

# tui-drive

Use the TUI in a terminal that nobody sees. The commands of the installed tui-test come first, then the rules of this session.

!`bash "${CLAUDE_SKILL_DIR}/scripts/tui-dev-guide.sh" 2>&1 || echo "STOP: the tui-dev-guide.sh script of tui-drive failed, so the tui-test commands did not print. Give the user the error above."`

Read the full tui-test guide with `tui-test skill` only for a command the list above leaves unclear: it can describe forms newer than the installed version, and the list above wins.

## Rules for this session

These rules win over the guide, and over a project doc or skill that drives a terminal: take only the app's facts from those (the launch contract parts that `start-tui.md` lists).

- **Wrapper** — `<tt>` is the `Wrapper:` path the guide printed. Call tui-test only as `<tt>`, written out as that absolute path, with `--session <session>` on every call, where `<session>` is `claude-${CLAUDE_SESSION_ID}`. A subagent has its parent's session id: in a subagent, add `-` and a short word of your task to `<session>` and to `<scratch>`. For a second app, add `-2`, `-3`. Write the command out in each call: in zsh, a command held in a variable does not split into words. The app runs in a sandbox with no network, where a write outside a `--writable` directory fails. The wrapper's own flags come before `--session`: `--writable <dir>` for each directory the app writes, `--network` only where the contract says the app needs the network (the host network also reaches the user's X display and kitty), `--no-sandbox` only where the user agrees, and only where the run docs say why or bubblewrap does not run here; a subagent takes that agreement from its brief, which its parent gets from the user.
- **Scratch dir** — make `<scratch>` once, as `<session scratchpad>/tui-drive`, or `${TMPDIR:-/tmp}/tui-drive-${CLAUDE_SESSION_ID}` where the session has no scratchpad, and print it. Screenshots, recordings, the profile and ANSI dumps go there, with absolute paths. Read an ANSI dump with `cat -v`.
- **Colours and font** — before the first start, run `<base directory for this skill>/scripts/kitty-profile <scratch>/tui-test.toml`, and start every app with `run --config <scratch>/tui-test.toml --profile kitty`. Without the profile the terminal reports a black background, and an app that picks its theme from the terminal draws the wrong one. Where `python3` is missing or the script finds no kitty config, start without the two options and state in the report that screenshots use tui-test's default palette.
- **Look** — text first (`text`), `cells` where colour or style matters, and a picture only where layout must be seen: `screenshot <scratch>/<name>.png`, then Read it before you describe it. Where a PNG fails with "could not render glyphs" (some emoji sequences), take `<scratch>/<name>.svg`.
- **Keys** — before the first key, read `<base directory for this skill>/../../references/keys.md` and follow it for every key. The `../..` is the plugin-root layout: `tui-kitty` reads the same file.

## Start the app

Read `<base directory for this skill>/../../references/start-tui.md` and follow it. The start command line is:

```bash
<tt> --writable <scratch> [--writable <dir>]... [--network] --session <session> run [--config <scratch>/tui-test.toml --profile kitty] --cols <cols> --rows <rows> --cwd <dir> [--env <name>=<value>]... -- <start command>
```

`<cols>` and `<rows>` are the contract's size, else 120 and 40. The sandbox hides `/tmp`, where `<scratch>` usually is: `--writable <scratch>` keeps the app built there, its fakes and its scratch copies in sight.

Give as `--env` each variable the contract names, and no other but these two: an XDG one or `TMUX_TMPDIR` under `<scratch>` where two apps must not share it, and beside a fake `HOME` the four XDG ones under it: `XDG_CONFIG_HOME=<fake home>/.config`, `XDG_DATA_HOME=<fake home>/.local/share`, `XDG_STATE_HOME=<fake home>/.local/state`, `XDG_CACHE_HOME=<fake home>/.cache`. Never give a desktop variable (`DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `KITTY_*`): the plugin's hook refuses it. From your shell the app gets only `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_*` and `PATH`; tui-test adds `SHELL` and `PWD`. The wrapper sets `TERM=xterm-256color`, `COLORTERM=truecolor`, and `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR` and `TMUX_TMPDIR` to its own directories, which every app of this Claude session shares, subagents' too. Under the sandbox `HOME` is the wrapper's own directory unless you give `--env HOME=<dir>`, an absolute path in a `--writable` directory, `/run/user` is hidden, and a directory the app shares with a host process needs `--writable` too.

## Record each feature

For each feature you build or change that has a TUI, record it working before you report the feature as done, unless the user said not to. Read `<base directory for this skill>/references/record.md` and follow it.

## How far the screen is true

Measured against real kitty: text, colours and styles, the cursor, and the bytes of every key in every keyboard mode match, and screenshots in the kitty profile agree in about 99.8% of cells. These do not match, so a finding about them needs `/tui-dev:tui-kitty`, which the user types: the width of emoji sequences (joined, skin-tone, flag), kitty's glyph shapes, images in the kitty graphics protocol, and an app's branch on the terminal's name or pixel size (tui-test does not report itself as kitty).

## Done

Done when every flow the task named was driven and its checks are reported, each recording is delivered or its failure reported, and every session you opened is closed. Report what you drove, the size, the keys that had no effect, the path of each screenshot and recording, and each limit above that bears on a finding.
