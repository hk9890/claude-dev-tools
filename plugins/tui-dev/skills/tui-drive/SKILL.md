---
name: tui-drive
description: "Use a terminal UI in a headless, sandboxed terminal through tui-test: keys, screen text and cells, screenshots in the user's kitty colours, and a recording of each feature working."
when_to_use: "Use when a task needs to start, drive or check a terminal UI (a full-screen or interactive terminal app), or to show the user a TUI feature working. Triggers on 'drive the TUI', 'screenshot the TUI', 'press a key in the TUI', 'record the TUI feature'. Also loaded by name when a project's run docs or another skill send a TUI here. Not for a web UI (`web-dev:web-drive`), or a CLI that prints and exits (the built-in `run`)."
allowed-tools: Bash(bash "${CLAUDE_SKILL_DIR}/scripts/tui-dev-guide.sh"*)
---

# tui-drive

Use the TUI in a terminal that nobody sees. The commands of the installed tui-test come first, then the rules of this session.

!`bash "${CLAUDE_SKILL_DIR}/scripts/tui-dev-guide.sh" 2>&1 || echo "STOP: the tui-dev-guide.sh script of tui-drive failed, so the tui-test commands did not print. Give the user the error above."`

Read the full tui-test guide with `<tt> --session <session> skill` only for a command the list above leaves unclear: it can describe forms newer than the installed version, and the list above wins.

## Rules for this session

These rules win over the guide, and over a project doc or skill that drives a terminal: take only the app's facts from those (the launch contract parts that `start-tui.md` lists).

- **Wrapper** — `<tt>` is the `Wrapper:` path the guide printed. Call tui-test only as `<tt>`, written out as that absolute path, with `--session <session>` on every call, where `<session>` is `claude-${CLAUDE_SESSION_ID}`. A subagent has its parent's session id: in a subagent, add `-` and a short word of your task to `<session>` and to `<scratch>`. For a second app, add `-2`, `-3`. Write the command out in each call: in zsh, a command held in a variable does not split into words. The app runs in a sandbox with no network, where a write outside a `--writable` directory fails, or is gone when the app exits (`/tmp`). The wrapper's own flags come before `--session`: `--writable <dir>` for each directory the app writes, `--network` only where the contract says the app needs the network (the host network also reaches the user's X display and kitty), `--no-sandbox` (the app then writes the user's real files and reaches their network and desktop) only with the agreement "The user's desktop" asks for, and only where the run docs say why or bubblewrap does not run here.
- **The user's desktop** — in this skill, reach the app through `<tt>` alone. Kitty remote control (`kitten @`, `kitten broadcast`) can type into this session and the terminals of other agents, `kitten themes` rewrites the user's kitty config, and `kitty` opens a window on their screen. Run one only where the user asked for it or agrees once you named the risk; a subagent takes that agreement from its brief, which its parent gets from the user.
- **Scratch dir** — make `<scratch>` once, as `<session scratchpad>/tui-drive`, or `${TMPDIR:-/tmp}/tui-drive-${CLAUDE_SESSION_ID}` where the session has no scratchpad, and print it. Screenshots, recordings, the profile and ANSI dumps go there, with absolute paths. Read an ANSI dump with `cat -v`.
- **Colours and font** — before the first start, run `<base directory for this skill>/scripts/kitty-profile <scratch>/tui-test.toml`, and start every app with `run --config <scratch>/tui-test.toml --profile kitty`. Without the profile the terminal reports a black background, and an app that picks its theme from the terminal draws the wrong one. Where `python3` is missing or the script finds no kitty config, start without the two options and state in the report that screenshots use tui-test's default palette.
- **Look** — text first (`text`), `cells` where colour or style matters, and a picture only where layout must be seen: `screenshot <scratch>/<name>.png`, then Read it before you describe it. Where the PNG fails with "could not render glyphs" (most emoji, and any cell of more than one code point: `❤️` (U+2764 U+FE0F), a ZWJ join, a keycap, a combining accent), take `<scratch>/<name>.svg`, give its absolute path to the user, and describe the screen from `text` and `cells`: Read shows an SVG as XML, and a viewer draws it in its own fonts, so it proves no glyph shape or width. Judge emoji widths as "How far the screen is true" says.
- **Hidden characters** — where an app moves over blank cells with a hard tab (Bubble Tea v2 does on a redraw), `text`, `cells` and the text matchers (`expect`, `find`, `click`) hold a TAB in the first skipped cell. Where an exact match fails on such a TAB, add `--whitespace normalize`; it also joins rows, so confirm with `find text --json` that the match lies on one row. To click such a label, use `click text` with that option: `mouse click --on-text` has none. A Bash tool result, `text --json` included, drops the private-use characters U+E000-U+F8FF (powerline and most Nerd Font icons) that `text` holds, so an icon that looks missing is no proof. To see the lines that hold either, run `text | grep -nP '[\x{E000}-\x{F8FF}\t]' | cat -A`: a TAB shows as `^I`.
- **Keys** — before the first key, read `<base directory for this skill>/../../references/keys.md` and follow it for every key. The `../..` is the plugin-root layout: `tui-kitty` and `tui-live` read the same file.
- **Wheel** — `mouse scroll` sends every notch at cell 0 0, also after `mouse move`, so an app that scrolls the pane under the pointer scrolls the pane at the top-left, or none. To scroll over cell X Y (0-based, as `mouse click` takes them), write one SGR report per notch with X+1 and Y+1 in it: one notch down over cell 10 5 is `<tt> --session <session> write $'\e[<65;11;6M'`, and `64` in place of `65` is up. Where one such report changes nothing in `text`, report the wheel as not testable here. The top-level `scroll` sends the app nothing: it moves tui-test's own history view, which `text`, the text matchers and screenshots then read and where mouse input fails, so run `scroll bottom` right after it.

## Start the app

Read `<base directory for this skill>/../../references/start-tui.md` and follow it. The start command line is:

```bash
<tt> --writable <scratch> [--writable <dir>]... [--network] --session <session> run [--config <scratch>/tui-test.toml --profile kitty] --cols <cols> --rows <rows> --cwd <dir> [--env <name>=<value>]... -- <start command>
```

`<cols>` and `<rows>` are the contract's size, else 120 and 40. The sandbox hides `/tmp`, where `<scratch>` usually is: `--writable <scratch>` keeps the app built there, its fakes and its scratch copies in sight.

Give as `--env` each variable the contract names, and no other but these two: an XDG one or `TMUX_TMPDIR` under `<scratch>` where two apps must not share it, and beside a fake `HOME` the four XDG ones under it: `XDG_CONFIG_HOME=<fake home>/.config`, `XDG_DATA_HOME=<fake home>/.local/share`, `XDG_STATE_HOME=<fake home>/.local/state`, `XDG_CACHE_HOME=<fake home>/.cache`. A desktop variable (`DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `DBUS_SESSION_BUS_ADDRESS`, `KITTY_*`) lets the app open windows on the user's screen or type into their terminals, `SSH_AUTH_SOCK` lets it sign with their keys, and `CLAUDE_CODE_MESSAGING_SOCKET` lets it message this session: give one, the contract's included, only where the task needs it, with the agreement "The user's desktop" asks for. From your shell the app gets only `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_*` and `PATH`; tui-test adds `SHELL` and `PWD`. The wrapper sets `TERM=xterm-256color`, `COLORTERM=truecolor`, and `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`, `XDG_RUNTIME_DIR` and `TMUX_TMPDIR` to its own directories, which every app of this Claude session shares, subagents' too. Under the sandbox `HOME` is the wrapper's own directory unless you give `--env HOME=<dir>`, an absolute path in a `--writable` directory, `/run/user` is hidden, and a directory the app shares with a host process needs `--writable` too.

## Record each feature

For each feature you build or change that has a TUI, record it working before you report the feature as done, unless the user said not to. Read `<base directory for this skill>/references/record.md` and follow it.

## How far the screen is true

Measured against real kitty: text where the app sends no hard tab, colours and styles, the cursor, and the bytes of every key in every keyboard mode match, and screenshots in the kitty profile agree in about 99.8% of cells. These do not match, so for a finding about them, tell the user to type `/tui-dev:tui-kitty`, or `/tui-dev:tui-live` where the app needs the network or the user's sign-in: the width of emoji sequences, a flag (2 cells in both, but tui-test draws its two letters), kitty's glyph shapes, images in the kitty graphics protocol, and an app's branch on the terminal's name or pixel size (tui-test does not report itself as kitty). tui-test measures each code point of an emoji alone: `❤️` (U+2764 U+FE0F) takes 1 cell here and 2 in kitty, `👍🏽` (U+1F44D U+1F3FD) 4 and 2, `👨‍👩‍👧` (U+1F468 U+200D U+1F469 U+200D U+1F467) 6 and 2. The cells right of such a sequence move with it, so judge the alignment of that row only in kitty.

`expect text` reads the screen from its own call on, every 50 ms, so for a state that goes away by itself (a toast, a spinner, a loading skeleton), send the action and its `expect` in one Bash call. An mp4, gif or apng samples the screen once per 1/fps (30 fps unless `--fps` says otherwise), and a state can last less than 50 ms: where the expect misses one, read `<base directory for this skill>/references/record.md`, section "Check a short state", and follow it.

## Done

Done when every flow the task named was driven and its checks are reported, each recording is delivered or its failure reported, and every session you opened is closed. Report what you drove, the size, the keys that had no effect, the path of each screenshot and recording, and each limit in this skill and its references that bears on a finding.
