---
name: project-review-docs
description: "Audit of a project's docs for gaps, misplaced content, contradictions, dead links, and whether agents can and do actually use them; judges the docs as documents, and never checks the docs against the code; reports fixes, applies the ones the user approves, and records each placement, size or gap finding the user declines as a decision."
user-invocable: true
disable-model-invocation: true
argument-hint: "[low|medium|high|ultra] [path]"
---

Documentation audit. Launch the review workflow — do **not** review the docs inline. The
workflow returns a structured report; relay it, then apply what the user approves.

## Run the workflow

1. Parse `$ARGUMENTS` as `[low|medium|high|ultra] [path]`. Both are optional.
   A leading `low` | `medium` | `high` | `ultra` token is the **level** (default
   `medium`). Everything left is **what to review**.
   Most invocations pass only a level.

   Unlike the other reviewers, what-to-review here must resolve to a **path** —
   `manifest.py` takes a directory, not a free-form description. Default: the repo root.
   If the argument is a description rather than a path, resolve it to a directory or
   fall back to the root. A request for the private docs or the private layout resolves to the folder whose
   `AGENTS.md` the main checkout's `CLAUDE.local.md` imports (`@<checkout>/<folder>/AGENTS.md`),
   also from a worktree: the main checkout is the parent of
   `git rev-parse --path-format=absolute --git-common-dir`. Where no import names a
   folder, say the checkout has no private docs, and stop.

2. Load the standard. `SKILL_DIR` is the **base directory for this skill**, given at the top
   of this file when the skill loads. It is absolute and install-correct — build every path
   below from it.

   The standard this review measures against is **not** in this plugin: the ownership
   contracts and the authoring rules belong to `instruction-writing:writing-project-docs`.
   Call the Skill tool with `instruction-writing:writing-project-docs` now, even where it
   loaded earlier in this session; where the call answers that the skill is already loaded,
   use that earlier load. `STANDARD_BASE` is the "Base directory for this skill" line of
   that load. `STANDARD_FILES` is each file that load names as the standard, each relative
   path joined as given to `STANDARD_BASE`. Take every path from the load; never guess a directory and never search the
   filesystem for the plugin: a sibling plugin's install directory is not derivable from
   this one's, and a guess selects a stale cached version. If the skill is not installed,
   stop and say so — `project-review` declares it as a dependency, so a missing one means
   a broken install, not an optional extra. Where the load names no file as the standard,
   stop and say the installed `instruction-writing` is older than this skill: update it.

   Done when you hold `SKILL_DIR` and `STANDARD_BASE`, and `STANDARD_FILES` holds every file
   the load names as the standard, each an absolute path.

3. Prepare the run — check the prerequisite, then mint a per-run scratch dir. The workflow
   writes its history extracts and session labels to that dir under deterministic names, so
   two concurrent reviews sharing one directory would read each other's labels. Keep the
   path `mktemp` prints: shell state does not survive between commands, so a value you only
   assign is gone by the time you need it in step 4.

   Run each command as its own Bash call: a worktree-isolated session refuses a compound
   command it cannot verify.

   ```bash
   command -v python3
   ```
   ```bash
   ls <each STANDARD_FILES path, quoted>
   ```
   ```bash
   mktemp -d "<session-tmp>/docreview-XXXXXX"
   ```

   `<session-tmp>` is your scratchpad directory, or `${TMPDIR:-/tmp}` where the session has none: under
   `permissions.blockWritesOutsideWorkingDirectories` the history agent's Write calls cannot
   reach `/tmp`.

   Substitute the step-2 `STANDARD_FILES` paths literally — the workflow hands them to agents
   that never load the skill, so a path that does not resolve here dead-ends there.

   Where `command -v` prints nothing, `python3` is missing: stop and fall back to a manual
   read. Where `ls` fails, a file of the standard is missing: stop, because the
   instruction-writing install is broken and the agents would review against fewer rules.
   Where `mktemp` fails, do not launch the workflow: without a scratch dir it falls back to
   the shared `/tmp/docreview-scratch`, where concurrent runs read each other's labels; fall
   back to the manual read below.

   Done when `mktemp` has printed the scratch path.

4. Invoke the **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/review-docs.js`
   - `args`: `{ "repoRoot": "<the step-1 path, made absolute>", "manifest": "<SKILL_DIR>/../../libexec/manifest.py", "scriptsDir": "<SKILL_DIR>/scripts", "standardFiles": [<each STANDARD_FILES path, as a JSON string>], "level": "<the step-1 level>", "scratchDir": "<the absolute path printed above>" }`
   - `manifest.py` sits at the plugin root, so the `../..` climb is correct:
     `project-review-change` runs it too.
   - `level` rungs. Every rung runs the same stages: the docs are packed into a few
     batches, and each batch agent reads its docs and the standard once, then judges them
     (`docs/CODING.md` judged as by an agent that arrives wanting to code). The decision
     records under `docs/decisions/` go to one more agent, which judges them as a set. A rung changes the
     model, the effort, and the history sample; the agents and their turns are the same at every rung:
     `low` = sonnet read-review, history over ~15 sessions reports coverage only;
     `medium` = opus at medium effort, history over ~40 sessions;
     `high` = opus at high effort, history over ~100 sessions;
     `ultra` = opus at xhigh effort, history over ~100 sessions.
     No stage checks the docs against the code, so a doc that has drifted from the code
     without contradicting another doc is not caught. The report states this.
   - The history phase reads this repository's past Claude Code sessions and asks whether
     the doc each route points at was actually opened, and opened *before* the work. It
     writes only to the scratch dir. Findings need at least 3 comparable session segments, and a
     segment is dropped when the `AGENTS.md` route it ran under has since been reworded —
     that segment is evidence about the old route, not the current one. Those dropped
     segments are still summarised per old wording and reported as superseded-route
     evidence: it never affects a finding or the verdict, but "agents ignored this doc
     under its previous wording" is what shows a rewrite was warranted. A repo with no
     sessions skips the phase: no evidence is a gap in the audit, never a finding about
     the docs.
   - The read-review reads the live working tree, so it audits your uncommitted doc edits,
     not `HEAD`.

5. Relay the report. The workflow returns `{ report: { verdict, headline, findings[], … }, sizes, growth_base, raw, … }`,
   under `result` in its task output file — surface `.report`, and do not re-derive it beyond the search for answers below.
   `raw.not_reviewed` names any file no review agent reported back on; when it is
   non-empty, say which files went unreviewed, whatever the report says. Show `sizes` as a table:
   each file the standard gives a size limit, its bytes now and on `growth_base.date` (`bytes_then`,
   null where git holds no size from then), its limit, and its bytes after the cuts the findings
   propose, an estimate; name each file still over its limit after those cuts. Each finding is tagged `settled`
   or `open` — read `<SKILL_DIR>/../../references/decision-split.md`
   for what those mean and how to relay them (the plugin-root layout applies, so
   `../..` is correct here). For a "did you really check X?" follow-up, read the
   docs X is about in full now, or for a history finding its entries in `raw.history`, and
   answer from them, never from the report alone, and never
   from `grep`/link-checks; for a new audit, give the user
   `/project-review:project-review-docs` to type.

   Report a failed run as a failure. There are two ways to come back without a
   usable report, and both end the same way — say the audit did not complete, and
   improvise nothing:
   - `{ error: … }` and no `report` — relay the error **verbatim**. An error
     carrying `got` means an argument was wrong before any agent was spawned, and
     `got.keys` lists the arguments that actually arrived — surface it, since that
     is what shows a misspelled key.
   - a null or absent `report` with no `error` — the synthesis stage died. Say so
     and offer to re-run; `raw.read_findings` holds one flat list of every review
     agent's findings, unmerged and each naming its own file, so relay it only as
     raw material, never as the report. List each entry with `covered_by` apart, as
     covered by its decision and not verified, because the synthesis stage that checks that claim did not run.

   On either path, stop: steps 6 and 7 do not run.

   Before you put an open finding to the user, look for its answer in the standard, the code,
   the git history (`git log -S '<text>'`, and the description of the PR a commit came in) and
   this repository's old sessions, in that order. This prints the sessions' index and writes
   the user's messages, each with the `file` of its transcript, to `prompts-*.json`:

   ```bash
   python3 "<SKILL_DIR>/scripts/history.py" prompts "<the step-1 path>" --out "<the scratch path>/sessions" --max-chars 4000
   ```

   Only those messages are the user's words: a transcript also holds tool results and the
   findings of earlier audits.

   Where a source shows the answer, the finding is settled: move it to the settled batch with
   the source (`file:line`, commit, PR or session). So:
   - where a doc contradicts itself, another doc or the code, and a source shows that the
     present behavior is intended, or where it contradicts a decision record that the code
     follows, the fix corrects the doc;
   - where a decision record lacks its reason, the fix is the reason a source holds. Derive
     none yourself: a weak reason that no source improves stays as it is, and is no question.

   Ask the user, under **Needs you**, only the following, the last three whatever a source shows:
   - a finding no source answers with certainty, and for which you have no recommendation
     you stand behind;
   - a decision record that gives no reason, where no source holds one: ask whether it can go;
   - a real choice: security, data sent out, legal, product behavior, a public interface;
   - a change to what a decision record decides, its deletion, or a conflict between two records;
   - the move of a personal file.

   Every other open finding is **Done on "go"**. Relay both lists as
   `<SKILL_DIR>/../../references/decision-split.md` says. "The docs audit" is what was reviewed.

   Done when each finding moved to the settled batch names its source, each open finding names
   the sources searched or the choice that makes it the user's, the size table is shown and
   each file still over its limit after the cuts is named, every open item has been put to the
   user, and the settled batch has been named.

6. Apply what the user approved. After the user's reply, call the Skill tool with
   `instruction-writing:writing-project-docs`, even where it loaded earlier in this session,
   and make the fixes in the docs under the step-1 path, and in each other file a fix
   names, such as a source comment or `.gitignore`: the settled batch and each
   **Done on "go"** item, each except where the user stopped it, and the option the user
   picked for each **Needs you** item. Where the reply does not show whether it takes an
   item, ask. For the private docs, write only under the step-1 path: report each fix that
   names a file of the repository as not applied, because the user cannot commit there.

   Done when every fix the user approved is made.

7. Record what the user declined. Skip this step where the step-1 path holds no `AGENTS.md`:
   a decision line there routes nowhere, so say that the declined items come back in the
   next audit. Take each declined item: an item, settled or open, about where content
   sits, how much of it a doc holds, or a gap, that step 6 did not apply. Show the line it gets among the
   decisions of `docs/DOCUMENTING.md` under the step-1 path: the file, the content that
   stays or what stays undocumented, and why it stays. The why is the reason the user gave,
   else the tradeoff of the option the user picked; where neither exists, ask for it. It
   states why the content stays, never what the audit said. Ask a yes or no for each line.
   Where the file is missing, or `AGENTS.md` does not route to it, say in the same question
   that a yes also creates the file, or the route. Write each "yes" line among the file's
   decisions. The step-6 load names a folder of worked examples, one for each file of the
   set; take it under `STANDARD_BASE`. Where the file is missing, create it in the form of
   that folder's example of `docs/DOCUMENTING.md`, with the lines among its decisions.
   Where `AGENTS.md` does not route to it, add the route in the form that folder's example
   of `AGENTS.md` gives its `docs/DOCUMENTING.md` route, in place of a route for the same
   use case to `instruction-writing:writing-project-docs`. Where the folder holds no such
   example, stop and say the `instruction-writing` install is broken. Each other item that step 6
   did not apply gets no line, because no decision settles it: say that it comes back in the
   next audit.

   Done when each line the user said yes to is in that file, and `AGENTS.md` routes to the
   file wherever a line was written. With no yes, the step is done with nothing written.

If `python3` is missing, `mktemp` fails, or the workflow cannot launch, read every doc in full by
hand against every file in `STANDARD_FILES`: what belongs in each file, how a doc set must be
written, and the rules binding any document an agent reads. State that the workflow did not
run, and never report "docs look good" from mechanical checks alone.

## Rubric

The standard is authored in `instruction-writing:writing-project-docs` and only applied
here: the canonical doc set and each file's ownership contract, the authoring rules, the
ways a doc set fails, the bar each suggested fix must clear, the rules binding any document
an agent reads, and a worked example of each file.

`references/project-doc-review-guidelines.md` describes what this review does — its
stages, its severity bar, and the read-only contract each stage runs under. It is
maintainer documentation for changing the workflow, not an input to it: the bars it
describes are inlined in `workflows/review-docs.js`, which is what the agents actually
read.

## Not covered

Codebase consistency, layout, and architecture — including test code →
`project-review-codebase`; whether one change obeys the rules these docs state →
`project-review-change`, which reads them as a standard rather than auditing them;
empirical test-suite strength →
`/project-auto-work:test-tests` (needs the separate `project-auto-work` plugin); a retrospective on one coding session →
`project-review-session`. Challenging a single design decision
interactively → `/challenge:kiss` (needs the separate `challenge` plugin). **Writing or fixing the docs** — the file set,
where a piece of content belongs, the worked examples →
`instruction-writing:writing-project-docs`; this skill audits what is there, and writes only
what the user approves in steps 6 and 7.
