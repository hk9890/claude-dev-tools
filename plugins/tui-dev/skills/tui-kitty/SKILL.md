---
name: tui-kitty
description: "Screenshot a terminal UI in the user's own kitty, with their font and theme, inside a throwaway container on a virtual display."
user-invocable: true
disable-model-invocation: true
argument-hint: "[screen-or-flow-to-show]"
---

**Show the TUI in real kitty.** Screen: $ARGUMENTS

With no argument, ask the user which screen or flow to show. This route is for what the headless terminal of `tui-drive` cannot show: kitty's glyph shapes, emoji widths, kitty graphics images, and an app's branch on the terminal being kitty.

## 1. Check the tools

- **Platform** — on any OS but Linux (`uname -s`), stop and tell the user that tui-dev runs on Linux only.
- **Container engine** — `<engine>` is `podman`, or `docker` where podman is missing. With neither, stop and tell the user.
- **kitty** — resolve `command -v kitty` to its real path. `<kitty.app>` is the directory two levels above it, holding `bin/kitty` and `bin/kitten`: the kitty installer's bundle. Where kitty is missing, is older than 0.49.0 (`kitty --version`), or comes from a distro package with no such bundle, stop and tell the user why.
- **Scratch dir** — make `<scratch>` once, as `<session scratchpad>/tui-kitty`, or `${TMPDIR:-/tmp}/tui-kitty-${CLAUDE_SESSION_ID}`, with `<scratch>/out` in it, and print it.
- **kitty config** — copy the kitty config dir (`$KITTY_CONFIG_DIRECTORY`, else `~/.config/kitty`) with `cp -rL` to `<scratch>/kitty-conf`: the copy resolves its symlinks, which point outside the container.

## 2. Build the image once

`<tag>` is the first 12 characters of `cat <base directory for this skill>/assets/* | sha256sum`. Where `<engine> image inspect tui-dev-kitty:<tag>` fails, ask the user before the build: it downloads about 500 MB. Then run `<engine> build -t tui-dev-kitty:<tag> <base directory for this skill>/assets`.

## 3. Start the app in kitty

Read `<base directory for this skill>/../../references/start-tui.md` and follow it. The `../..` is the plugin-root layout: `tui-drive` reads the same file. Build a binary with no system library links where the build allows it (`CGO_ENABLED=0` for Go): the container is Debian.

The start command line is:

```bash
<engine> run --rm -d --name tui-dev-${CLAUDE_SESSION_ID} --network none --cap-drop ALL --security-opt no-new-privileges <user> -e HOME=/tmp/home -e COLS=<cols> -e ROWS=<rows> [-e <name>=<value>]... -v <kitty.app>:/kitty.app:ro -v <scratch>/kitty-conf:/conf:ro [-v ~/.local/share/fonts:/fonts:ro] -v <scratch>/out:/out [-v <dir>:<dir>:ro]... [-v <dir>:<dir>]... -w <dir> tui-dev-kitty:<tag> <start command>
```

- `<user>` is `--userns keep-id` for podman, `--user <uid>:<gid>` for docker, with the numbers `id -u` and `id -g` print.
- `<cols>` and `<rows>` are the contract's size, else 120 and 40.
- Write every value out, each mount source as an absolute path or with `~`, and add no flag the line does not show: the guard refuses a shell variable or substitution before the image, and any other flag.
- Mount read-only, at the same path, the app's directory and each directory its start command runs from: a language runtime, a virtual environment and its base interpreter. Mount read-write, at the same path, each directory the contract says the app writes.
- The container runs with no network. Where the contract says the app needs one, tell the user that this route cannot show it, and stop.

This step replaces step 4 of `start-tui.md`. Wait until `<engine> exec tui-dev-${CLAUDE_SESSION_ID} test -S /tmp/k.sock` passes, at most 30 s. Then wait until the ready text shows in `<engine> exec tui-dev-${CLAUDE_SESSION_ID} /kitty.app/bin/kitten @ --to unix:/tmp/k.sock get-text`, and after it, where the contract names a loading text, until it is gone there, each wait at most 30 s or the contract's first-start time. Where the container exits, the ready text does not show in time, or the loading text still shows after its wait: report `<scratch>/out/xvfb.log`, `<scratch>/out/kitty.log` where it exists, and the screen, remove the container, and stop.

## 4. Drive and capture

Every kitty command runs as `<engine> exec tui-dev-${CLAUDE_SESSION_ID} /kitty.app/bin/kitten @ --to unix:/tmp/k.sock <command>`. Write the container name out in each `<engine>` command: the guard refuses a name held in a shell variable.

- **Keys** — read `<base directory for this skill>/../../references/keys.md` and follow it for every key, with these kitty commands in place of its tui-test ones: `key press` is `send-key <key>`; `type` is `send-text --stdin` with the text on stdin (`printf '%s' '<text>' | <engine> exec -i ...`), which sends it as it is; `text` is `get-text`; `expect text` is `get-text` once a second until the text shows (with `--not`, until it goes) or the timeout ends; `cells` is a compare of the region in two `get-text --ansi` dumps. `send-key` drops Shift on letters: send a capital letter as `type`.
- **Screen** — `get-text --ansi --extent=screen --add-cursor > <scratch>/out/<name>.ansi`, read with `cat -v`.
- **Picture** — `screenshot /out/<name>.png`, then Read `<scratch>/out/<name>.png` before you describe it.

## 5. Clean up and report

Run `<engine> rm -f tui-dev-${CLAUDE_SESSION_ID}`. Done when each screen the user asked for is captured and Read, or its failure reported, and `<engine> ps -a --filter name=tui-dev-${CLAUDE_SESSION_ID}` lists nothing. Report what you showed, the size, each key with no effect, and the path of each picture.
