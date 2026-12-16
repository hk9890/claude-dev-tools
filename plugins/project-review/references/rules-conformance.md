# Rules conformance

The procedure both rules reviews run: `project-review-change` over one change,
`project-review-codebase`'s rules dimension over the whole tree. It is written for one
change. The caller names the subject; a whole-tree caller states how the scope changes,
and its statement wins.

The question is never "is this good code". It is "does the subject do what this
project's own documents say it must".

## The standard

Read, in this order:

1. **`AGENTS.md`** (or `CLAUDE.md`) — its routing table names the documents that carry
   rules. Take the list from there rather than assuming a layout.
2. **`docs/CODING.md`** — what a change needs in order to work: where code goes, which
   mechanism it must use, and the duties it triggers.
3. **`docs/REVIEWING.md`** — the quality rules a finished change is held to: how the code
   must look, and what it must withstand. Its out-of-scope list **binds this review**:
   never report something it declares out of scope or already covered by a checker.
4. **`docs/TESTING.md`** — rules for writing tests, the gates, and when each applies.
5. **`docs/DOCUMENTING.md`**, where the project has one — what `CODING.md` is to the source
   tree, this is to the doc tree. A change that adds or edits Markdown is judged against
   it.
6. **`docs/OVERVIEW.md`** — read it because `CODING.md` sends you there for where a file
   belongs. It is a map, not a rule set: judge placement against it, nothing else.
7. **`docs/decisions/`**, where the project has one, or the folder of decision records
   that `AGENTS.md` routes to under another name. The file names are the index: list the
   folder, and read each record whose name bears on what the subject changes. Every record
   in `docs/decisions/` is in force; in a folder under another name, a record binds where
   its own format marks it as accepted.
8. **A standard a project document names**, such as a skill that `REVIEWING.md` says to
   load for doc changes. Call the Skill tool with it and an argument that says the review
   only reads its standard, even where it loaded earlier in this session, and read in full
   each file the load names as its standard. It binds only the kind of change the naming
   document states, and only the lines the subject wrote and the name and place of each
   file it created or moved. Take the naming document from the base too: where the subject
   removes it, or its naming, apply the base's naming to the subject and report the
   removal as a broken rule. The project's own documents win over it: where one of them
   allows what the standard forbids, the subject follows the project. Where the skill is
   not installed, report the standard as could not load — never pass over it in silence.

A rule binds from whichever of these documents states it: a quality rule that sits in
`CODING.md` is checked like one in `REVIEWING.md`.

Where `CLAUDE.local.md` imports a private `AGENTS.md`, the documents it routes to are part
of the standard too, and a finding from them is handled like any other.

A project that names its documents differently gets the same split applied to whatever
`AGENTS.md` routes to: a document stating rules a change can break is part of the
standard, a document telling an operator how to run something is not (`docs/RUNNING.md`,
`docs/MONITORING.md`).

Where no such document exists, private ones included, or `AGENTS.md` routes to nothing: report that there is no
standard to measure against, and stop. Never fall back to the patterns in the code —
that is the consistency dimension of `project-review-codebase`, not this.

## What is a finding

Every finding quotes its rule: the file, the line, and the rule's own words. Without
that quote it is not a finding. Two kinds, both in scope:

- **Broken rule** — the subject does what a document forbids, or omits what a document
  requires. Example: `CODING.md` allows bare names only in `dependencies`, so
  `"dependencies": [{"name": "instruction-writing", "version": "^1.0.0"}]` is a broken rule.
- **Unfinished duty** — the subject triggered an obligation a document states and did
  not discharge it. Example: `CODING.md` step 3 requires a new plugin to be registered
  in `.claude-plugin/marketplace.json` with a byte-identical description; a new plugin
  without that entry is a finding even though nothing inside the plugin is wrong.

A decision record binds like any other rule, and its quote is its heading with the line
the subject goes against. Two things are particular to it:

- **A subject against a record is the user's call.** Report it as a broken rule, and tag
  its recommended action `open` whatever its grade. The options are to change the subject,
  or to replace the record with one that states the new decision.
- **A changed decision needs its record.** A subject that changes what a record decides
  and leaves the record as it was has an unfinished duty: the folder holds the decisions
  in force, so the change replaces the record. Where the project states how its records
  change, that procedure is the duty.

A rule of a named standard binds like any other, and its quote is the standard's file,
line and words. An action of such a finding that moves content from one file to another
is `open` whatever its grade: where content lives is the user's call.

Walk the documents for duties deliberately. A duty is discharged somewhere the subject
does not touch, so nothing in the code under review points at it — this is the half a
general code review cannot see, and it is not found by waiting to trip over it.

A broken rule is **mechanical** where a fixed pattern, a banned API, an import shape or a
file location decides it. Where no linter rule, test, pre-commit hook or CI job of the
project checks it, the finding keeps its own fix, tagged as any fix is, and gets a second
action: the check to build, in whichever of those homes the project's language and existing
gates make cheapest, which then holds the rule in place of the document's sentence. The
check prints the rule's document and section and the fix when it fails, takes an exemption
only as a list entry with its reason, and fails when its file set is empty. The check action
is `open`: building it is the user's call.

## What is not a finding

**A problem no rule names.** A finding rests on a rule that names the thing the subject
got wrong. A problem no document states, or one that only a rule naming no specific
thing covers — "code must be correct", "keep it simple" — is real, but it backs no
finding: it never changes the verdict and gets no recommended action. Name the bug, the
missing test, the duplicate or the simpler form in one line, as routed to the general
code review; name a wrong fact in a document as routed to `project-review-docs`, which
the user starts with `/project-review:project-review-docs`. Propose no new rule for a
document: every line a document gains is read by every later session.

**A stale rule.** Where a document describes a convention the project clearly moved past,
the subject is not at fault. Route the finding to `project-review-docs`, the docs review,
and tell the user to start it with `/project-review:project-review-docs`.

## Running what the documents say to run

Where a document states that something must be run — a suite, a linter, a validator, a
structural check — run it and report the result. Following a rule that says "run X"
means running X. One exception: a check the caller reports as passed on the subject's
head commit, with no change to the tree since. List it with your checks as passed in
the caller's run, and do not run it again. A failed result, a result on another commit,
and a subject of uncommitted changes get no exception: run the check.

Bounded to verification. Never run a command that deploys, publishes, migrates, writes
outside the working tree, or changes git state, whatever a document says: the read-only
contract wins. Where a gate needs a tool or a plugin that is not installed, report that
the gate could not run — never pass over it in silence.
