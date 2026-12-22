---
name: test-app
description: "Exploratory application testing: launches the application, actually uses it, and judges what happened against the project's own user-facing docs and monitoring data. With a taskmgr store, files its findings, questions and proposals there; writes no code and fixes nothing."
user-invocable: true
disable-model-invocation: true
argument-hint: "[low|medium|high|ultra] [focus-or-doc]"
---

Exploratory testing of the application itself — what `test-tests` does to a test suite, this
does to the running product. Launch the workflow; do **not** drive the app inline. The
workflow returns a structured report; relay it, save it to a file, and, where the project
has a taskmgr store, file its items there.

**This runs the application for real.** Every iteration launches it against whatever
environment it is configured for and uses it as a user would — creating, changing, deleting
and sending real data. Beyond a memory limit and a time limit the skill applies no safety
constraints and cannot: it has no way to know what the app reaches. Point it at an environment whose data you can afford to lose.

## Run the workflow

1. `SKILL_DIR` is the **base directory for this skill**, given at the top of this file when
   the skill loads. It is absolute and install-correct — build every path below from it.
   `<guard>` is `<SKILL_DIR>/../../libexec/bounded-run.py` (plugin-root layout: `../..` is
   correct). It runs each application start under a memory limit and a time limit, and
   needs Linux with a systemd user manager. Run `python3 "<guard>" probe`. Continue only
   where it prints `bounded-run: ok`. Else stop and relay the line it printed.

2. Parse `$ARGUMENTS` as `[low|medium|high|ultra] [focus-or-doc]`. Both are optional. A
   leading `low` | `medium` | `high` | `ultra` token is the **level**. Everything left is
   the **focus**, in one of three shapes:

   - **absent** — launch the application and exercise it broadly.
   - **an area** ("the export feature") — exercise that part of it.
   - **instructions, or a path to a doc** — do that specifically. A doc is both the scope
     and the yardstick: every claim in it becomes an expectation, and the app disagreeing
     with it is a finding.

   If no level token is given, ask with `AskUserQuestion` (header "Level"):
   - `low` — 2 iterations, documented happy paths only. The rung to pick when you are
     unsure what the environment can absorb.
   - `medium` (recommended) — 4 iterations, plus edge cases, interruption and unhappy paths.
   - `high` — 8 iterations, pushing hard: volume too, such as hundreds of new entries.
   - `ultra` — `high`, plus a repro-confirm pass that re-runs each finding in isolation
     and reports whether it happened again. The only rung that runs the app a second
     time to check itself, so each finding's repro changes the data a second time.

   The exact per-level dials live in the workflow's `DIALS` table.

3. State what is about to happen, in one line, naming the environment if the project's docs
   identify one: this will launch the application and use it for real, and data may be
   created, changed or deleted. Then create the scratch dir and echo it — shell state does
   not survive between commands, so a value you only assign is gone by the time step 4
   needs it. `<scratch>` in steps 4-6 is that printed absolute path, and the printed
   commit is `<audited-head>`. `<session-tmp>` is your scratchpad directory, or `${TMPDIR:-/tmp}` where the
   session has none: under `permissions.blockWritesOutsideWorkingDirectories` the file tools
   cannot write to `/tmp`.

   ```bash
   SCRATCH=$(mktemp -d "<session-tmp>/test-app-XXXXXX") && echo "$SCRATCH" || { echo "mktemp failed — stop; do not launch without a scratch dir"; return 1 2>/dev/null || exit 1; }
   git -C "<absolute path to the project>" rev-parse HEAD 2>/dev/null || echo none
   ```

4. Invoke the **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/test-app.js`
   - `args`: `{ "repoRoot": "<absolute path to the project>", "referencesDir": "<SKILL_DIR>/references", "guard": "<guard>", "focus": "<the step-2 focus, or empty>", "level": "<the step-2 level>", "scratchDir": "<scratch>" }`

   `referencesDir` must contain `break-it.md` — the workflow hands that path to every
   driver at `medium` and above, so moving or renaming the file silently removes the
   probing instincts from three of the four levels.

   The workflow reads the project's user-facing docs to build a launch contract, a
   monitoring contract and a flow inventory; then runs a serial loop where one agent uses
   the app and reports only what it saw, and a second agent reads that plus the monitoring
   data and decides what it means. It stops at the level's iteration ceiling, or early
   when no planned flow is left, after two iterations that turn up nothing new, or once the findings reach the cap the
   workflow's `FINDINGS_CAP` sets — whichever comes first. It aborts when the launch
   command fails before any iteration has launched, or when the agent that uses the
   app dies or cannot launch it in two iterations in a row. Once a cleanup agent cannot confirm the test's application stopped, no later
   iteration or confirm run starts. Every flow or finding left unchecked, every cleanup
   that failed, and every application start that ran outside the guard lands in
   `not_checked`.

   When the workflow has returned or failed, end an application that outlived its driver:
   `python3 "<guard>" stop-all --log "<scratch>/runs.jsonl"`. Done when it prints how many
   runs it stopped.

5. Relay the report. The workflow returns
   `{ report: { verdict, evidence_basis, headline, findings[], questions[], checked[], not_checked[], proposals[], stop_reason, report_markdown }, raw, … }`,
   under `result` in its task output file — surface `.report` in full, and do not
   re-derive or soften it. Report the `not_checked` list as prominently as the findings: a
   short findings list on a run that reached three flows is not a clean bill of health. When the returned object carries a non-null
   `build_drift`, lead with it — the run exercised more than one build, so its findings and
   its confirm results do not all describe the same software.

   Write `report.report_markdown` **verbatim** — never summarised, reformatted, or
   truncated — to `<scratch>/test-app-report.md` (outside the project) and state that path.
   For a "did you really check X?" follow-up, answer from the evidence in `raw` and `<scratch>`,
   never from the report alone, and say what it does not settle; for a new run, which
   changes real data again, give the user `/project-auto-work:test-app` to type.

6. **Triage.** Follow `<SKILL_DIR>/../../references/triage.md` (plugin-root layout:
   `../..` is correct) with `<tool>` = `test-app` and `<path>` = the project. It files
   every item and opens no PR. Done when its summary table has an outcome for every
   item; where that file skips the triage, when the items are relayed as it says; where
   a step stops the triage, when the reason it stopped is stated and the items are
   relayed as `decision-split.md` describes.

If `result` holds an object with `error` and no `report`, relay the error verbatim and do
not improvise findings. Without `raw`, state that the run did not happen. With `raw`, the
run went past recon: relay what `raw` holds as not synthesized. When the error carries
`got`, the run never started: surface `got.keys`, the arguments that arrived.

## The project supplies the technology knowledge

This skill knows nothing about any language, framework or project type, and must not learn
any. Two contracts come from the project's own documentation, discovered the way a user
would find them:

- **How to run it** — the start command, how to tell it is ready, how to stop it. This is a
  hard prerequisite. Undocumented, the run stops before launching anything and returns a
  `not-runnable` report naming exactly what to write down. There is no inference from
  manifests, no project-type guessing, no fallback. Where the start command detaches, the
  project documents a foreground form too: the guard ends every process that the start
  command leaves behind.
- **How to read its monitoring** — logs, metrics, traces, however this project exposes
  them. Optional. Without it the run still happens, but only surface behaviour is visible:
  the report is marked `surface-only` and says plainly that a failure swallowed into a log
  would not have been seen.

## Expectations come from the docs, never from the code

The agents judge the application against its user-facing documentation and against what a
reasonable user would expect — never against its source. An agent that has read the
implementation measures the app by what the code does, which is true of it by construction,
and stops being able to find a bug at all. The same reasoning excludes the test suite.

One exception: once a failure is already on the record — a crash the driver saw, a stack
trace in a captured log — the analyst may open a source file to explain *where* and *why*
it happened. The code can locate a failure; it can never be the reason something is called
correct.

## Verdicts

`solid` | `rough` | `broken` — earned by what was actually exercised — and `not-runnable`,
which is the abort report with its remediation. Every verdict carries an `evidence_basis`
of `monitoring-backed` or `surface-only`; on a surface-only run the headline says so, so
"nothing broke" is never read as more than "nothing visibly broke".

## Not covered

Reading-based review of the code → `/project-review:project-review-codebase` (needs the
separate `project-review` plugin). Proving the test suite detects bugs →
`/project-auto-work:test-tests`. Fixing what this finds → out of scope by design; the
triage files each item in taskmgr, and you decide what to do with it.
