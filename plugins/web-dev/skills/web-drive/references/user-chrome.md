# The user's Chrome

The chrome-devtools MCP tools, `mcp__plugin_web-dev_chrome-devtools__<tool>`, drive the Chrome the user works in, with their tabs and their sign-ins. Where they are deferred tools, load the ones you need with ToolSearch `select:<name>,<name>`. Use only tools with that prefix: a tool named `mcp__chrome-devtools__<tool>` is a second server for the same Chrome and no fallback. Where you see one, follow `Two chrome-devtools servers` in `<base directory for this skill>/../../references/troubleshooting.md`.

The user is at this browser while you work. Treat each tab you did not open as theirs:

- **Your own tab** — open it with `new_page` and its `url`: it opens in the background, and the result lists all tabs, yours marked `[selected]`. Send `new_page` alone, read your `pageId` from that line, and pass it on every call: a guessed id acts in a tab of the user. Where `new_page` fails and its error lists no tabs, your tab is closed again and the mark is on a tab of the user: call `new_page` again. Omit `isolatedContext`: an isolated context has none of the user's sign-ins.
- **Their tabs** — act in a tab you did not open only where the user names it: find its `pageId` with `list_pages`.
- **Focus** — keep the user's tab in front: pass `bringToFront: true` to `select_page` only when the user asks for it.
- **A sign-in or account form** — do each navigation and click yourself, up to a step that is the user's: a secret such as a password, a PIN or a code, a passkey, a phone confirmation, or a click that accepts terms, grants access, pays, or changes or deletes an account. Take a new snapshot, ask them to do and submit that one step in the tab, then go on.
- **Elements** — find the `uid` of an element with `take_snapshot`, and take a new snapshot after the page renders again.
- **Video** — record a feature in your tab by the user's-Chrome steps of `<base directory for this skill>/references/record.md`. Use only the MCP tools for it: your headless browser is closed.
