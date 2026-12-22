# Troubleshooting

How to fix a web-dev tool that failed. `web-drive`, `web-perf` and `web-doctor` read this file. Read the section of the failure, fix what you can, and tell the user what you changed and what they must do. Before you install or upgrade a tool, or change a config file of the user, ask the user: name the command or the change, and act only after they agree. Where they decline, report the missing tool and skip the part of the task that needs it. From `web-doctor`, only report the fix: change nothing.

## A command is not found

Install or upgrade the tool after the user agrees, as the intro says. From `web-doctor`, only report the fix.

| Command | Package |
| --- | --- |
| `playwright-cli` | `@playwright/cli` |
| `chrome-devtools-mcp`, `chrome-devtools` | `chrome-devtools-mcp` |
| `lighthouse` | `lighthouse` |

- **A new install** — where `~/.config/mise/config.toml` exists, add `"npm:<package>" = "latest"` under its `[tools]` table and run `mise install`. Else run `npm install -g <package>`.
- **An upgrade or reinstall** — use the manager that owns the path `command -v <command>` prints: where the path holds `/mise/`, run `mise upgrade npm:<package>`; else run `npm install -g <package>@latest`.

Then check again what sent you here: `command -v <command>` for a new install, or the version or file check of the section you came from. After a new install of `@playwright/cli`, also run `playwright-guide.sh` as [the next section](#playwright-cli-names-no-agent-skill) says, to load the guide. Where `command -v` still finds nothing, the Claude process started before the install and its `PATH` lacks the new directory: tell the user to restart Claude.

## playwright-cli names no agent skill

Where `playwright-cli --help` names no `Agent skill:` file, or the file it names does not exist, the installed playwright-cli is old or broken. After the user agrees, upgrade or reinstall `@playwright/cli` as [A command is not found](#a-command-is-not-found) says, then run `bash <plugin root>/skills/web-drive/scripts/playwright-guide.sh` again to load the guide. `<plugin root>` is the parent of this file's directory.

## playwright-cli has no browser or no video

- `--browser=chrome` uses the system Google Chrome. `playwright-cli install-browser chrome --dry-run` names its location as `<system>`, which is `/opt/google/chrome/chrome` on Linux and `/Applications/Google Chrome.app` on macOS. Where that path does not exist, give the user `playwright-cli install-browser chrome` to run: it asks for sudo.
- An empty or missing video file means the ffmpeg build of playwright-cli is not installed. After the user agrees, run `playwright-cli install-browser ffmpeg`.

## The chrome-devtools MCP tools are missing

The web-dev plugin bundles the server, so its tools are named `mcp__plugin_web-dev_chrome-devtools__<tool>`. Where no such tool is in your tools or in the deferred tools, the server did not start.

1. Where `command -v chrome-devtools-mcp` finds nothing, install it after the user agrees, as [A command is not found](#a-command-is-not-found) says. Where `chrome-devtools-mcp --version` is below 1.14.0, upgrade it the same way, after the user agrees: the server needs 1.14.0 or later for `--autoConnect`, `--backgroundNewPages` and the screencast tools.
2. Ask the user to reconnect the server in `/mcp`. Where it still does not connect, tell the user to restart Claude.

## The chrome-devtools MCP cannot reach Chrome

An error such as `Could not find DevToolsActivePort`, or a refused connection, on the first call means that the user's Chrome does not run, or runs without remote debugging. `timed out after 60000ms waiting for the browser connection to be established` means the same, or that Chrome shows an `Allow remote debugging?` dialog that waits for the user. Each retry waits 60 s again, so go to step 1 after the first one, and call no chrome-devtools tool until the user confirms.

1. Ask the user to start Chrome 144 or later, open `chrome://inspect/#remote-debugging`, and turn remote debugging on. Where Chrome asks whether to allow the connection, they allow it.
2. When they confirm, call `list_pages`. Where it lists the tabs, go on with the task.

## Two chrome-devtools servers

A tool named `mcp__chrome-devtools__<tool>` comes from a second chrome-devtools server in the user's own MCP config, and both drive the same Chrome. Tell the user that the two servers conflict, and give them the fix: `claude mcp remove chrome-devtools -s user`, or removal of the server from the MCP config file that holds it, then a restart of Claude. Run the command only when the user agrees.

## Claude in Chrome is on

A tool named `mcp__claude-in-chrome__<tool>` competes with the chrome-devtools MCP for the user's Chrome. Tell the user that the two conflict, and give them the fix: set `env.CLAUDE_CODE_ENABLE_CFC` to `"0"` in `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json`, then restart Claude. Change the file only when the user agrees.
