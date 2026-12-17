# Send keys and check each one

How `tui-drive`, `tui-kitty` and `tui-live` send keys. All three skills read this file.

Send every key through the command form of the skill that sent you here, which reaches the app alone. An input injector (`xdotool`, `wtype`, `ydotool`) types into the window that has the focus, which can be this session or the terminal of another agent: run one only where the user agrees once you named that risk.

## Name the key

A key is a named key or one character, after any modifiers joined with `+`: `Alt+Space`, `Ctrl+C`, `Shift+Tab`, `Super+Z`, `Escape`, `PageDown`, `F5`, `a`. Names are case-insensitive. The modifiers are Ctrl, Alt, Shift, Super, Meta and Hyper. The tui-dev wrapper refuses any other name, because tui-test types an unknown name as text. Type text with `type "<text>"`, not with keys.

The terminal encodes each key for the keyboard mode the app asked for: legacy (Alt+Space is ESC then SPACE), or the kitty keyboard protocol (CSI u).

Send one chord per call where its effect matters. Between two Escapes, wait for the first one's effect: two quick ones read as Alt+Escape.

## Check its effect

1. **State the effect first:** a text that must appear or go, or a cell (`cells X Y W H`) that must change.
2. **Send the key, then check:** `expect text "<text>" --timeout 3000`, or with `--not` for a text that must go.
3. **Where only "something changes" is known**, take a control sample before the key: `text`, wait 1 s, `text` again. Where the two differ, the screen moves on its own (a spinner, a clock, a stream): check a named region with `cells`, or report "cannot decide". Where they are the same, send the key, wait 1 s, and compare: the same screen means no visible effect.
4. **A key with no effect is a finding.** Report it with the mode the app asked for; resend it once at most.

## In kitty

`tui-kitty` and `tui-live` send keys through kitty's remote control, in the command form their skill gives. These kitty commands stand in for the tui-test ones above: `key press` is `send-key <key>`; `type` is `send-text --stdin` with the text on stdin (`printf '%s' '<text>' | <kitty command> send-text --stdin`), which sends it as it is; `text` is `get-text`; `expect text` is `get-text` once a second until the text shows (with `--not`, until it goes) or the timeout ends; `cells` is a compare of the region in two `get-text --ansi` dumps. `send-key` drops Shift on letters: send a capital letter as `type`.

## Keys no terminal of this plugin can test

- A key the window manager or a global hotkey takes never reaches the app's terminal. Report it as not testable here.
- In the user's own kitty, its `map` lines act on a key before the app sees it. No route shows that: the headless terminal is not kitty, the kitty of `tui-kitty` starts with its maps cleared, and `send-key` hands a key to the app past kitty's maps. A key the user's kitty maps is tested for the app only; in the `tui-live` window, the user can press it.
