# The user's Chrome

The chrome-devtools MCP tools, `mcp__plugin_web-dev_chrome-devtools__<tool>`, drive the Chrome the user works in, with their tabs and their sign-ins. Where they are deferred tools, load the ones you need with ToolSearch `select:<name>,<name>`.

The user is at this browser while you work. Treat each tab you did not open as theirs:

- **Your own tab** — open it with `new_page` and its `url`: it opens in the background. Keep the `pageId` it returns, and pass it on every call. Omit `isolatedContext`: an isolated context has none of the user's sign-ins.
- **Their tabs** — act in a tab you did not open only where the user names it: find its `pageId` with `list_pages`.
- **Focus** — keep the user's tab in front: pass `bringToFront: true` to `select_page` only when the user asks for it.
- **Check each page** — after each navigation and each action that loads data, call `list_console_messages` and `list_network_requests`. An error or a failed request is a finding: report it, even where the flow goes on.
- **Elements** — find the `uid` of an element with `take_snapshot`, and take a new snapshot after the page renders again.
- **Video** — record a feature in your tab by the user's-Chrome steps of `<base directory for this skill>/references/record.md`. Use only the MCP tools for it: your headless browser is closed.
- **Close** — when the task is done, close each tab you opened with `close_page`, and only those.
