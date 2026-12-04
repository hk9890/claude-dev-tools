# Troubleshooting

How to fix a web-dev tool that failed. `web-drive`, `web-perf` and `web-doctor` read this file. Read the section of the failure, fix what you can, and tell the user what you changed and what they must do. From `web-doctor`, only report the fix: change nothing.

## A command is not found

Ask the user before you install or upgrade a tool: name its package from the table and the command below, and run the command only after they agree.

| Command | Package |
| --- | --- |
| `playwright-cli` | `@playwright/cli` |
| `chrome-devtools-mcp`, `chrome-devtools` | `chrome-devtools-mcp` |
| `lighthouse` | `lighthouse` |

- Where `~/.config/mise/config.toml` exists, add `"npm:<package>" = "latest"` under its `[tools]` table and run `mise install`.
- Else run `npm install -g <package>`.

After the install, run `command -v <command>` again. Where it still finds nothing, the Claude process started before the install and its `PATH` lacks the new directory: tell the user to restart Claude.

## playwright-cli names no agent skill

Where `playwright-cli --help` names no `Agent skill:` file, or the file it names does not exist, the installed playwright-cli is old or broken. Upgrade or reinstall `@playwright/cli` as [A command is not found](#a-command-is-not-found) says.

## playwright-cli has no browser or no video

- `--browser=chrome` uses the system Google Chrome. `playwright-cli install-browser chrome --dry-run` names its location as `<system>`, which is `/opt/google/chrome/chrome` on Linux and `/Applications/Google Chrome.app` on macOS. Where that path does not exist, give the user `playwright-cli install-browser chrome` to run: it asks for sudo.
- An empty or missing video file means the ffmpeg build of playwright-cli is not installed. Ask the user before you install it, and after they agree run `playwright-cli install-browser ffmpeg`.

## The chrome-devtools MCP tools are missing

The web-dev plugin bundles the server, so its tools are named `mcp__plugin_web-dev_chrome-devtools__<tool>`. Where no such tool is in your tools or in the deferred tools, the server did not start.

1. Where `command -v chrome-devtools-mcp` finds nothing, install it as [A command is not found](#a-command-is-not-found) says. Where `chrome-devtools-mcp --version` is below 1.14.0, upgrade it the same way: the server needs 1.14.0 or later for `--autoConnect`, `--backgroundNewPages` and the screencast tools.
2. Ask the user to reconnect the server in `/mcp`. Where it still does not connect, tell the user to restart Claude.

## The chrome-devtools MCP cannot reach Chrome

An error such as `Could not find DevToolsActivePort`, or a refused connection, on the first call means that the user's Chrome does not run, or runs without remote debugging.

1. Ask the user to start Chrome 144 or later, open `chrome://inspect/#remote-debugging`, and turn remote debugging on. Where Chrome asks whether to allow the connection, they allow it.
2. When they confirm, call `list_pages`. Where it lists the tabs, go on with the task.

## Two chrome-devtools servers

A tool named `mcp__chrome-devtools__<tool>` comes from a second chrome-devtools server in the user's own MCP config, and both drive the same Chrome. Tell the user that the two servers conflict, and give them the fix: `claude mcp remove chrome-devtools -s user`, or removal of the server from the MCP config file that holds it, then a restart of Claude. Run the command only when the user agrees.

## Claude in Chrome is on

A tool named `mcp__claude-in-chrome__<tool>` competes with the chrome-devtools MCP for the user's Chrome. Tell the user that the two conflict, and give them the fix: set `env.CLAUDE_CODE_ENABLE_CFC` to `"0"` in `~/.claude/settings.json`, then restart Claude. Change the file only when the user agrees.
