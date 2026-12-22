---
name: test-tests
description: "Empirical test-suite strength audit: mutation kill rate, flake, speed and unit isolation, measured rather than read. With a taskmgr store, files its findings there and opens a PR for each settled survivor it can prove fixed."
user-invocable: true
disable-model-invocation: true
argument-hint: "[low|medium|high|ultra] [path]"
---

Empirical test-suite strength audit. Launch the audit workflow — do **not** probe the
suite inline. It returns a structured report.

The audit temporarily mutates production code to check that tests fail, inside its own
git worktrees of HEAD, and every edit is reverted and integrity-checked. Every run of the
suite goes through the plugin's guard, which holds it to a time limit and a memory limit
in a systemd scope: the audit needs Linux with a systemd user manager.
The audit itself commits nothing, writes no test and installs nothing. The triage step
after it acts where the project has a taskmgr store: a settled survivor gets a test on its
own branch and a PR, and every other item is filed in taskmgr.

## Run the workflow

`SKILL_DIR` below is the **base directory for this skill**, given at the top of this file
when the skill loads. It is absolute and install-correct — build every path from it.
`<guard>` is `<SKILL_DIR>/../../libexec/bounded-run.py` (plugin-root layout: `../..` is
correct).

1. Check the prerequisites:

   ```bash
   command -v python3 >/dev/null || echo "python3 missing"
   python3 "<guard>" probe
   ```

   Continue only where the second command prints `bounded-run: ok`. Else stop and relay
   the line it printed.

2. Parse `$ARGUMENTS` as `[low|medium|high|ultra] [path]`. Both are optional. A leading
   `low` | `medium` | `high` | `ultra` token is the **level**. Everything left is the
   target path (default: the repo root — resolve a free-form description to
   a directory or fall back to the root). `<path>` in the steps below is that
   target as an absolute path.

   If no level token is given, ask with `AskUserQuestion` (header "Level"):
   - `low` — the highest-churn components, a few mutants each. Quick signal.
   - `medium` (recommended) — all components (capped), plus no-op and delay probes and
     the two audit-wide probes: unit isolation, and coverage-truth where the repository
     has a coverage command at all. The standard audit.
   - `high` — the deepest dials, plus an adversarial pass that refutes equivalent
     mutants. The trustworthy-numbers audit.

   `ultra` is accepted so one depth token means the same thing across the audit
   workflows, but this audit has no rung above `high` — its cost is the suite's own
   runtime, not a refutation pass — so `ultra` runs the `high` dials. The exact
   per-level dials live in the workflow's `DIALS` table.

   At every level, one rerun uses the runner's native order-shuffle flag (fixed
   seed) when one exists.

   Wall time is dominated by the suite's own speed in every tier, and a weak suite
   costs more of it than a strong one: every mutant that survives earns one extra run —
   the reachability probe, which re-runs the slice with a throw at the same site to
   settle whether any test reaches the line at all.

3. Sweep the worktrees an earlier audit left behind. List them:

   ```bash
   git -C "<path>" worktree list --porcelain | sed -n 's|^worktree \(/tmp/test-tests-[^/]*\)/.*|\1|p' | sort -u
   ```

   Each line is `<dir>`, the scratch dir of an earlier run. Where `<dir>` is gone, run
   `git -C "<path>" worktree prune`. Where it exists, it can belong to an audit that still
   runs in another session: show the user `<dir>` and the last write time of its run log
   (`stat -c '%y' "<dir>/runs.jsonl"`, of `<dir>` itself where it has none), and ask with
   `AskUserQuestion` (header "Leftover") whether to stop its runs and remove its
   worktrees. `<dir>` itself stays, with the report of that run. On yes, run the first
   block of step 6 with `<dir>` in place of `<scratch>`. On no, go on and leave it as it is.

   Done when the list command prints no line, or only dirs the user chose to keep.

4. Snapshot the target tree so integrity is verifiable afterwards, and create a per-run
   scratch dir. Echo the scratch path: shell state does not survive between commands, so
   a value you only assign is gone by the time step 5 needs it.
   `<scratch>` in steps 5-8 is that printed absolute path, and the printed commit is
   `<audited-head>`: the triage opens a fix only against the commit the audit measured.
   The dir stays under `/tmp`, not the session scratchpad: the audited suite runs in
   worktrees under it, and the long scratchpad path pushes a socket the suite binds there
   past the 108-byte limit, which fails the suite.

   ```bash
   git -C "<path>" rev-parse HEAD
   SCRATCH=$(mktemp -d /tmp/test-tests-XXXXXX) && echo "$SCRATCH" || { echo "mktemp failed — stop; do not launch without a scratch dir"; return 1 2>/dev/null || exit 1; }
   git -C "<path>" status --porcelain > "$SCRATCH/pre-status.txt"
   git -C "<path>" diff > "$SCRATCH/pre-diff.patch"
   ( cd "<path>" && git ls-files --others --exclude-standard -z | xargs -0 -r cksum ) > "$SCRATCH/pre-untracked.cksum"
   ```

   The untracked checksums matter: `git diff` is blind to untracked-file content, and a
   mutation left in an untracked production file would otherwise pass the check.

5. Invoke the **Workflow** tool:
   - `scriptPath`: `<SKILL_DIR>/workflows/test-tests.js`
   - `args`: `{ "repoRoot": "<path>", "scriptsDir": "<SKILL_DIR>/scripts", "guard": "<guard>", "level": "<level>", "scratchDir": "<scratch>" }`

   The workflow measures six axes — sensitivity (mutants must be killed),
   specificity (no-op edits must not break tests), reliability (reruns, shuffle,
   delay injection), speed, isolation (unit tests must survive losing their external
   environment), auditability (what the repository lets an audit verify) — and
   aborts *with a remediation report* rather than guessing. It aborts when:

   - the baseline run of the suite reaches the guard's time limit or memory limit
   - the suite is red
   - the suite is not green in a fresh worktree of HEAD — the report names the
     uncommitted state it needs
   - no component could be grouped for audit
   - no audited component produced a scoreable mutant or a result on another axis

   The report then tells the user exactly how to make the repo auditable.

   A missing coverage report is **not** on that list: the audit measures reachability
   itself rather than reading it out of one —
   [`references/how-the-audit-measures.md`](references/how-the-audit-measures.md).

   The audit also stops taking on new components once findings reach the workflow's
   `FINDINGS_CAP`. Components it never mutated land in `not_checked`, and the headline
   says the run was capped — `kill_rate` is then a rate over the components that ran.

6. **Verify tree integrity** — after the workflow returns *or* fails. First end what the
   run left behind:

   ```bash
   python3 "<guard>" stop-all --log "<scratch>/runs.jsonl"
   git -C "<path>" worktree list --porcelain | sed -n 's|^worktree \(<scratch>/.*\)|\1|p' \
     | xargs -r -n1 git -C "<path>" worktree remove --force
   git -C "<path>" worktree prune
   ```

   Then compare the tree with the snapshot:

   ```bash
   git -C "<path>" status --porcelain > "<scratch>/post-status.txt"
   git -C "<path>" diff > "<scratch>/post-diff.patch"
   ( cd "<path>" && git ls-files --others --exclude-standard -z | xargs -0 -r cksum ) > "<scratch>/post-untracked.cksum"
   diff "<scratch>/pre-status.txt" "<scratch>/post-status.txt" \
     && cmp -s "<scratch>/pre-diff.patch" "<scratch>/post-diff.patch" \
     && diff "<scratch>/pre-untracked.cksum" "<scratch>/post-untracked.cksum" \
     && echo "integrity: no drift" || echo "integrity: DRIFT"
   ```

   On `integrity: DRIFT`: the audit mutates only its worktrees, but the baseline and the
   isolation probe run the suite in this tree. The change is a file the suite wrote, an
   edit made beside the run, or a defect of the run. Tell the user each file that differs
   between the `pre-` and `post-` files and how; what to restore is theirs to decide. Then
   go on: the triage works from `<audited-head>` in worktrees of its own.

   Done when `git -C "<path>" worktree list` shows no entry under `<scratch>`, the
   integrity line is printed, and on `DRIFT` the user has the list of files.

7. Relay the report. The workflow returns
   `{ report: { verdict, headline, scores, findings[], proposals[], … }, raw, … }`,
   under `result` in its task output file — surface `.report` in full, and do not
   re-derive or soften it. Also save it as markdown to `<scratch>/test-tests-report.md`
   (outside the repo) and state that path. For a "did you
   really check X?" follow-up, answer from the evidence in `raw` and
   `<scratch>/runs.jsonl`, never from the report alone, and say what it does not settle;
   for a new run, give the user `/project-auto-work:test-tests` to type.

   Read [`references/how-the-audit-measures.md`](references/how-the-audit-measures.md)
   before you explain one of these results or answer how the audit reached it:
   - a site no test reaches, or an `inconclusive` site
   - a `runaway_mutants` count above zero
   - a component or a coverage-truth probe whose runs bypassed the guard
   - a coverage command proven to under-report
   - a unit test that fails once its environment is denied

8. **Triage** — after the step-6 integrity check, never before it. Follow
   `<SKILL_DIR>/../../references/triage.md` (plugin-root layout: `../..` is correct)
   with `<tool>` = `test-tests`. Done when its summary table has an outcome for every
   item; where that file skips the triage, when the items are relayed as it says; where
   a step stops the triage, when the reason it stopped is stated and the items are
   relayed as `decision-split.md` describes.

Where the workflow cannot launch, report that and stop: only the workflow audits. If
`result` holds an object with `error` and no `report` (bad arguments, or the baseline
agent died), relay the error verbatim, state that the audit did not run, and do not improvise
findings — still run all of step 6. When the error carries `got`, the
run never started: surface `got.keys`, the arguments that arrived. A null `report`
with no `error` means the abort-report or synthesis agent died: say so, and relay
`abort_reason` where set, else `raw`, as not synthesized.

## Not covered

Reading-based judgment about tests — whether a mock hides the failure path nobody tests,
whether an expensive test covers a risk a fast one cannot, whether the test code is
maintainable → `/project-review:project-review-codebase` (needs the separate
`project-review` plugin), which reviews test code across its consistency, structure and
architecture dimensions. Any test beyond one that kills a
settled survivor → filed in taskmgr by the triage, for the user to do.
