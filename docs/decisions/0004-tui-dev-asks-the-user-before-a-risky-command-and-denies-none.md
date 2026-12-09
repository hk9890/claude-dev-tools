# 0004: tui-dev asks the user before a risky command and denies none

A TUI bug can depend on the user's own kitty, sign-in, network and config, which no sandbox
reproduces. tui-dev offers its sandboxed routes first and the risky ones beside them, and each skill
states the risk of its route: the model is trusted to choose with care. The hook asks the user
before each command that can reach their kitty, screen, input, host or another Claude session, and
names the risk; it asks nothing for this session's tui-live kitty, which `/tui-dev:tui-live` starts.

Rejected: a hook that denies what reaches the user's kitty, input, host or another session, because
it stopped work the user wanted done.
Rejected: a tab in the user's own kitty for `/tui-dev:tui-live`, because kitty's remote control acts
on the whole kitty and cannot be held to one tab.
