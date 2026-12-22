---
name: web-perf
description: "Measure how fast a web page loads: chrome-devtools traces under throttling, and a Lighthouse performance score."
user-invocable: true
disable-model-invocation: true
argument-hint: "[page] [--compare <git-ref>]"
---

**Measure page load.** Scope: $ARGUMENTS

With no page, ask the user which page to measure. With `--compare <git-ref>`, measure that ref first, then the working tree, and report both.

## 1. Check the tools

Run `command -v chrome-devtools lighthouse`. Where it does not print a path for both, read `<base directory for this skill>/../../references/troubleshooting.md` and follow it. The `../..` is the plugin-root layout: `web-drive` and `web-doctor` read the same file. Where `lighthouse` stays missing, measure the traces only, and report that the score was skipped.

Make `<scratch>` as `<session scratchpad>/web-perf`, or `${TMPDIR:-/tmp}/web-perf-${CLAUDE_SESSION_ID}` where the session has no scratchpad, and print it. Traces and reports go there.

## 2. Serve a production build

Measure a production build, never the dev server: a dev server sends unbundled, unminified code. Take the build command and the command that serves the build from the project's run docs. Where they name no build or no way to serve it, stop and tell the user which is missing. Run the build and wait for it to exit. Then read `<base directory for this skill>/../../references/start-app.md` and follow it, with the serve command as the start command. `<url>` is the `<url>` that file prints, with the page from the scope appended.

For `--compare`, build the ref in its own worktree (`git worktree add --detach <scratch>/base <git-ref>`, as the ref may be checked out elsewhere), after the setup the project's docs name for a fresh checkout. Serve one build at a time, take each `<url>` from its own start, and put `base-` in front of the file names of the ref's runs.

## 3. Trace

```bash
CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1 chrome-devtools start --sessionId=${CLAUDE_SESSION_ID} --headless --isolated --performanceCrux=false
chrome-devtools navigate_page 1 --sessionId=${CLAUDE_SESSION_ID} --url <url>
chrome-devtools emulate 1 --sessionId=${CLAUDE_SESSION_ID} --cpuThrottlingRate 4 --networkConditions "Fast 4G"
chrome-devtools performance_start_trace 1 --sessionId=${CLAUDE_SESSION_ID} --reload true --autoStop true --ignoreCache true --filePath <scratch>/trace-<n>.json.gz
```

`--sessionId` gives this session a daemon and browser of its own. Pass it on every `chrome-devtools` call: one without it starts or uses the daemon that all sessions share. `--performanceCrux=false` keeps the page URLs on this machine. `emulate` replaces all its settings on each call: set the CPU and the network in one call. Run the trace 5 times, `<n>` from 1 to 5, repeating only the `performance_start_trace` line. For each run, keep LCP, CLS and the insights the trace names. Read the insight with the largest saving with `chrome-devtools performance_analyze_insight 1 <insight set id> <insight name> --sessionId=${CLAUDE_SESSION_ID}`, both as the trace names them (`NAVIGATION_0 RenderBlocking`).

## 4. Trace an interaction

A load trace measures LCP and CLS; INP needs an interaction. Take the interaction the user names, else the main action of the page (a button that loads or changes data). Run `chrome-devtools take_snapshot 1 --sessionId=${CLAUDE_SESSION_ID}` to find the `uid` of each element it needs, then:

```bash
chrome-devtools performance_start_trace 1 --sessionId=${CLAUDE_SESSION_ID} --reload false --autoStop false
chrome-devtools click 1 <uid> --sessionId=${CLAUDE_SESSION_ID}
chrome-devtools performance_stop_trace 1 --sessionId=${CLAUDE_SESSION_ID} --filePath <scratch>/interaction-<n>.json.gz
```

Use `fill 1 <uid> <text> --sessionId=${CLAUDE_SESSION_ID}` first where the action needs input. Reload the page between runs with `navigate_page 1 --sessionId=${CLAUDE_SESSION_ID} --type reload --ignoreCache true`, then take a new snapshot: a reload makes the old `uid`s invalid. Run it 5 times, `<n>` from 1 to 5, and keep INP and the `INPBreakdown` insight.

## 5. Score

```bash
lighthouse <url> --only-categories=performance --chrome-flags="--headless=new" --output=json --output-path=<scratch>/lighthouse-<n>.json --quiet
```

Run it 3 times, `<n>` from 1 to 3, and keep the median of the score, LCP, TBT and CLS.

## 6. Report and clean up

Run `chrome-devtools stop --sessionId=${CLAUDE_SESSION_ID}`, stop each server you started with `TaskStop`, and for `--compare` run `git worktree remove --force <scratch>/base`.

Report two tables, because Lighthouse simulates its throttling while the trace applies real throttling: the trace medians (LCP, CLS, and INP of the interaction) and the Lighthouse medians (score, LCP, TBT, CLS), each with a before and after column for `--compare`. Add the top insights. State that the numbers come from throttling on this machine, that they compare only with runs on this machine, and that every load trace and Lighthouse run measured a cold load.

Done when both tables are reported, or a skipped part and the reason for it are reported, and nothing you started is still running.
