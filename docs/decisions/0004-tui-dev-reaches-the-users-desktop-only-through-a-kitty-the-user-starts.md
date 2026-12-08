# 0004: tui-dev reaches the user's desktop only through a kitty the user starts

A TUI bug can depend on the user's own kitty, sign-in and network, which no sandbox reproduces.
`/tui-dev:tui-live` runs the app as the user in a kitty of its own on their screen, and the
plugin's hook lets remote control reach only that kitty's socket: the user's own kitty holds this
session and the terminals of other agents. The hook denies what reaches the user's own kitty, their
input or another Claude session, and asks the user before the rest.

Rejected: a tab in the user's own kitty, because kitty's remote control acts on the whole kitty and
cannot be held to one tab. Rejected: a hook that denies every kitty start, display server and
container flag outside one run line, because it stopped work the user wanted done.
