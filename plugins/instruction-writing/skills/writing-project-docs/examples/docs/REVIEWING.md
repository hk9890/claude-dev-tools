# Reviewing

Project-specific review rules. The generic review lenses (complexity, structure,
consistency, tests, docs) are covered by the `project-review-*` skills — this file
records only the local delta. Where it conflicts with a skill's default, this file wins.

## What to prioritise

- **Layer boundaries**: a change that breaks one of the boundaries in
  [CODING.md](CODING.md) is a blocking finding.
- **Transaction safety**: every mutation that touches more than one table must run
  in a single transaction. A multi-write handler without one is a blocking finding.

## Quality rules

How finished code must look. Each rule is a condition to check on the diff, with the
correct form.

- **Error wrapping**: an error that leaves `internal/store/` names the operation that
  failed — `fmt.Errorf("get widget %s: %w", id, err)`. Flag a bare `return err` there.
- **Comments**: an exported type in `internal/model/` carries a doc comment that states
  its invariant — `// Widget is immutable once Archived is set.` Flag a missing one, and
  any comment that only restates the code under it.
- **Doc text**: a new, changed or moved Markdown file under `docs/`, or `AGENTS.md`,
  `README.md` or `CONTRIBUTING.md`, meets the `instruction-writing:writing-project-docs`
  standard. Call the Skill tool with it and an argument that says the review only reads
  its standard, even where it loaded earlier in this session, and read
  [DOCUMENTING.md](DOCUMENTING.md), whose local rules and decisions win over it. Apply
  every rule of the files it names as its standard to the lines the change wrote and to
  the name and place of each doc it creates or moves.
- **Naming**: a `Store` method is `<Verb><Noun>` with the verbs `Get`, `List`, `Create`,
  `Update`, `Delete` — `ListWidgets`, never `FetchAllWidgets`.

## Project-specific rules

- Every new endpoint needs an integration test in `internal/store/integration_test.go`
  (see [TESTING.md](TESTING.md)).
- Any change to the public API must update `api/openapi.yaml` in the same PR.
- A change to an interface in `internal/store/` or `internal/api/` comes with its
  regenerated mocks ([CODING.md](CODING.md) has the command) — flag a stale
  `internal/mocks/`.

## Out of scope / non-blocking

- Code style and formatting are handled by `make lint` (golangci-lint); do not
  re-flag what the linter owns.
- A naming preference no rule above states is a non-blocking suggestion, not a
  review blocker.

## Skip list

Beyond the standard's default, a PR on this list merges without the review step of [CHANGE-WORKFLOW.md](CHANGE-WORKFLOW.md).

- A PR that changes only `CHANGELOG.md`, from the release checklist in [RELEASING.md](RELEASING.md): it lists PRs that each took the review.
