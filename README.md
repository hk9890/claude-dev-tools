# claude-dev-tools

A plugin marketplace for [Claude Code](https://claude.ai/code). Each plugin is a self-contained unit — skills, agents, mods, themes, or output styles — that extends Claude Code's capabilities in a specific domain.

## Plugins

| Plugin | Description |
|---|---|
| [`tasks`](plugins/tasks/) | Work a taskmgr tracker from Claude Code — `tasks-core` hands the model taskmgr's own guide, and four typed skills cover the jobs you repeat: `tasks-start`, `tasks-groom`, `tasks-handover`, `tasks-park`. `/tasks-board` draws the tracker in a pane without a model turn (needs Claude Code 2.1.287+). |
| [`project-review`](plugins/project-review/) | Adversarial audits that return a prioritized action list — `project-review-change` (with `--fix` it also applies its settled fixes), `project-review-codebase` (read-only) and `project-review-docs` (it applies the fixes you approve, and records each placement, size or gap finding you decline as a decision, on your yes) — and `project-review-session`, a retrospective on one coding session. |
| [`project-execute`](plugins/project-execute/) | Run a project's own documented flows from its docs — `project-exec-testing`, `project-exec-releasing`, `project-exec-monitoring`, `project-exec-reviewing`, `project-exec-running`, and `project-explain`; `project-exec-init` writes the doc set those flows are read from, or with `private` sets up a private one for a repo you cannot commit to. |
| [`challenge`](plugins/challenge/) | Project-agnostic adversarial passes — `grill` (stress-test a plan), `kiss` (cut accidental complexity), `are-you-sure` (re-check finished work), `what-do-you-mean` (re-pitch a message that did not land). |
| [`github-releases`](plugins/github-releases/) | Language-agnostic GitHub release workflow with quality gates, semver, and release notes. |
| [`catppuccin-themes`](plugins/catppuccin-themes/) | Catppuccin color themes for Claude Code: Latte, Frappe, Macchiato, Mocha. |
| [`keep-awake-linux`](plugins/keep-awake-linux/) | A mod that blocks Linux system sleep while Claude Code works, releasing on idle or session exit — `/keep-awake-info` shows in a live pane which Claude sessions block sleep. Needs Claude Code 2.1.287+. |
| [`project-auto-work`](plugins/project-auto-work/) | Unattended audits — `test-tests` (mutation-based test-suite strength) and `test-app` (exploratory app testing). With a taskmgr store they file what they find, and `test-tests` opens PRs for settled survivors it can prove fixed. Linux with a systemd user manager only: every suite run and application start runs under a memory limit and a time limit. |
| [`instruction-writing`](plugins/instruction-writing/) | Standards for the artifacts a harness reads — `writing-project-docs` (the canonical doc set) and `writing-skills` (skill authoring) — and `writing-prove-change`, an A/B test of a change to them with tasks from past sessions. |
| [`plain-english-output-style`](plugins/plain-english-output-style/) | An output style that puts Claude Code's replies in ASD-STE100 Simplified Technical English: answer before acting, agree or disagree explicitly, no filler. |
| [`worktree-flow`](plugins/worktree-flow/) | A mod that steers Claude from `git worktree add` in the session's repository to the `EnterWorktree` tool, plus `worktree-ship` (worktree to reviewed PR), `worktree-review` (the review of a PR: the project's rules, then the code, with the fixes pushed) and `worktree-merge` (merge, then remove the worktree and branches, and close the issues it resolved). Needs Claude Code 2.1.287+. |
| [`revier`](plugins/revier/) | Reach the other projects on this machine through the [revier](https://github.com/hk9890/revier) CLI: list projects and their agents, read a project's source, prompt another agent, and see recent use. A mod blocks most commands that open, raise or close a window. Needs Claude Code 2.1.287+. |
| [`werft`](plugins/werft/) | Disposable test VMs on a libvirt host through the [werft](https://github.com/hk9890/werft) CLI. The `werft` skill leases a VM, uses it through werft, its desktop included, and releases it. A mod approves the guide's forms of the werft commands, `werft run` and the desktop commands on any lease included, of port forwards, scp copies and tar pipes into any live lease, not only this session's, and a Read of a screenshot of a live lease, without a permission prompt, in the default permission mode too. It releases the session's leases when the session ends. Needs Claude Code 2.1.290+ and a werft with `werft run`. |
| [`web-dev`](plugins/web-dev/) | Web apps in a browser — the `web-drive` skill starts a web app the way the project documents it, uses it in a headless [playwright-cli](https://github.com/microsoft/playwright-cli) browser no one sees, or in your own Chrome through a bundled chrome-devtools MCP server when the app needs your sign-in, and records a video of each feature working; `/web-dev:web-perf` measures page load with chrome-devtools traces and Lighthouse; `/web-dev:web-doctor` checks the setup and reports what is missing; and a mod denies the playwright-cli, Playwright Test, chrome-devtools and Lighthouse commands and the URL openers (xdg-open and its kin) that would open a browser window on your screen, the playwright-cli commands that attach to a browser that already runs, the playwright-cli commands that close the browsers of other sessions or name no session, and the chrome-devtools network lists that would overflow the tool result. Needs Claude Code 2.1.287+, playwright-cli and `chrome-devtools-mcp`; your Chrome needs remote debugging on, and `web-perf` needs `lighthouse` for the score. |
| [`tui-dev`](plugins/tui-dev/) | Terminal UIs in a headless, sandboxed terminal through [tui-test](https://github.com/microsoft/tui-test) — the `tui-drive` skill starts a TUI the way the project documents it, drives it with keys, reads its screen as text and cells, takes screenshots in your kitty colours and font, and records each feature working; `/tui-dev:tui-kitty` screenshots a TUI in your real kitty inside a throwaway container; `/tui-dev:tui-live` runs a TUI in a kitty window of its own on your screen, in your own environment, and drives it while you watch; and a mod lets `tui-drive` load without a permission prompt. Linux only. Needs Claude Code 2.1.287+, tui-test and bubblewrap, and python3 for screenshots in your kitty colours; `tui-kitty` also needs podman or docker and kitty 0.49+ from the kitty installer; `tui-live` needs kitty 0.49+ and a desktop session. |
| [`go-dev`](plugins/go-dev/) | One set of tools and techniques for every Go project — mise-pinned tools, one `mise run quality` gate, goimports, golangci-lint v2, depguard import rules, `integration`/`live` test tiers with `-race`, CI that runs the gate, a separate govulncheck workflow, GoReleaser for binaries. `go-standard` holds the model to it on a tooling edit; `/go-dev:go-setup` checks a project and writes the missing parts from templates. Needs mise. |
| [`ts-dev`](plugins/ts-dev/) | One set of tools and techniques for every Bun and TypeScript project — a mise-pinned Bun, one `bun run ci` gate, strict tsconfig, typed ESLint, dependency-cruiser import rules, `bun test` layer tests, `bun build`, CI that runs the gate, a separate `bun audit` workflow. `ts-standard` holds the model to it on a tooling edit; `/ts-dev:ts-setup` checks a project and writes the missing parts from templates. Needs mise. |
| [`status-line`](plugins/status-line/) | A mod that draws a two-row status line under the prompt, in Catppuccin Mocha with Nerd Font icons: host, GitHub user, folder and branch on row 1, with the branch bold red when the default branch has changes, then the first 8 characters of the session id; model and effort, context, prompt cache, session cost, weekly usage and the turn timer on row 2, with meters for context and usage. The GitHub user, the folder, the branch and usage are links. Usage shows the first limit that an executable `${CLAUDE_CONFIG_DIR:-~/.claude}/scripts/usage-limits` prints, which the mod runs each minute: JSON `{"stale": bool, "limits": [{"kind", "used", "limit", "used_pct"}]}`, a `spend` limit as `$used/$limit`, any other as `used_pct`, and `?` when `stale`; without the script, the weekly percent of Claude Code. Each row fits itself to the terminal width. It replaces a `statusLine` command's output and the status-line rows of other mods. Needs Claude Code 2.1.347+ and a Nerd Font. |
| [`performance`](plugins/performance/) | Performance work on any program, held to three rules — `/performance:performance-work` makes the model name the operation you wait for, list what the slow code provided and test it on the final build, and report no gain that the runs do not show. |

## Installation

Inside Claude Code, add the marketplace and install plugins from it:

```
/plugin marketplace add hk9890/claude-dev-tools
/plugin install <plugin-name>@claude-dev-tools
```

## Usage

Most plugins ship skills. Run one by typing its name — most start only that way; a few also load on their own when you describe the task:

```
/grill
/project-review-docs
```

## Contributing

[AGENTS.md](AGENTS.md) routes every kind of task to the doc that owns it, and [docs/OVERVIEW.md](docs/OVERVIEW.md) is the repo map.

## License

[MIT](LICENSE) © Hans Kohlreiter
