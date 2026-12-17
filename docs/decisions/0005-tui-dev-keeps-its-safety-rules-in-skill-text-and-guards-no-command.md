# 0005: tui-dev keeps its safety rules in skill text and guards no command

The sandbox of `tui-drive` and the container of `tui-kitty` keep an app off the user's desktop,
`tui-live` drives only a kitty of its own, and each skill states the risk of going past that. An
agent that loaded no tui-dev skill meets only the user's permission mode.

Rejected: a hook that asks before or denies a risky command, because it reads the command as text in
every session: it stops harmless work, and misses what `sh -c` runs.
Rejected: a tab in the user's own kitty for `/tui-dev:tui-live`, because kitty's remote control acts
on the whole kitty and cannot be held to one tab.
Replaces 0004: its hook asked about commands that reach nothing, such as `kitty +runpy`.
