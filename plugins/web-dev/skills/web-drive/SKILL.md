---
name: web-drive
description: "Use a web app in a browser, headless through playwright-cli or in the user's own Chrome through the chrome-devtools MCP, and record a video of each feature working."
when_to_use: "Use when a task needs to open, use or check a web page or web app in a browser, or to show the user a feature working. Triggers on 'test it in the browser', 'check it in my Chrome', 'record a demo'. Also loaded by name when a project's run docs or another skill send a web UI here. Not for page-load numbers (`/web-dev:web-perf`), a terminal UI (`tui-dev:tui-drive`), or an app with no UI (the built-in `run`)."
allowed-tools: Bash(bash "${CLAUDE_SKILL_DIR}/scripts/playwright-guide.sh"*)
---

# web-drive

Use the web app yourself, in one of two browsers:

- **Headless** — a playwright-cli browser that nobody sees. Use it where the app needs no sign-in, or where you can sign in by yourself.
- **The user's Chrome** — through the chrome-devtools MCP tools. Use it where the app needs the user's own sign-in, or where the user asks for their Chrome. Read `<base directory for this skill>/references/user-chrome.md` before the first call, and follow it.

Where the user did not ask for their Chrome, and the app's docs name a sign-in or a page shows a sign-in form, read `<base directory for this skill>/references/sign-in.md` and follow it: it picks the browser. Where a command or an MCP call fails because a tool is missing or cannot connect, read `<base directory for this skill>/../../references/troubleshooting.md` and follow it. The `../..` is the plugin-root layout: `web-perf` and `web-doctor` read the same file.

The guide of the installed playwright-cli comes next, then the rules of this session.

!`bash "${CLAUDE_SKILL_DIR}/scripts/playwright-guide.sh" 2>&1 || echo "STOP: the playwright-guide.sh script of web-drive failed, so the playwright-cli guide did not print. Give the user the error above."`

Read a file the guide links to from the `Guide directory:` path.

## Rules for this session

These rules win over the guide above, and over a project skill or doc that drives a browser: take only the app's facts from those (URLs, selectors, what to wait for), and keep these rules for the browser itself.

- **Session** — put `-s=<session>` on every `playwright-cli` call, where `<session>` is `claude-${CLAUDE_SESSION_ID}`. A subagent has its parent's session id: in a subagent, add `-` and a short word of your task to `<session>` and to `<scratch>`. For a second browser, add `-2`, `-3`. Sessions of all projects on this machine share one namespace. Write the command out in each call: in zsh, a command held in a variable does not split into words.
- **Scratch dir** — playwright-cli writes `.playwright-cli/` into the working directory and reads `.playwright/cli.config.json` from it. Make `<scratch>` once, as `<session scratchpad>/web-drive`, or `${TMPDIR:-/tmp}/web-drive-${CLAUDE_SESSION_ID}` where the session has no scratchpad, and print it. Start each call with `cd <scratch> && playwright-cli …`. Never run it from the repository.
- **Headless** — open with `--browser=chrome`. The user's Chrome is reached only through the chrome-devtools MCP tools: never `--headed`, `show`, `--extension`, `--cdp`, `--endpoint` or `xdg-open`. The guide's `show --annotate` does not apply here.
- **A closed browser** — while you drive the app headless, where a call answers that the browser `<session>` is not open, run `open --browser=chrome` again, send the route of `sign-in.md` again where you used one, `goto` the last URL, and go on.
- **Your browsers only** — never `close-all` or `kill-all`: they stop the browsers of other sessions too. Close yours with `close`.
- **Check each page** — after each navigation and each action that loads data, read the console errors and the network requests: `console error` and `requests` headless, `list_console_messages` and `list_network_requests` (with `resourceTypes: ["fetch", "xhr", "document"]` and a `pageSize` of at most 100, which web-dev requires; read each further page the result names) in the user's Chrome. An error or a failed request is a finding: report it, even where the flow goes on.
- **Snapshots** — read only the part you need, with `find <text>` or a read of the snapshot file, not the full tree. Keep the stderr of `snapshot` and `screenshot`: it holds the error where no file was written.
- **Code** — put code of more than one line in a file under `<scratch>` and run it with `run-code --filename=<file>`.
- **Wait for the page, not the network** — before the first input on a page, wait until an element the step needs is in the snapshot. Never wait for network idle: a dev server's live reload, a WebSocket or a stream keeps the network busy. Where the app streams its answer, it is settled when its busy indicator is gone and two snapshots a second apart are the same. Where the app runs in an iframe, aim each locator into that frame.
- **Playwright tests** — read a test script before you run it. web-dev refuses a test run that can open a window, and the refusal says how to run it.

## Start the app

Where the page is a file, given as a path or a `file://` URL, its `file://` URL is `<url>`: before `open`, write `{"allowUnrestrictedFileAccess": true}` to `<scratch>/.playwright/cli.config.json`, and `close` a browser this session already has open, since the key takes effect at `open`. Without it, playwright-cli answers `Access to "file:" protocol is blocked`. Delete that file when you are done with the file page: the key lets every later page of the session read the user's files. Else, where the user or the caller gave a URL, that is `<url>`. Else read `<base directory for this skill>/../../references/start-app.md` and follow it.

## Record each feature

For each feature you build or change that has a web UI, record a video of it working before you report the feature as done, unless the user said not to. Read `<base directory for this skill>/references/record.md` and follow it.

## Done

Done when every flow the task named was driven and its checks are reported, each video is delivered or its failure reported, your browser sessions are closed with `close`, each tab you opened in the user's Chrome is closed with `close_page`, and no other tab, and every server you started is stopped with `TaskStop` or kept because the user asked to keep it. Report what you drove, what you saw, the console errors and failed requests, the path of each video, and anything left running.
