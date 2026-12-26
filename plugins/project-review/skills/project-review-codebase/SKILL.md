---
name: project-review-codebase
description: "Read-only review of production and test code across four dimensions (consistency, structure, architecture, and conformance to the rules the project wrote down) via a multi-agent workflow that dedupes findings across dimensions and writes a standalone Markdown report with Mermaid diagrams; reports fixes, never edits."
user-invocable: true
disable-model-invocation: true
argument-hint: "[low|medium|high|ultra] [what-to-review]"
---

Read-only codebase review across four dimensions — consistency, structure,
architecture, and rules. Launch the review workflow — do **not** review inline. The
workflow returns a structured report plus a Markdown artifact; relay the report and
write the artifact to a temp file.

The rules dimension is the codebase-wide half of `project-review-change`: both run the
same procedure, `rules-conformance.md` (step 3 builds its path), one over a change and one
over the whole tree.

Test code is a subject here, not a backdrop: the dimensions cover test conventions and
setup idioms, test-support layout and misplaced tests, and whether each module's failure
modes are actually exercised.

## Run the workflow

1. Parse `$ARGUMENTS` as `[low|medium|high|ultra] [what-to-review]`. Both are optional.
   A leading `low` | `medium` | `high` | `ultra` token is the **level** (default
   `medium`). Everything left is **what to review** — a
   free-form description ("naming across the service layer") or a path. Default: the
   whole codebase.

2. `SKILL_DIR` is the **base directory for this skill**, given at the top of this file when
   the skill loads. It is absolute and install-correct — build every path below from it.

3. Invoke the **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/review-codebase.js`
   - `args`: `{ "repoRoot": "<absolute repo root, or the step-1 path made absolute>", "scope": "<the step-1 what-to-review, or empty>", "vocabFile": "<SKILL_DIR>/references/design-vocabulary.md", "rulesFile": "<SKILL_DIR>/../../references/rules-conformance.md", "level": "<the step-1 level>" }`
   - `rulesFile` sits at the **plugin root**, so the `../..` climb is correct — the
     procedure is shared with `project-review-change`. Omitting the argument drops the
     rules dimension and the run covers three dimensions instead of four.
   - The workflow fans out one adversarial read-only agent per dimension
     (consistency, structure, architecture, rules), then a synthesis stage dedupes and
     reconciles findings across dimensions. `low` runs the same four dimensions on
     sonnet rather than opus — same coverage, lower cost. `medium` runs opus
     dimensions at medium effort; `high` raises them to high effort. Synthesis runs
     on opus at high effort at every level. `ultra` raises the dimensions to xhigh
     effort and adds an adversarial refutation gate every finding must pass before it is reported.

4. Relay the report. The workflow returns
   `{ report: { verdict, dimension_verdicts, headline, findings[], recommended_actions[], architecture_candidates[], report_markdown, … }, raw, … }`,
   under `result` in its task output file — surface `.report` including the prioritised
   `recommended_actions`, and do not re-derive or re-label it. Each action is tagged `settled` or `open` — read
   `<SKILL_DIR>/../../references/decision-split.md` for what
   those mean and how to relay them (the plugin-root layout applies, so `../..`
   is correct here). When `architecture_candidates` is non-empty, list
   the candidates **numbered from 1 in array order** with their title, strength and
   dependency category; that number is how the user selects one, so the relay keeps it
   for each candidate, apart from the numbers of the open items. For a "did you
   really check X?" follow-up, check X in the repository now and answer from that,
   never from the report alone; for a new review, give the user
   `/project-review:project-review-codebase` to type.

5. Write the artifact. If the workflow returned `{ error: … }` instead of a report
   there is no `report_markdown`: say the review did not complete, relay the error
   **verbatim**, and **stop here** — do not write a file and do not improvise
   findings. Distinguish the three cases rather than guessing: an error carrying
   `got` means the run never started because an argument was wrong, and `got.keys`
   lists the arguments that actually arrived — surface it, since that is what shows
   a misspelled key. An error carrying `raw` means dimension reviews completed and the
   synthesis agent died: after the error, relay the findings of each entry in
   `raw.dimensions` as not synthesized (no dedupe, no final check), and name each
   dimension of the run that has no entry there. An error with neither means the agents
   ran and every dimension failed. Otherwise
   `report.report_markdown` is the whole review as a standalone Markdown document
   with Mermaid diagrams. Write it **verbatim** — never summarised, reformatted, or
   truncated — to a fresh temp file, then print the path:

   ```bash
   printf '%s\n' "<session-tmp>/codebase-review-$(date +%Y%m%d-%H%M%S).md"
   ```

   `<session-tmp>` is your scratchpad directory, or `${TMPDIR:-/tmp}` where the session has none: under
   `permissions.blockWritesOutsideWorkingDirectories` the Write tool cannot reach `/tmp`.

   That prints the path — pass the printed value to the Write tool literally. Do
   not assign it to a shell variable and reference it later: each Bash call gets a
   fresh shell, so the variable would be empty by the time you used it. The scratchpad
   keeps this clear of the review's read-only contract: **never** write
   it into the user's repository unless they ask for it there.

   Then surface it in one line, e.g.
   `Full report with diagrams: <session-tmp>/codebase-review-20260724-101500.md`
   — and note what they can do with it:
   - **Decide on it** — follow
     `<SKILL_DIR>/../../references/decision-split.md` over the open
     actions plus any
     `architecture_candidates`. "the codebase review" is what was reviewed. Done when
     every open item has been put to the user and the settled batch has been named.
   - **Keep it** — if they want it in the repo, they say where and you copy it.
     Do not pick a location or copy it unprompted.

If the Workflow tool is unavailable or the workflow cannot launch, run the dimension
procedures inline yourself. Consistency, structure and architecture are embedded in
`workflows/review-codebase.js`, along with the artifact format; the rules procedure is
the `rulesFile` from step 3, and the workflow's `rulesProcedure()` carries the
adjustments that turn it from a change review into a tree review. Read all of them from
there, produce the same Markdown file, and state that the workflow did not run.

## Not covered

One change rather than the whole tree — a branch, a pull request, the working tree →
`project-review-change`, which runs this skill's rules procedure over a diff and also
catches the duties a change created and did not discharge. Documentation accuracy and
staleness → `project-review-docs`; empirical test-suite
strength — mutation kill rate, flakiness, unit-test isolation, which lines the tests
actually execute → `/project-auto-work:test-tests` for the user to type (needs the
separate `project-auto-work` plugin), which proves what this skill can only read; pure
formatting → linters; a retrospective on one coding session →
`/project-review:project-review-session`. Challenging a single design decision
interactively is `/challenge:kiss` for the user to type (needs the separate `challenge`
plugin) — the architecture dimension here is its audit-mode counterpart, not a replacement.

**Implementing a candidate is not part of this skill.** Deepening candidates are
proposals; the review never edits. If the user picks some ("implement 2 and 4"),
that is ordinary follow-up work in the conversation — do it then, not as part of
the review.
