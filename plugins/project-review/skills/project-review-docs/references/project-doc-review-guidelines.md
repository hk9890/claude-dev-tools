# Review Process (maintainer reference)

What `project-review-docs` does, stage by stage, and where each bar the agents apply is
inlined. **Nothing loads this file.** The workflow carries its own prompts, so every bar
described here has an authoritative home in code — change the code, and keep this in step.

The standard the review measures against belongs to `instruction-writing:writing-project-docs`:
the canonical doc set and each file's ownership contract, the authoring rules and the ways a
doc set fails, and the rules that bind any document an agent reads. The skill names the files
that hold it; `SKILL.md` passes them to the workflow as `standardFiles`, and the review names
none of them itself.

## Why it is built this way

A green manifest — links resolve, nothing missing — is **necessary, not sufficient**. Only
reading each doc against the standard and its ownership contract catches the
accurate-but-misplaced section and the doc an agent cannot work from, and only past sessions
show whether a route is followed. Each stage exists because the ones before it cannot see
that class of defect.

Cost decides the shape as much as coverage does. Every agent turn re-sends the agent's whole
context, so an agent that gathers evidence one tool call at a time pays for everything it has
read once per call. An earlier build gave each doc its own opus agent with a brief to verify
every claim against the code: on a 45-doc repo those agents averaged 59 turns, and read-review
alone cost about $100 for a doc set of about 120k tokens. So every agent now reads a fixed file
list in one parallel batch and then judges, and a level buys model, effort, and history sample
size, never more turns.

The price is one class of defect. No stage opens the code, so a doc that has drifted from the
code without contradicting another doc goes uncaught, and the report says so. Checking claims
against the code needs either an agent grepping claim by claim, which is the cost above, or a
script deciding what counts as a claim, which is guessing.

## Stages

`workflows/review-docs.js`, in order. `meta.phases` names them; this is what they do.

1. **Manifest** — `libexec/manifest.py` at the plugin root emits the deterministic facts: files, present and
   missing canonical docs, the decision records (`docs/decisions/NNNN-*.md`) with each
   record's breaches of the shape its contract gives it and the facts of the tree (a number
   two records share, an entry that is no record, a replaced record that is still there;
   the workflow rejects a relayed manifest that lost one of them), line/word/byte
   counts, each sized file's limit and its bytes `GROWTH_DAYS` ago in git, link and anchor resolution, reachability from `AGENTS.md` (a link to `docs/decisions/`
   reaches its records), the `CLAUDE.md` invariant, hollow docs, location violations, injected
   tool-blocks, the personal files with each legacy name's move, and the route list. Scripts do facts; agents do judgment — nothing here
   judges belonging or accuracy.
2. **Read-review** — the docs are ordered (the steering files, then the use-case docs, then
   the rest by path) and packed into batches of up to `BATCH_BYTES` of doc text, so a 45-doc
   repo takes four or five agents. Each agent's first action is one parallel batch of Read
   calls over the standard and its docs, and it makes no other tool call. Every file gets a
   section in the prompt that sets the seat it is judged from:
   - *Use case*: a canonical topic doc that exists is judged as by an agent arriving to do
     that work rather than to audit a file — can it actually code from `CODING.md`? A use
     case whose doc is absent is not reviewed, because the standard makes topic docs
     optional and reports none missing but two. The exceptions: without the doc rule in
     `docs/REVIEWING.md` the rules review does not hold doc changes to the standard, and
     without the review step in `docs/CHANGE-WORKFLOW.md` no review runs to apply it. So
     `REVIEWING.md` is asked whether it has that rule, `CHANGE-WORKFLOW.md` whether it has
     that step, and synthesis reports either file missing as that part's missing home. A
     private layout gets none of this:
     its docs are a delta to a repository that may not follow the standard.
   - *The rest*: `README.md` and `CONTRIBUTING.md` serve humans, `AGENTS.md` is the router
     itself and is judged for trigger edges, and a non-standard doc is judged for
     canonical-topic placement. `CLAUDE.md` is excluded — the manifest checks its invariant
     mechanically and synthesis raises it. So are the personal files: a `CLAUDE.local.md`
     is the user's own, and synthesis raises the move of a legacy `.claude.local.md`.

   Every file is asked *belongs here?* of each unit of content against its ownership
   contract, and accurate-but-misplaced content is a belonging finding. In a file written
   for agents, each unit is also asked whether it only copies what the code already declares. Judged from
   the text alone, this catches a doc that describes the code, not one that repeats a recipe
   the tests show. In a file the standard gives a size limit, each unit is also asked
   whether it earns its reach: a unit only one feature, rare job or past finding needs moves
   to the code, a record or a narrower doc, or goes where a check may enforce it, which the
   maintainer confirms in the code at step 5 of `SKILL.md`. A file over its limit gets a size
   finding, and every finding estimates the bytes its fix cuts; `sizeTable` adds those up
   per file after synthesis, so the report shows each file's size now, then, and after the
   cuts. Accuracy is judged from the text: docs that contradict each other or
   themselves, and the unresolved links the manifest lists. Each agent returns the files it
   reviewed, and a file no agent lists is named in the log and the report.

   Where the repo has a `docs/DOCUMENTING.md`, every batch agent also reads it, and returns
   each finding its recorded decisions settle with `covered_by` quoting the decision, for
   synthesis to drop and name. A decision settles a gap, and a declined finding about
   where content sits or how much of it a file holds, where a decision names that file and
   that content as staying. The suppression is scoped to those two by name: a false claim, a
   stale command, a dead link, or out-of-boundary content that no decision names stays at
   full severity whatever the decisions say, and a decision that contradicts the repo is
   itself a finding. Repos without the file are told none of those doc decisions.

   The decision records are no part of a doc batch. One agent reads all of them with the
   `docs/decisions/` contract, the hygiene rules and `AGENTS.md`, and no other doc of the repo: among the other docs of a
   batch a record got one line of prompt, and two audits of four filed no finding on any
   record. That agent reports the manifest's facts, asks each record the clauses of the
   contract as numbered questions, asks the set whether two records conflict or decide the
   same thing, and asks whether the `AGENTS.md` route names the paths the records govern.
   A record in another format inside the tree gets one placement finding that sends it out
   of the tree, never a list of cuts. Every doc batch also reads the records as context, so
   a doc that states the opposite of a record is a finding whatever batch the doc sits in.
   Over `RECORDS_CONTEXT_BYTES` of records the batches go without them, the records agent
   still reads the whole set, and the report says that a doc against a record went
   unchecked.
3. **History** — the docs were used or they were not, and past sessions say which.
   `scripts/history.py` extracts the user messages of this repo's transcripts; a small model
   labels each with a use case; the script then filters, stratifies, and projects into one
   evidence file per use case; a single judge reads those files and decides, per use case,
   whether the doc was opened, and opened before the first action of that kind. Details below.
4. **Synthesis** — merge and dedupe, reconcile across files (sibling contradictions; a missing
   canonical doc whose content lives under another name), raise the mechanical facts no reading
   agent covered, then verdict and report. A finding that sets a decision record against
   itself, another record or a doc is always `open` and stays at major or above: being a
   record does not make it the right side. It re-reads `docs/DOCUMENTING.md` where one exists and
   drops each finding those decisions settle, the ones a batch agent marked `covered_by`
   included, naming in `cross_file_notes` what it
   dropped and which decision covered it — so a suppression is visible rather than silent.
   What the standard or the evidence answers is tagged `settled`. Synthesis opens no code, so
   step 5 of `SKILL.md` looks for the answer to each `open` finding in the code, the git history
   and old sessions, and asks the user only what none of them answers and what is a real choice.

## Where the bars live

Change them at the authoritative site. This table is the index, not the source.

| Bar | Authoritative site |
|---|---|
| The authoring rules, the doc-set failure modes, the rules for any agent-read document, and each file's ownership contract | `instruction-writing:writing-project-docs`, whose files each read-review agent reads from `standardFiles` — the records agent too, which needs only the contract and the rules for any agent-read document, because the review names none of the files; which files get the per-unit cache question, and where its fix sends the unit, in `batchPrompt` in `review-docs.js`; `contractLines` there asks for the contract of the file's path and, for a topic doc under `docs/`, what every topic doc leaves out |
| What a decision record is asked, the set, the route, and their severity | `recordsPrompt` in `review-docs.js`; the shape checks in `record_facts` and `tree_facts` in `manifest.py` |
| Severity (`blocker` / `major` / `minor`) and the escalation rule | `batchPrompt` in `review-docs.js` |
| What a batch agent reads, and how docs are packed | `batchPrompt`, `orderTargets`, `packBatches`, and `BATCH_BYTES` in `review-docs.js` |
| Use case → doc, and the classifier's label vocabulary | `USE_CASES` in `review-docs.js` and `USE_CASE_DOCS` in `history.py` — two copies, because workflow scripts cannot import; pinned by `test-history.sh` |
| The size limits, the growth window, and the size table | the **Size** line of each block in the standard; `SIZE_LIMITS` and `GROWTH_DAYS` in `manifest.py`, pinned to those lines by `test-canonical-docs.sh`; the REACH, SIZE and CUT BYTES paragraphs of `batchPrompt` and `sizeTable` in `review-docs.js` |
| What each level buys | `LEVEL_CONFIG` in `review-docs.js` |
| History finding floor | `MIN_SEGMENTS_FOR_FINDING` in `review-docs.js` |
| What a repo's recorded doc decisions may suppress | the decisions blocks in `batchPrompt` and in the synthesis prompt, `review-docs.js`; the standard's contract for `docs/DOCUMENTING.md` states what they may settle |
| What is settled, what is open, and what reaches the user | instruction 7 of the synthesis prompt in `review-docs.js`; step 5 of `SKILL.md` |
| Overall verdict (`accurate` / `minor gaps` / `significant gaps` / `misleading`) | `REPORT_SCHEMA` and the synthesis prompt |

## The history stage

The only stage that measures use rather than inferring it, and the only one that can be
wrong in a way the others cannot: it is a **lagging indicator**.

The filter is on the **route, not the doc**. What the stage concludes — routed / late /
missed — is a claim about whether a file was *opened*, and that behaviour was driven by the
`AGENTS.md` route, which is always in the agent's context, never by the doc's contents,
which the agent had not seen. So a segment counts only when the route line for that doc
reads exactly as it does today (whitespace-normalized; there is no threshold). Doc churn is
deliberately ignored: filtering on it would discard evidence for a change that could not
have affected the behaviour being measured.

Getting this backwards is not a tuning error, it is a correctness error. An earlier build
filtered on doc churn, which let sessions from before a route rewrite through — and then
judged that old behaviour against the *new* route wording. Skips that happened under an
advisory route were attributed to the agent because the route reads as an obligation today.
Rewrite your routes and history goes quiet until new sessions accumulate; that silence is
the honest answer.

Silence is not the same as deletion. Segments whose route has since been reworded are
summarised per old wording — how many did the work, how many opened the doc — and reported
as **superseded-route evidence**. It never touches a severity, an attribution, or the
verdict, because it says nothing about the text that exists now. It is reported because it
is the thing that shows whether a rewrite was warranted: "under `Load docs/CODING.md for
step-by-step guidance`, 25 of 25 segments did the work and 4 opened the doc" is the argument
for the obligation wording that replaced it. Capped at `HISTORICAL_CAP` per use case, and
the coverage record says how many were left unexamined rather than truncating silently.

Two rules keep it honest:

- **Attribution is by route wording.** A doc that gets skipped when its route is advisory is
  a doc finding — an advisory route, measured instead of guessed. A doc that
  gets skipped when its route is a hard obligation naming the triggering action is an
  observation about the agent, not a defect in the file. `AGENTS.md` is always in context and
  never Read, so its absence from a transcript means nothing; the destination doc is the
  entire signal.
- **No evidence is never a finding.** Below the floor, or with no sessions at all, the stage
  reports coverage and stops. A repository nobody has opened in Claude Code produces an empty
  history stage and a complete audit.

Intent is the one judgment the script never makes. `history.py` extracts user messages and a
model labels them; nothing greps a prompt to guess what it was about, because a filter that
decided intent would quietly decide the findings too.

## Read-only contract

The reviewer never edits: every finding carries a recommended fix. The workflow writes only into
its scratch dir. The skill writes after the report, and only what the user approves: the fixes,
and each decision line the user says yes to, which can create `docs/DOCUMENTING.md` and its
`AGENTS.md` route (`SKILL.md`, steps 6 and 7). The contract is **not** uniform across stages, deliberately —
`tests/project-review/script-tests/test-readonly-contract.sh` pins the codebase reviewer's
wording and exempts this workflow on those grounds.

- **Read-review agents** read their listed files and nothing else. They read the live tree,
  so they audit uncommitted doc edits rather than `HEAD`.
- **History agents** read transcripts under `$CLAUDE_CONFIG_DIR/projects` (default
  `$HOME/.claude/projects`) and write only into the scratch dir. They never touch the
  repository.
- **The scratch dir** is minted per run by `SKILL.md` and holds the history extracts, labels,
  and evidence. Filenames are deterministic, so two runs sharing a directory would read each
  other's labels.
