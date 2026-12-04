---
name: web-doctor
description: "Check the web-dev setup: its tools, the bundled chrome-devtools MCP, the user's Chrome, and report what is missing."
user-invocable: true
disable-model-invocation: true
---

**Check the web-dev setup.** This is a check: change nothing, install nothing, start and stop nothing.

## 1. Run the checks

Run each check and keep its result: OK, or the problem with the output that shows it.

- **Tools** — `command -v playwright-cli chrome-devtools-mcp chrome-devtools lighthouse`, then `playwright-cli --version`, `chrome-devtools-mcp --version` and `lighthouse --version` for each one found. `chrome-devtools-mcp` must be 1.14.0 or later. `lighthouse` is needed only for the score of `/web-dev:web-perf`.
- **playwright-cli browser** — `playwright-cli install-browser chrome --dry-run`: the location it names must exist. Where it names `<system>`, take the path from the troubleshooting file below.
- **playwright-cli video** — `playwright-cli install-browser ffmpeg --dry-run` names an install location: that directory must exist.
- **Bundled MCP** — a tool named `mcp__plugin_web-dev_chrome-devtools__list_pages` is in your tools or in the deferred tools. A tool named `mcp__chrome-devtools__<tool>` is a second chrome-devtools server, from the user's own MCP config: report it.
- **Chrome with remote debugging** — Chrome writes `DevToolsActivePort` into its profile directory while remote debugging is on: `~/.config/google-chrome/DevToolsActivePort` on Linux, `~/Library/Application Support/Google/Chrome/DevToolsActivePort` on macOS. Where it exists and the bundled MCP is present, call `list_pages` and keep only the number of tabs: the titles and URLs are the user's. Tell the user first that Chrome can ask them to allow the connection.
- **Claude in Chrome off** — no tool named `mcp__claude-in-chrome__<tool>` is in your tools or in the deferred tools.

## 2. Report

Report one table: check, result, and for each problem the fix that `<base directory for this skill>/../../references/troubleshooting.md` gives. The `../..` is the plugin-root layout: `web-drive` and `web-perf` read the same file. Read that file only where a check failed, or a check needs a fact from it.

Done when every check above has a row.
