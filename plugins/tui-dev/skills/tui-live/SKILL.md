---
name: tui-live
description: "Run a terminal UI in a kitty window on the user's screen, in their own environment, and drive it while they watch."
user-invocable: true
disable-model-invocation: true
argument-hint: "[screen-or-flow-to-show]"
---

**Run the TUI in a kitty window the user watches.** Screen: $ARGUMENTS

With no argument, ask the user which screen or flow to show. This route is for what needs the user's own machine: their kitty, config and fonts, their sign-in, keyring and network, and a run they watch live. For a sandboxed run the route is `tui-drive`, and for a picture in real kitty off the user's desktop `/tui-dev:tui-kitty`.

**The cost** — the app runs as the user, with no sandbox, in their own environment. It reads and writes their real config and data, signs in with their real credentials, acts on real services over their network, and gets this shell's environment: their display, session bus and SSH agent, and this Claude session's sockets. That is what the route shows, and what it can break. Send only the keys the task needs, and ask the user before a key that changes or deletes their data, sends something, or spends money.

## 1. Check the tools

- **Platform** — on any OS but Linux (`uname -s`), stop and tell the user that tui-dev runs on Linux only.
- **Desktop** — where neither `DISPLAY` nor `WAYLAND_DISPLAY` is set, or `XDG_RUNTIME_DIR` is not, stop and tell the user: the window needs their desktop session.
- **kitty** — where `kitty` is not on `PATH` or `kitty --version` is older than 0.49.0, stop and tell the user why.
- **Scratch dir** — make `<scratch>` once, as `<session scratchpad>/tui-live`, or `${TMPDIR:-/tmp}/tui-live-${CLAUDE_SESSION_ID}` where the session has no scratchpad, and print it. The log, screen dumps and pictures go there.
- **Socket** — run `mkdir -p -m 700 $XDG_RUNTIME_DIR/tui-live`. `<sock path>` is `$XDG_RUNTIME_DIR/tui-live/tui-live-${CLAUDE_SESSION_ID}.sock` with both values written out, and `<sock>` is `unix:<sock path>`; in a subagent, add `-` and a short word of your task after the id. Print both, and run `rm -f <sock path>` to clear one an earlier run left. The plugin's hook asks nothing for remote control of a socket of that name in that directory, and asks the user before any other: the user's own runtime directory keeps it private and under the 108-byte limit of a socket path.

## 2. Start the app in its own kitty

Read `<base directory for this skill>/../../references/start-tui.md`, and follow its steps 1 and 2: the launch contract and the build. The `../..` is the plugin-root layout: `tui-drive` and `tui-kitty` read the same file. Leave out the contract's scratch environment, its config and state copies, sign-in skip, keyring switch and test credential: the app runs in the user's own environment. Give it only the variables the task needs, such as a feature switch, and keep the contract's keys and actions never to send.

The start command line is:

```bash
kitty --detach --detached-log <scratch>/kitty.log --listen-on <sock> -o allow_remote_control=socket-only -o remember_window_size=no -o initial_window_width=<cols>c -o initial_window_height=<rows>c --title tui-live --directory <dir> [env <name>=<value>...] <start command>
```

- `<cols>` and `<rows>` are the contract's size, else 120 and 40, and only a request: a tiling or maximizing window manager sets its own. After the start, read the real size as `columns` and `lines` in `kitten @ --to <sock> ls`, and report that one. `<dir>` is the directory the contract starts the app from.
- The app is the window's only program, so the window closes when the app exits. Add no `--hold` and no shell around the app: either leaves a shell that takes the keys sent after the exit.
- Write every value out: the plugin's hook reads the socket name in the line, and puts any other kitty start to the user.

This step replaces steps 3 and 4 of `start-tui.md`. Wait until `test -S <sock path>` passes, at most 10 s. Then wait until the ready text shows in `kitten @ --to <sock> get-text`, and after it, where the contract names a loading text, until it is gone there, each wait at most the contract's first-start time where it names one, else 30 s. Where the socket does not show, the window has closed (`kitten @ --to <sock> ls` fails), the ready text does not show in time, or the loading text still shows after its wait: report `<scratch>/kitty.log` and the last screen you read, close the window as step 4 says, and stop.

## 3. Drive and capture

Every kitty command runs as `kitten @ --to <sock> <command>`.

- **Keys** — read `<base directory for this skill>/../../references/keys.md` and follow it for every key, with its kitty commands.
- **Screen** — `get-text --ansi --extent=screen --add-cursor > <scratch>/<name>.ansi`, read with `cat -v`.
- **Picture** — `screenshot <scratch>/<name>.png`, then Read `<scratch>/<name>.png` before you describe it. kitty draws a picture only of a window on the user's screen: where the screenshot fails, ask the user to bring the tui-live window to the front.
- **The user's hand** — the user watches and may type in the window. Where the screen changes in a way no key of yours explains, ask the user before the next key.

## 4. Close and report

Run `kitten @ --to <sock> close-window`. Done when each screen the user asked for is captured and Read, or its failure reported, and `<sock path>` is gone. Report what you showed, the size, each key with no effect, and the path of each picture.
