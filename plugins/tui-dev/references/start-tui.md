# Start the TUI

How `tui-drive`, `tui-kitty` and `tui-live` start a project's terminal app. All three skills read this file.

1. **Find the launch contract.** Its parts:
   - the build command, where the app is built;
   - the start command;
   - the environment the app needs: config and state directories pointed at scratch copies, flags that skip a sign-in, an agent check or a network connection, and fake programs that must come first on `PATH`;
   - the sign-in, where the app keeps it in the OS keyring, which the starts of `tui-drive` and `tui-kitty` do not reach, with the sandbox or without it: the app's switch that keeps the keyring out, and a static test credential in a file that the user prepares outside the sandbox with that switch set, and that step 3 copies into a directory the app writes. Every other host-side call of the app against the prepared file sets the switch too, or the app can move the secret into the keyring. The secret stays in that file and its copy: out of the start's environment options, typed keys and recordings;
   - the text that shows the app is ready; where it shows before the app has loaded, also the loading text (a loading bar) drawn in the same frame, which must be gone first;
   - the terminal size, where the layout depends on it;
   - keys and actions never to send;
   - the directories the app writes, the network it needs, and the sandbox level: no sandbox only where the user agrees, and only where the docs say why (the app opens terminals of its own, or must reach the user's session) or bubblewrap does not run here.

   Take it from the first of these that states it: the project's run docs (a `docs/RUNNING.md`, or the route in `AGENTS.md` or `CLAUDE.md`), a project skill that runs the TUI, or the skill that sent you here. From a project doc or skill that drives the TUI with its own tool (tmux, a PTY script, another terminal runtime), take the app's facts only, and drive it with this plugin's tools.

   Never take a start command from `package.json`, a Makefile, a task runner or a lockfile. Where no source states the start command or the ready text, stop: tell the user which parts are missing and ask.
2. **Build it.** Run the contract's build, with its output in `<scratch>` where the build lets you choose (`go build -buildvcs=false -o <scratch>/bin/<app>`), and wait for it to exit. Under the sandbox the checkout is read-only, so a build that must write into it runs before the start, outside it.
3. **Make the writable directories.** Create each directory the app writes under `<scratch>` (a store, a config copy, a fake home), and fill it as the contract says. Each one is bound read-write on the start, in the form the start line of the skill that sent you here gives: under the sandbox a write to any other path fails, often with no message on the screen, or goes to a copy that the host never sees (`/tmp`, and the default `HOME` and XDG directories).
4. **Start it and wait.** The skill that sent you here names the start command line. Wait for the ready text with `expect text "<ready text>" --timeout <ms>`: 30000, or the contract's first-start time. Where the contract names a loading text, then wait for it to go with `expect text "<loading text>" --not --timeout <ms>`, with the same timeout. An app that exits, prints an error, is not ready in time, or still shows the loading text did not start: report its screen (`text --full`), close the session, and stop.
