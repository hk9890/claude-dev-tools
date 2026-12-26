# Project-Doc Authoring Guidelines

A project doc exists so an agent can act correctly on this repository without re-deriving it.
**Use** is the root virtue — a doc that is never loaded, or is loaded and skimmed past, has failed
however true every sentence in it is. Every rule below serves being used.

Which file a piece of content belongs to is fixed in [project-setup.md](project-setup.md), by each
file's **Audience** and its *Inside* / *Not inside* boundary. This file is how to write once you are
inside one.

## Ownership

Every fact has **one home**, decided on two axes — and content can satisfy one while failing the
other:

- **Topic** — what the fact is about.
- **Audience** — who it serves, and at which moment. Two files can share a topic and differ by
  audience: `CODING.md` instructs the agent about to change a file, `CONTRIBUTING.md` orients the
  human proposing a change. Two can share a topic and differ by moment: `CODING.md` is read before
  the code exists, `REVIEWING.md` once it works.

Write into the file that owns the fact, not merely one where the statement is true. Accurate content
in the wrong file is still a defect: the reader who loaded that file for its topic pays for it, and
the reader who needed it never arrives.

**A second copy is worse than a wrong home.** When two files could hold a fact, one keeps it and
the other links; when a section here restates a section there, cut it and link.

**The repository is a home too.** A doc restating something the repo itself already declares — the
code, a script, a config, the tree — is a **cache**, governed by
[`../../../references/writing-hygiene.md`](../../../references/writing-hygiene.md). What belongs in
the doc set is only which of this repo's surfaces count as authoritative.

The homes most often got wrong:

| Fact | Home |
|---|---|
| Routing — which doc to load for which task | `AGENTS.md`, alone. No topic doc re-lists the files, docs or skills it routes to, or restates its summary. Binds `OVERVIEW.md` hardest, which is next to it in subject. |
| How a change lands — commit, branch, PR, merge, and a link to the gates | `CHANGE-WORKFLOW.md` |
| How finished code must look, and what a reviewer must check in this repo | `REVIEWING.md`, never scattered into `CODING.md`, which holds only what a change needs in order to work |
| How this repository's own docs are written, what it decided not to document, and the audit findings it declined | `DOCUMENTING.md`, never `CODING.md`, which owns the source tree |
| Driving the built product by hand | `RUNNING.md` — not `TESTING.md`, which owns the automated suites, and not `MONITORING.md`, which owns reading the evidence afterwards |
| A gate — its name, its command, what counts as a pass (the exit status or the report to read, not what the script checks), the list that runs before each push, and what a release adds | `TESTING.md`, once, doc gates included. Every other doc links to it |
| A safety rule, such as what the agent must never start or kill | The one file whose action it guards; every other file links to it |
| "Update the doc in the same change as the code" | `REVIEWING.md`; `CHANGE-WORKFLOW.md` links to it |
| Where the project differs from the standard's default on which PRs need no review, and why | `REVIEWING.md`, its skip list; `CHANGE-WORKFLOW.md` states only the step |

## Local delta

An installed skill already carries the generic flow. The doc adds only what the skill cannot know —
this repository's commands, paths, exceptions, and which side wins when they disagree. Hand off
to the skill with an explicit Skill tool call — a skill named in prose gets skipped — then state
the delta:

> Call the Skill tool with `commit-commands:commit` for the standard flow.
> **Local delta:** add a `Refs: <task-id>` line when a taskmgr task exists for the change.

A skill only the user can start (`disable-model-invocation: true`) is out of the Skill tool's
reach: tell the user to run `/<plugin>:<skill>` instead.

Restating the skill's own content costs load twice: once to read, and again when the skill changes
and the copy does not.

## Anchors

Every operational rule names something in this repository — a command, a path, a test location, an
entrypoint. Advice that would hold in any repository is advice the model already has; it spends load
and changes nothing:

> **Instead of** "Always run tests before pushing to ensure code quality"
> **write** "Run `make test` from the repo root before `git push`; CI enforces it in
> `.github/workflows/ci.yml`."

Point at a file rather than pasting it; paste only the invariant a reader cannot get by opening it.

Anchor to the repository's **public surface**: a command, a path, a file, an exported symbol,
a search expression. A private symbol — unexported, underscore-prefixed, a helper that no caller
outside its file can reach — is no anchor: it names an implementation, and the next refactor
renames it with no doc check failing. Point at its file instead.

## Command register

Write instructions the way a command reference does, not the way a colleague explains:

- **One instruction per line, in the imperative.** "Create it with the worktree tool" — not "a
  worktree should be created", and not a paragraph the reader has to extract the action from.
- **Rationale earns its place by changing what the reader does.** Keep it as a trailing clause where
  it decides something — "`dev-db` binds `5432`, so stop the other container first" — and cut it
  where it only explains.
- **A paragraph is the last resort**, for the one thing no list can carry.

Anchors are not enough on their own. This passage names three real anchors and is still four lines
of prose:

> A fresh worktree has no `.env` and no running database — copy `.env` across and run `make dev-db`
> in it before `make test-integration`, or the suite fails on a connection error that looks like a
> code bug.

One line does the work:

> Run `scripts/setup-worktree.sh` before any `make` target — a fresh tree has no `.env` and no database.

## Economy

Write for an agent reading under load. Each section as short as its content allows; explicit
headings; one idea per bullet; a link where background would otherwise be retold.

A file that spends more words than its content earns is defective on its own, independent of
accuracy — it buries the procedure it exists to document, and the next reader skims past the line
that mattered. Judge it by naming the spans you would cut, so the claim is falsifiable rather than a
verdict on the file's feel.

The test for each line has two parts, and a line that is true and anchored can still fail either:

- **It changes what the agent does.** An agent acts differently without it, and nothing the agent
  reads before acting — code, source comment, test, `--help`, task-runner description — already
  tells it. A check that fails on a breach and names the fix — a test, a linter rule, a script —
  tells it too.
- **It earns its reach.** The doc loads on every task of its kind, so a typical task of that kind
  needs the line, or a change anywhere can break what it guards with no check to say so. A line
  that only one feature, one rare job or one past finding needs goes where that one reader meets
  it: a comment at the code it guards, a decision record for a choice that earns one, or a doc of
  its own behind a route that fires only for that work. A route in `AGENTS.md` and a decision in
  `docs/DOCUMENTING.md` pass: each serves one case by its contract.

Replace a hand-written list of files, functions or tests with the search expression that finds
them: the list goes stale when the code grows, the expression does not. Write each expression so
that it still finds every match when one is added — no fixed line counts.

## Obligation

An `AGENTS.md` route exists because the doc behind it holds something the agent needs for that kind
of work. State it that way: **`MUST read <doc> before <the action that triggers it>`** — cutting a
release loads `RELEASING.md` first, touching a file in the source tree loads `CODING.md` first,
a search of the repository loads `OVERVIEW.md` first. There are no optional routes.

Two things make the obligation fire:

- **Name the triggering action, not the topic.** "before you create or edit ANY file under `src/`"
  fires at a moment the agent can recognize; "for implementation guidance" does not. Name the
  action, not the tools that do it: "before searching this repository", "before writing, changing
  or running a test". A list of tools misses the tool the agent uses next.
- **Say once, in a preamble, that loading afterwards does not count.** Otherwise the route is
  satisfied retroactively by reading the doc once the work is done, which is not routing.

## Failure modes

Use these to diagnose a doc set that is not working. They are the ones peculiar to a doc *set* —
duplication, sediment and no-ops afflict any document and are defined in
[`../../../references/writing-hygiene.md`](../../../references/writing-hygiene.md), where a doc
set's version of sediment is the routing file swelling into a handbook.

- **Advisory route** — "load X to understand Y", "see X for details", "consider reading X". An agent
  under load reads these as skippable and skips them; the routed doc goes unopened while the work
  proceeds from guesswork.
- **Generic advice** — a rule with no anchor into this repository. It reads as content and behaves
  as a no-op.
- **Explanatory prose** — an instruction wrapped in its own justification, so the reader has to
  extract the action before taking it. Anchored prose still fails this: check the register
  separately from the anchors.
- **Hollow doc** — a file whose content is a header plus "No rules yet", "TBD", or "Coming soon".
  It costs a load and returns nothing, and it teaches the reader to distrust the set. Delete it;
  create it when there is something to record.
- **Injected block** — an external tool's `<!-- BEGIN <TOOL> -->` … `<!-- END <TOOL> -->` markers in
  `CLAUDE.md` or `AGENTS.md`. Those two are hand-authored steering surfaces; a generated block
  belongs in a topic doc under `docs/`, or in `CLAUDE.local.md` when it is personal or transient.
- **Code narration** — the doc-set form of *Cache*: the doc tells what the code does at run time
  — the order things happen in, timing and waits, retries, constants, log text, what a script,
  suite or helper checks. Point at the file, and keep only the rule the agent must act on.
- **Logbook** — the doc records what happened: an incident story, "verified on X", a dated
  check, the outcome of a past experiment, a milestone status. Git and the PR hold the story; a
  decision record holds a choice it forced. A hard rule keeps one trailing clause of reason.
- **Left-behind commentary** — review notes, TODOs, and "we should probably…" in the body. Land the
  decision or drop the line.

## Before you land the change

1. Every path and command you wrote is real, every search expression ran and found what its
   comment says, and every link and anchor resolves. Every rule has a source: the code, config,
   git history, the doc it replaces, or the user's words. Ask the user about a rule that has none,
   or leave it out.
2. A skill-backed section names the skill and states only the delta.
3. The change is an **edit, not an append** — it names what the new text replaces, or says why
   nothing is superseded. Rounds of pure addition are each locally reasonable and leave the doc set
   permanently longer.
4. Every line you added passes the *Economy* test, its reach included, and the *Cache* rule of
   [`../../../references/writing-hygiene.md`](../../../references/writing-hygiene.md).
