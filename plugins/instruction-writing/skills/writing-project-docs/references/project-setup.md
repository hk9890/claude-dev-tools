# Project-Doc Setup

## Baseline model

The canonical files and who each serves (full boundaries in **File ownership
boundaries** below):

- `README.md` — user-facing product entrypoint: how to *use* the product.
- `CONTRIBUTING.md` (optional) — human-contributor entrypoint ("`AGENTS.md` for humans").
- `AGENTS.md` — the routing layer for all AI tools.
- `CLAUDE.md` — Claude Code entrypoint (the one-line `@AGENTS.md` import).
- `docs/` topic files — durable repo-specific operating guidance; see the topic set below.
- `CLAUDE.local.md` (optional, personal) — per-user local context; gitignored.

**Every `docs/` topic file is optional but two** — create one only when the repository has
real local guidance for that topic. No topic doc but `docs/REVIEWING.md` and `docs/CHANGE-WORKFLOW.md` is ever reported missing; the canonical
names below are the names to *use* when you document a topic, not a required set. Only the
root steering files (`README.md`, `AGENTS.md`, `CLAUDE.md`) are required, and
`docs/REVIEWING.md`, which carries the doc rule that holds doc changes to this standard, and
`docs/CHANGE-WORKFLOW.md`, which carries the review step that applies it (their blocks below).

## Canonical topic set

```text
docs/
  OVERVIEW.md
  CODING.md
  DOCUMENTING.md
  TESTING.md
  RELEASING.md
  MONITORING.md
  CHANGE-WORKFLOW.md
  REVIEWING.md
  RUNNING.md
  decisions/
```

- `docs/decisions/` is the one canonical tree (its block below).
- If a reusable skill fully covers a topic with no local delta, route to that skill from `AGENTS.md` and write no topic doc for it. Writing docs is the exception: it gets no route to `instruction-writing:writing-project-docs`, because the doc rule in `docs/REVIEWING.md` applies the standard at review. The one write-time call is in the `docs/decisions/` route, for a new or replaced record (its block below).
- A doc whose **content** is a canonical topic but sits under a **non-canonical name** (anywhere under `docs/` or at the repo root) is a defect: rename it to the canonical name when that slot is empty, or link it from the canonical doc when the slot is filled. A doc that holds one area's part of a topic behind its own narrower route (*Economy*) is no such defect. Content-driven — the review never invents a doc for an absent topic, `docs/REVIEWING.md` with its doc rule and `docs/CHANGE-WORKFLOW.md` with its review step aside.

## File ownership boundaries

Each block states the file's **Inside** (what belongs) and **Not inside** (what routes elsewhere),
plus an **Audience** line naming who it serves and at which moment — or a **Purpose** line where
that clarifies more. `CLAUDE.md`, fixed to a single line, and the personal `CLAUDE.local.md` carry neither.
Content outside a file's boundary is a defect even when every statement in it is true — see
*Ownership* in [project-doc-guidelines.md](project-doc-guidelines.md).

Every topic doc under `docs/` is loaded on every task of its kind, so every one **stays small**:
it holds what an agent cannot get by looking, and points at the code, script or config for the
rest (*Economy*). Three exclusions bind every `docs/` topic block below, `docs/decisions/` excepted:

- **What the code does at run time** — sequence, timing, retries, constants, log text, what a
  script, suite or helper checks — is a pointer to that code; the doc keeps only the rule the
  agent must act on (*Code narration*).
- **What happened** — incidents, verification records, past experiments, project status — goes
  to git or the PR; a decision record holds only the choice an event forced (*Logbook*).
- **What one area needs** — the internals of one feature, the recipe of a rare job, the lesson of
  one past bug — fails the reach test (*Economy*).

A block below with a **Size** line gives the most bytes its file may hold. Bring a file over it
back under with the exclusions above and *Economy*, never by raising the number; a file that
stays over it does so by a decision in `docs/DOCUMENTING.md` that names the file and why.

### `CLAUDE.md`

- **Inside**: exactly `@AGENTS.md` (one line, optional trailing newline).
- **Not inside**: anything else — new routing goes to `AGENTS.md`, never here.
- Existing non-canonical content (framing text, embedded handbooks, injected tool blocks, personal notes) is a finding; the fix names the destination: routing → `AGENTS.md`; topic procedures → `docs/<TOPIC>.md`; personal notes → `CLAUDE.local.md`; injected tool blocks → a topic doc or `CLAUDE.local.md` (never a steering doc).

### `CLAUDE.local.md` (optional, personal)

- **Inside**: personal/local context — Claude preferences, machine-specific paths, scratch notes.
- **Not inside**: shared/team guidance, routing, anything the canonical doc flows write.
- Gitignored; never written by canonical doc flows (the user edits it directly), except the private layout's import lines, which `/project-execute:project-exec-init private` adds. A `.claude.local.md` is the same file under a name Claude Code never loads: it is a finding, and the fix moves its notes into `CLAUDE.local.md` (merged where that file exists) and keeps `CLAUDE.local.md` in `.gitignore`.
- Present only in the checkout that holds it, so a git worktree starts without it. List `CLAUDE.local.md` in a committed `.worktreeinclude`: Claude Code then copies it into each worktree it creates with git (a `WorktreeCreate` hook copies it itself). Each copy is a snapshot; for notes that stay the same in every checkout, keep them in a file under your home directory and make `CLAUDE.local.md` the one line `@~/<that file>`, so every copy imports the same notes. Approve the external-import dialog Claude Code shows the first time: a declined import stays off.

### `README.md`

- **Audience**: users / evaluators of the product.
- **Inside**: what the product is, how to install/run a release, basic usage, links to deeper docs, license.
- **Not inside**: build-from-source / dev setup, dev task lists, contributor/PR workflow, architecture internals, release engineering — these route to `CONTRIBUTING.md` and the topic docs.
- Example: [../examples/README.md](../examples/README.md)

### `CONTRIBUTING.md` (optional)

- **Audience**: human contributors — the human counterpart to `AGENTS.md`.
- **Inside**: dev-environment setup, build/test/run from source, and how to propose a change; **routes** to `CODING.md` / `TESTING.md` / `REVIEWING.md` / `CHANGE-WORKFLOW.md` rather than restating them.
- **Not inside**: end-user usage (→`README.md`), AI routing (→`AGENTS.md`), deep architecture (→`docs/OVERVIEW.md`), release internals (→`docs/RELEASING.md`); no duplicated command reference.
- Example: [../examples/CONTRIBUTING.md](../examples/CONTRIBUTING.md)

### `AGENTS.md`

- **Audience**: AI agents — the first file they read, and the one that sends them everywhere else.
- **Stays small.** It routes and nothing else: the summary plus one entry per use case. Anything a route's destination could hold belongs in that destination. A routing file that grows procedures stops being scannable at the moment it is needed most — the first seconds of a task.
- **Inside**: a 2–3 sentence project summary and task → doc/skill routes, every one of them an obligation.
- **Not inside**: full procedures, README-style prose, content duplicated from the docs it routes to.
- **No optional routes** (*Obligation*): a use case with a doc behind it reads `MUST read <doc> before <the action that triggers it>` — a release loads `RELEASING.md` first, touching a source file loads `CODING.md` first, a search of the repository loads `OVERVIEW.md` first. A preamble states once that loading afterwards does not count, as the one in `examples/AGENTS.md` does. "Load X to understand Y" is advisory phrasing and is a finding.
- **Conformance** (checked against the example): one `###` section per use case, each naming the doc/skill to load, the action that triggers it, and a one-line reason that names what the doc owns for that action — never the rules themselves (the `docs/decisions/` route keeps the reason line its block below sets); skip hollow entries; where no local doc exists, route to an installed skill as `MUST call the Skill tool with <plugin:skill> before <the action that triggers it>`, or, for a skill only the user can start (`disable-model-invocation: true`), as `MUST ask the user to run /<plugin:skill> before <the action that triggers it>`.
- **Size**: at most 4000 bytes.
- Example: [../examples/AGENTS.md](../examples/AGENTS.md)

### `docs/OVERVIEW.md`

- **Audience**: AI agents — read before searching, so they find things in the repo quickly instead of searching blind.
- **Purpose**: a *findability map* — lets an agent locate things in and outside the repo without duplicating what the repo already contains.
- **Stays small.** A map, not a survey: it points at where things live and how to search for them. Anything it describes in full is a second copy of the source, stale from the next rename.
- **Inside**: high-level structure and architecture — the modules or packages and what each owns, one clause per entry, at directory or module depth; important external links; search expressions (`grep`/`rg`) for finding things.
- **Not inside**: private symbols (*Anchors*); detailed package/file lists or domain model (those live in source); the layout of an external format the repo follows (link its spec, list only the local deviations); build/test commands, usage, and any re-listing of what `AGENTS.md` already routes to (*Ownership*).
- **Size**: at most 6000 bytes.
- Example: [../examples/docs/OVERVIEW.md](../examples/docs/OVERVIEW.md)

### `docs/CODING.md`

- **Audience**: AI agents, when they create or change a file in the repo — the implementer, whose one job is a change that works.
- **Inside**: what a change needs in order to work — build and code-generation commands, where code goes, and which mechanism of this repo a change must use — short, with examples pointing to real files and exported symbols.
- **Not inside**: how finished code must look — style, comments, naming, and every other rule a reviewer can apply to the finished diff as a local edit (→`docs/REVIEWING.md`); the text of a rule a tool checks (→ that tool's configuration; the gate that runs it →`docs/TESTING.md`); test and gate commands (→`docs/TESTING.md`); facts that hold for every repo on the same platform or harness; end-user usage, release process, observability, PR/merge etiquette.
- **Boundary vs `REVIEWING.md`**: CODING is read before the code exists, REVIEWING once it works. A rule belongs here when breaking it leaves the change not working, or built in the wrong place or on the wrong mechanism, so that the fix is a rewrite. A rule a reviewer can apply to the finished diff as a local edit belongs there: the implementer explores and debugs, and a rule that can wait for the diff costs it attention for nothing.
- **Size**: at most 8000 bytes.
- Example: [../examples/docs/CODING.md](../examples/docs/CODING.md)

### `docs/DOCUMENTING.md`

- **Audience**: AI agents, when they create or change a Markdown file in this repository.
- **Inside**: the local delta of this standard — citation and link conventions, any doc tree beyond the canonical set and what each owns, and the decisions taken about what the project documents and what it leaves out, a declined audit finding included.
- **Not inside**: the standard itself (→ the `instruction-writing:writing-project-docs` skill), doc gates and lint (→`docs/TESTING.md`), source-tree rules (→`docs/CODING.md`, `docs/REVIEWING.md`), and the content of the docs themselves.
- **Boundary vs `CODING.md`**: CODING owns a change to the source tree, DOCUMENTING a change to the doc tree.
- **Precedence**: where a local rule conflicts with the standard, the local rule wins.
- **Recorded decisions**: prose, in whatever shape the project keeps them. `project-review:project-review-docs` reads them and leaves out a gap a decision settles; a decision never makes a false claim, a stale command or a dead link acceptable.
- **Declined findings**: an audit finding about where content sits, or how much of it a doc holds, that the project declines is one line among the decisions: the file, the content that stays, and why. The audit then leaves that finding out. Delete the line when the content it names goes.
- **Size**: at most 5000 bytes.
- Example: [../examples/docs/DOCUMENTING.md](../examples/docs/DOCUMENTING.md)

### `docs/decisions/`

- **Audience**: AI agents and people, before a change to what a decision governs.
- **Inside**: one file per decision in force, `NNNN-slug.md`: the heading `# NNNN: <the decision as a sentence, in domain words>`, then at most 8 lines — the force or constraint that decides it, `Rejected: <option>, because <reason>.` for an option that would come back, and `Replaces NNNN: <why the old decision failed>.` where it replaces one. Each file reads on its own, without a jump to another record. A decision earns a file when it is hard to reverse, surprising without context, and the result of a real trade-off — all three. An explicit "no" that would otherwise be proposed again earns one too. Few decisions pass: one that a clearer heading or a line in an existing record can hold gets no file, and a record that decides two bound things keeps one file, with a heading that names both.
- **Not inside**: a status or a date (the merged PR is the acceptance, and git holds the date); what the code or config already states — names, values, schemas (*Cache*); open questions and proposals (→ the tracker or an open PR); history (→ git); an index file (the file names are the index); decisions about what the project documents (→`docs/DOCUMENTING.md`).
- **Lifecycle**: a file in the folder is in force, and the folder starts with its first record. A correction is an edit, and so is a heading brought in line with what the body decides; a changed decision is a new file — delete the old one, carry over what of it still holds, write `Replaces NNNN`, and repoint every citation in the same change. A number is never reused: take the next above both the highest git has seen in a full clone (`git log --all -m --no-renames --diff-filter=A --name-only --format= -- ':/docs/decisions/' | grep -E '^docs/decisions/[0-9]{4}-' | sort | tail -1`) and the highest in the folder, and check it again before the merge, since two branches can take the same one. A record that governs a path the `AGENTS.md` route does not name adds that path to the route in the same change.
- **Route**: `MUST read the records in [docs/decisions/](docs/decisions/) that bear on the change before editing <the paths they govern>, and call the Skill tool with instruction-writing:writing-project-docs before creating or replacing a record` — a link with the trailing slash, the one folder link the route check accepts — with the reason line that a change against a record is the user's call. The skill call is there because a record's shape, its number and the replace steps above decide how the change is made, and a review sees the record only after that.
- **Precedence**: records in another format live in a folder outside `docs/decisions/` — an existing `docs/adr/`, say — that `docs/DOCUMENTING.md` registers; for that folder, the local rule wins.
- Example: [../examples/docs/decisions/](../examples/docs/decisions/)

### `docs/TESTING.md`

- **Audience**: AI agents, before they commit and whenever they write a test.
- **Inside**: test layers, commands, fixtures; the gates, doc gates included, defined here once and run before each push, and those a release adds; what CI runs; coverage targets and how to run with coverage; when integration tests are required; and how to write tests, with examples pointing to existing tests.
- **Not inside**: what a suite stubs or asserts, and how a helper works (→ the suite's or helper's header comment; TESTING names the suite and when to run it); the task descriptions the task runner already prints; driving the product (→`docs/RUNNING.md`), release steps, architecture.
- **Size**: at most 8000 bytes.
- Example: [../examples/docs/TESTING.md](../examples/docs/TESTING.md)

### `docs/RELEASING.md`

- **Audience**: AI agents, when they cut a release or change what the project ships.
- **Inside**: repo-specific release steps, triggers, entrypoints, a link to the gates a release needs, and the commands that verify the published release.
- **Not inside**: what the release script or workflow does step by step (→ the script; RELEASING names it and the steps a human or agent takes around it); routine build/test, end-user usage, architecture.
- **Size**: at most 6000 bytes.
- Example: [../examples/docs/RELEASING.md](../examples/docs/RELEASING.md)

### `docs/MONITORING.md`

- **Audience**: AI agents, when they need evidence of what the running product already did.
- **Inside**: how the agent accesses monitoring data (logs, spans, metrics, sessions, usage) — the store or tenant each kind lands in and the command that reads it — and which source answers which question.
- **Not inside**: a catalogue of log messages and their causes (→ the comment where each is written); driving the live product (→`docs/RUNNING.md`), test suites, architecture.
- **Boundary vs `RUNNING.md`**: MONITORING inspects the evidence of what already happened; RUNNING drives the live product to make something happen. Bug reproduction is driven from `RUNNING.md`, which may pull MONITORING data as evidence.
- **Size**: at most 6000 bytes.
- Example: [../examples/docs/MONITORING.md](../examples/docs/MONITORING.md)

### `docs/CHANGE-WORKFLOW.md`

- **Audience**: AI agents, before any git operation — commit, branch, worktree, push, PR.
- **Inside**: commit/branch/push/PR/review/merge expectations, and a link to the gates in `docs/TESTING.md`, which run before each push.
- **Review step**: every PR is reviewed before it merges, except a Dependabot PR with no commit by anyone else and a PR that changes only version numbers for a release bump, with the lockfile entries that follow. That default holds without a copy in the project, which states here only the step that applies `docs/REVIEWING.md`: a call of the review skill the project uses, or a review by hand. A project that differs from the default says so in the skip list of `docs/REVIEWING.md`, never here. Without the step the doc rule applies only when someone starts a review.
- **Not inside**: build/test command reference (→`docs/CODING.md`/`docs/TESTING.md`), usage, architecture.
- **Size**: at most 3000 bytes.
- Example: [../examples/docs/CHANGE-WORKFLOW.md](../examples/docs/CHANGE-WORKFLOW.md)

### `docs/REVIEWING.md`

- **Audience**: AI agents, when they review a PR or a diff — the reviewer, whose job is to make a working change clean and to check that it holds.
- **Inside**: the repo's quality rules — how finished code must look (style no tool checks, comments, naming) and the must-check rules for what it has to withstand — each written as a condition a reviewer can check on the diff, with the correct form stated, so that a finding has one fix; plus review priorities, out-of-scope / non-blocking conventions, and the skip list below. All of it is the **local delta** the generic `project-review-*` skills cannot know: state only what is local and link the skills (*Local delta*).
- **Not inside**: generic review checklists (those live in the `project-review-*` skills); what a change needs in order to work — where code goes, which mechanism it uses (→`docs/CODING.md`); the text of a rule a tool checks (→ that tool's configuration).
- **Doc rule**: a project that follows this standard states here the quality rule that holds its doc changes to it: the doc files it covers, and that the reviewer calls the Skill tool with `instruction-writing:writing-project-docs` and an argument that says the review only reads its standard, even where it loaded earlier in this session, reads `docs/DOCUMENTING.md` where the project has one, whose local rules and recorded decisions win over the standard, and applies the standard to the lines the change wrote and to the name and place of each doc it creates or moves. Without it the rules review does not hold doc changes to the standard.
- **Reach**: a rule here is applied only where a review runs: the review step of `docs/CHANGE-WORKFLOW.md`.
- **Skip list**: only where the project differs from the default of the review step (`docs/CHANGE-WORKFLOW.md` above): each further kind of change that merges without a review, such as a PR that changes only release notes a tool writes, or each kind the default lets through that this project reviews, with the reason. No list means the default holds.
- **Precedence**: where local policy conflicts with a skill's default lens, the local rule wins.
- **Size**: at most 6000 bytes.
- Example: [../examples/docs/REVIEWING.md](../examples/docs/REVIEWING.md)

### `docs/RUNNING.md`

- **Audience**: AI agents, when they run the product by hand to reproduce a bug or verify a change.
- **Inside**: how the *agent* builds, starts, and drives the product by hand (start the webapp and inspect pages, run the CLI/TUI) to reproduce a bug or verify a change — the local delta (launch command, entrypoints, how to reach a state, where output lands). State only what is local and hand off to the `run` skill with a Skill tool call (*Local delta*).
- **Not inside**: what a driver or setup script checks or does inside (→ the script); automated test suites (→`docs/TESTING.md`), coding/implementation (→`docs/CODING.md`), log inspection (→`docs/MONITORING.md`).
- **Precedence**: where a local instruction conflicts with the generic `run` flow, the local instruction wins. (Boundary vs `MONITORING.md`: see that block.)
- **Size**: at most 8000 bytes.
- Example: [../examples/docs/RUNNING.md](../examples/docs/RUNNING.md)

## Locations & routing

| File | Location |
|---|---|
| `CLAUDE.md`, `AGENTS.md`, `README.md`, `CONTRIBUTING.md` | project root |
| Topic docs | `docs/` |

- Every route in `AGENTS.md` must point to a real file, the `docs/decisions/` folder, or an installed skill; flag stale routes left behind after merges or deletions.

## Private layout

The same set for a repository the user cannot commit to, kept in files git never sees. `<private>` is a folder the user names; `/project-execute:project-exec-init private` asks for it and sets the layout up. The import in `CLAUDE.local.md` is what makes a folder private, and the only record of its name.

| File | Holds |
|---|---|
| `CLAUDE.local.md` | the line `@<absolute path of the checkout>/<private>/AGENTS.md`, beside any personal notes. Absolute, because a worktree gets a copy of this file and a relative import there resolves inside the worktree, which has no `<private>/`. Where the repository has no `CLAUDE.md` and no `.claude/CLAUDE.md`, also `@AGENTS.md` and `@.claude/AGENTS.md`, each where that file exists: a `CLAUDE.local.md` keeps Claude Code from reading any `AGENTS.md` by itself. Those of subdirectories load only with the user's **Project instructions** setting at `claude-md-and-agents-md` |
| `.worktreeinclude` | the line `CLAUDE.local.md`, so each worktree Claude Code creates gets the import. A committed one that already lists it does the job |
| `<private>/AGENTS.md` | the routing, under the `AGENTS.md` contract. The one required file |
| `<private>/docs/<TOPIC>.md` | the topic docs, under the canonical names and contracts |
| `<private>/docs/decisions/` | the decision records, under the `docs/decisions/` contract, numbered in the `<private>` repository |

- **A delta.** The repository's own `AGENTS.md`, `CLAUDE.md` and `docs/` load or route as they are, and stay unchanged. A private doc holds only what they lack, and links to the repository file it builds on (`[the coding rules](../../docs/CODING.md)`) rather than repeat it.
- **Links resolve from the file that holds them.** Claude Code shows an imported file with its absolute path, so a link in `<private>/AGENTS.md` reaches the checkout's `<private>/docs/` from a worktree too. A link into the repository reaches the main checkout's copy, so in a worktree read that file in the worktree.
- **Ignored outside the repository.** `CLAUDE.local.md` and `<private>/` are in the user's global gitignore. `.worktreeinclude` is there or in the checkout's `.git/info/exclude`, where the setup adds it. None of them goes in the repository's `.gitignore`.
- **Review rules only.** A private `docs/REVIEWING.md` holds the review rules the repository's docs lack, and no doc rule, and no private `docs/CHANGE-WORKFLOW.md` is required for a review step: the repository's own docs need not follow this standard.
- **Versioned locally.** `<private>/` is its own git repository with no remote.
- **Scratch beside the set.** Every other file at the top of `<private>/` is outside the set.
