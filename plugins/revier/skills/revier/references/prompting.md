# Prompting another agent

1. Run `revier agent --help`. It is the authority for the `<agent>` address, the statuses, and what `prompt` refuses.
2. Find the agent with `revier list --json <name>`, where `<name>` is the project's name.
   - No `.home`, and there is no agent or the user asked for a new one: `revier open <name>` opens or raises the workspace and takes the focus, so give the command to the user and stop here.
   - `.home` is set, and there is no agent or the user asked for a new one: add one, and use the address the command prints as `<agent>`:

     ```bash
     revier agent new --no-focus -p <name>
     ```

     The focus stays where it is. On kitty, a workspace window that does not hold the keyboard shows the new tab, so tell the user that the project has a new agent tab. The address names an agent once the harness in the tab has started: run `revier agent wait <agent> --until idle --timeout 30`. It ends in one of three ways:
     - It prints `idle`: go to step 4.
     - It exits 2 on the timeout: the agent is there and is not idle, so run `revier list --json <name>` again and continue with step 3.
     - It fails with another error: the harness has not started, so run the `wait` again. After one minute of that error, report the message of revier to the user and stop here.
   - The agent the user means has no `.target`, or agents are listed but none has one: report that revier cannot reach it from here, and stop here.
   - Several agents with a `.target`: pick by `.state.activity`, and use its address as `<agent>`. Ask the user when the activity does not decide it.
3. Read its `.state.status`. An `idle` agent takes a prompt. `prompt` refuses an agent at `attention` and one at `unknown`. For `attention`, follow "An agent at attention". The state of one at `unknown` cannot be read: report that to the user. For a `running` one, wait first and read the status the wait prints:

   ```bash
   revier agent wait <agent> --until stopped --timeout <seconds>
   ```

   Keep `--timeout` below the timeout of the Bash call that runs it, or the call dies before `wait` can exit. On a timeout `wait` prints no status and exits 2: the agent still runs, so run the `wait` again or report that it runs.
4. Send one self-contained line, because the agent has nothing of this conversation:

   ```bash
   revier agent prompt <agent> -- '<text>'
   ```

   Send it once. On a non-zero exit, report the message of revier as it is and stop here: the text may already be in the composer of the agent, and a second send types it again. A warning that the agent stayed idle means revier did not see the turn start, and the text may sit in the composer. Report it and stop here too: step 5 would read that `idle` as a finished turn.
5. Where the user hands the work to the agent and asks for no answer back, report the address of the agent and stop here: it goes on alone. Else wait for the turn with the command from step 3. `idle` means the turn is done. `attention` means the agent now waits for its user: follow "An agent at attention". On exit 2 the turn still runs, and the prompt is delivered, so repeat only the `wait`.
6. Read the answer of the agent, and give it to the user:

   ```bash
   revier agent read <agent>
   ```

   revier refuses with "the agent's last message cannot be read" for the agent of a link, for a harness other than Claude Code, and for an agent that has said nothing. Then read its panel, and for the agent of a link or of another harness read it at once:

   ```bash
   revier agent read <agent> --screen --lines <n>
   ```

   The screen is the text of the panel, with the composer and the status line of the harness in it. Raise `--lines` until the output holds the start of the answer.

## An agent at attention

An agent at `attention` shows a dialog, often a permission question, so the answer belongs to its user. Report the agent and its status to the user, and stop here: steps 4 to 6 need an agent that is past its dialog.

## Resume a session

To bring back a Claude Code conversation in a new agent tab, as a `kind:park` task asks, take its session `<id>`, its `<project>`, and its start `<dir>` where it names one. The step needs revier 0.28.0 or later, for `agent wait --json`: on an older one, tell the user to update revier and stop here. `find`, `test`, `jq` and `claude agents` are outside the tools this skill runs without a prompt, so steps 1 to 3 ask the user for permission. Step 3 needs `jq` and the `claude` CLI: where `command -v` prints nothing for one, report that the live check cannot run, name the tool, and stop here.

0. Where `<id>` equals `$CLAUDE_CODE_SESSION_ID`, the conversation is this one and it already runs: report that and stop here.
1. The transcript: `find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -maxdepth 2 -name '<id>.jsonl'`. Where it prints nothing, the result is "conversation gone": report it and stop here.
2. The directory, where `<dir>` is given: `test -d "<dir>"`. Where it fails, the result is "directory gone": report it and stop here.
3. The conversation is not live. A live conversation resumed a second time runs twice, so both checks must run, and the command must exit 0 and print nothing. A non-zero exit means a check did not run: report its error and stop here.

   ```bash
   set -o pipefail; revier list --json | jq -r --arg id <id> '.[] | .project.name as $n | .agents[]? | select(.state.session == $id) | "\($n):\(.target):\(.panel)"' \
     && claude agents --json | jq -r --arg id <id> '.[] | select(.sessionId == $id) | "\(.name) in \(.cwd)"'
   ```

   The default `claude agents --json` lists the live sessions, the set this check needs. Where the command prints a line, report it as the agent that holds the conversation and stop here.
4. `revier list --json <project>` has `.home`. Where it has none, give the user `revier open <project>` and stop here.
5. Resume it, with `--no-focus` directly after `agent new`, and keep stdout, the `<agent>` address, apart from stderr:

   ```bash
   revier agent new --no-focus -p <project> --resume <id> [--dir "<dir>"]
   ```

6. A stderr line with "was not resumed" or "has written no transcript" is a failed resume, also with exit 0: the tab holds an empty agent. Report the line, tell the user to close that tab, because a hook of this plugin refuses `agent close`, and stop here. On another non-zero exit, report the message of revier and stop here.
7. Confirm the conversation with `revier agent wait <agent> --until idle --timeout 30 --json`. It ends in one of these ways:
   - It prints `idle` with a `.session` equal to `<id>`: the resume holds. Report the address.
   - It prints `idle` with an empty `.session`: revier has not matched the agent yet, so run the `wait` again, for up to one minute. After one minute, report the address and that revier has not matched the session: a failed resume. Stop here.
   - It prints `idle` with another `.session`: the resume failed. Report both ids and the address, tell the user to close that tab as in step 6, and stop here.
   - It prints `attention` or `unknown`, or exits 2 with the agent at one of them in `revier list --json <project>`: the tab can show a dialog of the harness, such as a trust question for the directory. Read it with `revier agent read <agent> --screen`, ask the user to answer it in that tab, then run the `wait` again.
   - It exits 2 with the agent at `running`: the harness still loads the conversation, so run the `wait` again.
   - It fails with another error, or exits 2 while `revier list --json <project>` shows no agent at that address: the harness has not started, so run the `wait` again. After one minute of that error, report the message of revier and stop here.
