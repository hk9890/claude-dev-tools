export const meta = {
  name: 'test-tests',
  description: 'Empirical test-suite strength audit: baseline → grouping → coverage-truth and isolation probes → per-component mutation/reachability/no-op/rerun/delay probes → verify → synthesis',
  whenToUse: 'Launched by the /project-auto-work:test-tests skill. Proves whether a test suite detects bugs (mutation kill rate), stays quiet on non-bugs, is flake-free, runs fast, and whether its unit tests are really isolated. It measures for itself which lines the tests execute, so a coverage report is an optional input, never a prerequisite. Reports and proposes; never keeps an edit.',
  phases: [
    { title: 'Baseline', detail: 'test command, clean run with its time and peak memory, optional coverage, unit split, workspace probe' },
    { title: 'Grouping', detail: 'components: prod slice + tests + selector + churn' },
    { title: 'Hermeticity', detail: 'same slice twice in parallel — safe to parallelize?' },
    { title: 'Probes', detail: 'coverage-truth mutants (only where the repo has a coverage command) + unit-isolation denial run' },
    { title: 'Workers', detail: 'per component: slice limits, reruns, mutants, reachability probes, no-ops, delays, integrity, guard check' },
    { title: 'Verify', detail: 'refute survivors as equivalent mutants (level=high|ultra only)' },
    { title: 'Synthesis', detail: 'scores, verdict, findings, proposals, checked/not-checked' },
  ],
}

// args: { repoRoot, scriptsDir, guard, level?, scratchDir? }

// ---------------------------------------------------------------------------
// Pure helpers — no runtime globals, so the abort gates, dials and scoreability
// guard are reachable without launching a multi-agent run (each of which mutates
// production code). Unit-tested via
// tests/project-auto-work/script-tests/test-test-tests.js.
// ---------------------------------------------------------------------------

// The depth vocabulary is shared with test-app:
// one argument name, one token set, so a token learned at one skill means the same
// thing at the next.
const LEVELS = ['low', 'medium', 'high', 'ultra']

// Dials per level (design §8). Verify pass only at the deepest rung; one rerun uses the
// runner's shuffle flag at every level when the baseline discovered one.
// T and `denial` are the two audit-wide probes: T mutants test whether the repo's coverage
// command tells the truth, and `denial` runs the declared unit slice with its external
// environment denied. Both are per AUDIT, not per component — "does the coverage command
// under-report" and "are the unit tests isolated" are properties of the repository, and
// paying for them per component would multiply the suite's own runtime for one answer.
// T is spent only where the repository HAS a coverage command; without one there is no
// claim to check, and the audit's own reachability probes cover the same ground per site.
// The reachability probe itself takes no dial: it runs once per SURVIVING mutant at every
// level, because a survivor nobody can interpret is not a measurement.
const DIALS = {
  low:    { components: 3,  K: 3, M: 0, D: 0, R: 2, T: 0, denial: false, hermeticity: false, verify: false },
  medium: { components: 8,  K: 5, M: 2, D: 1, R: 3, T: 3, denial: true,  hermeticity: true,  verify: false },
  high:   { components: 12, K: 8, M: 3, D: 2, R: 5, T: 5, denial: true,  hermeticity: true,  verify: true },
}

// `ultra` belongs to the shared vocabulary, but this audit's deepest dials are `high`'s:
// its cost is dominated by the suite's own runtime, not by a refutation pass, so ultra
// runs the high dials rather than inventing a rung with no extra measurement behind it.
const LEVEL_DIALS = { low: 'low', medium: 'medium', high: 'high', ultra: 'high' }

function dialFor(level) {
  return DIALS[LEVEL_DIALS[level] || 'medium']
}

// Finding-shaped worker output that stops the audit taking on further components. The dials
// already bound effort; this bounds *output*, so a suite weak enough to survive most of its
// mutants does not return a report too long to act on in one pass. Components never started
// land in not_checked, and the headline says the audit was capped — kill_rate is then a rate
// over the components that DID run, which is only honest if the reader is told.
const FINDINGS_CAP = 20

// A proxy for "how many findings will synthesis draw from this worker": surviving mutants,
// flaky tests, and no-ops that broke a test. Counted after the verify stage, so survivors
// an adversarial pass already refuted are not counted toward the cap. A RUNAWAY mutant is
// no finding: the guard ended its run, so it measured nothing about the tests.
function findingSignals(workerResult) {
  if (!workerResult) return 0
  const survivors = (workerResult.mutants || []).filter(m => m && m.outcome === 'SURVIVED').length
  const flakes = (workerResult.flakes || []).length
  const brittle = (workerResult.noops || []).filter(n => n && n.broke).length
  return survivors + flakes + brittle
}

// Normalize the incoming `args` value into the audit's configuration, and reject an
// unusable one before anything mutates a file.
// Defensive: the runtime may hand `args` over as a JSON *string* rather than a parsed
// object (observed in practice). A string has no `.repoRoot`, so reading it directly
// would leave every field undefined.
function normalizeArgs(rawArgs) {
  let parsed = rawArgs
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch { parsed = {} }
  }
  parsed = parsed || {}

  const repoRoot = String(parsed.repoRoot || '')
  const scriptsDir = String(parsed.scriptsDir || '')
  const guard = String(parsed.guard || '')
  const raw = String(parsed.level || '').toLowerCase()
  const level = LEVELS.includes(raw) ? raw : 'medium'

  // SKILL.md mints this per run with mktemp; the worktree paths below are indexed, not
  // unique, so the bare default is safe for one run at a time only.
  // Require absolute. This value is interpolated into `git worktree add` and
  // `git worktree remove --force`, and workers `mkdir -p` it — a relative value (an
  // unsubstituted "<SCRATCH>" placeholder is truthy and slips past a falsy check) would
  // put all of that inside the repository under audit.
  const scratchDir = String(parsed.scratchDir || '/tmp/test-tests-scratch')

  let error = null
  if (!repoRoot || !scriptsDir || !guard) {
    error = 'missing required args: repoRoot, scriptsDir and guard must all be set'
  } else if (!repoRoot.startsWith('/')) {
    // An unsubstituted "<…>" placeholder from the SKILL.md args template is a non-empty
    // string, so a truthiness check passes it through — and this workflow interpolates
    // repoRoot into `git -C <root> worktree add`, then mutates production files under it.
    error = `repoRoot must be an absolute path (got ${JSON.stringify(repoRoot)}) — worktrees are created off it and production files are mutated under it`
  } else if (!scriptsDir.startsWith('/')) {
    error = `scriptsDir must be an absolute path (got ${JSON.stringify(scriptsDir)}) — it is interpolated into the coverage validator command`
  } else if (!guard.startsWith('/')) {
    error = `guard must be an absolute path (got ${JSON.stringify(guard)}) — every suite run is started through it, and nothing runs without its limits`
  } else if (!scratchDir.startsWith('/')) {
    error = `scratchDir must be an absolute path (got ${JSON.stringify(scratchDir)}) — worktrees and the run log are created there, outside the repo`
  }

  return {
    repoRoot,
    scriptsDir,
    level,
    dial: dialFor(level),
    scratchDir,
    // Echoed on a bail-out: the error names the expected keys, so without the keys
    // that actually arrived a caller who sent `scripts_dir` cannot tell which one is wrong.
    receivedKeys: Object.keys(parsed),
    validateTool: `python3 "${scriptsDir}/validate-coverage-summary.py"`,
    guardTool: `python3 "${guard}"`,
    runLog: `${scratchDir}/runs.jsonl`,
    // Trailing slash tolerated: without
    // it a scriptsDir ending in "/" yields a doubled separator in the schema path.
    schemaRef: `${scriptsDir.replace(/\/scripts\/?$/, '')}/references/coverage-summary-schema.md`,
    error,
  }
}

// The time limit of a run nobody has measured yet. The agents' shell tool moves a command
// to the background at its own timeout, 600 s at most, and leaves it running: this limit
// leaves the guard time to end the run and print its verdict line before that.
const FIRST_RUN_TIME_S = 560

// The limits of a run nobody has measured yet. `memory` is 'auto', half of the available
// memory, for the baseline run, and `<n>M` for a run that takes a share of it.
function firstRunLimits(memory) {
  return `--time ${FIRST_RUN_TIME_S} --memory ${memory}`
}

// The memory one of `jobs` runs at once may take. It is a share of the limit the baseline
// run had, not of the memory that is free later: runs that are active then have taken
// theirs already, and would be counted twice.
function shareMb(baseline, jobs) {
  return Math.floor(baseline.memory_limit_mb / jobs)
}

// What the full suite took in a fresh worktree, where every mutant runs: a build from
// nothing and files written to a /tmp in memory cost there what the live tree hides.
function worktreeCost(baseline) {
  return {
    wall_s: Math.max(baseline.wall_s, baseline.worktree_wall_s || 0),
    peak_mb: Math.max(baseline.peak_mb, baseline.worktree_peak_mb || 0),
  }
}

function guardedRun(cfg, label, limits) {
  return `${cfg.guardTool} run --log ${cfg.runLog} --label ${label} ${limits} -- bash -c '<command line>'`
}

// What every agent that runs the suite is told about the guard. One unbounded run of a
// mutant that loops can take all memory of the machine, so no prompt names a bare run.
function guardRules(cfg) {
  return `GUARDED RUNS: start every run of the suite, a slice, the coverage command or a probe through the guard. It holds the run to a time limit and a memory limit, and ends every process the run started:\n` +
    `  ${guardedRun(cfg, '<label>', '--time <seconds> --memory <limit>')}\n` +
    `Start it from the directory the command line needs as its working directory, and give each run the label its step names. ` +
    `A command line that holds a single quote goes into a script file, and the guard runs that: \`-- bash ${cfg.scratchDir}/<label>.sh\`. ` +
    `Its last stdout line is the verdict line: \`bounded-run: verdict=<ok|failed|timeout|oom> rc=<n> wall_s=<x> peak_mb=<n> limit_s=<n> limit_mb=<n> label=<label>\`. ` +
    `To keep the output, pipe the guard command itself (\`... 2>&1 | tee <log file>\`): a pipe inside the guarded command line hides the exit code of the suite from the guard. ` +
    `Read the result of a run from that line: ok is exit code 0, failed is any other exit code, timeout and oom mean the guard ended the run at a limit. ` +
    `Set the timeout of the shell tool call to 600000 ms, its maximum: at its own timeout that tool moves the command to the background and leaves it running. ` +
    `Where the tool moves the guard to the background, the run goes on under its limits: wait for the end record of that label in ${cfg.runLog} and read verdict, rc, wall_s, peak_mb and limit_mb from it. Each label runs once: a run you must make again takes its label with \`-redo\` added. ` +
    `A run that has ended with no verdict line and no end record started nothing: stop and report its message.`
}

// How an agent turns one measured run into the limits of all its later runs.
function limitsStep(cfg, wall, peakMb, share) {
  return `LIMITS: run \`${cfg.guardTool} limits --wall ${wall} --peak-mb ${peakMb} --share-mb ${share}\` once. It prints \`time=<s> memory_mb=<n>\`: every later guarded run of yours takes \`--time <s> --memory <n>M\`.`
}

// The number of workers that run at once: as many as the baseline's memory limit holds at
// the limit `bounded-run.py limits` gives a run as large as the whole suite.
function workerJobs(parallelWorkers, componentCount, baseline) {
  if (!parallelWorkers) return 1
  const perRunMb = Math.max(1024, 2 * worktreeCost(baseline).peak_mb)
  return Math.max(1, Math.min(componentCount, Math.floor(baseline.memory_limit_mb / perRunMb)))
}

// The mutant runs with label prefix `prefix` that the run log does not prove went through
// the guard: a label of the wrong form, a label used twice, or one the guard's check found
// no end record for.
function unprovenRuns(mutants, prefix, missing) {
  const form = new RegExp(`^${prefix}-m\\d+(-redo\\d*)*$`)
  const labels = (mutants || []).map(m => String((m && m.run_label) || '(none)'))
  return labels.filter((l, i) => !form.test(l) || labels.indexOf(l) !== i || missing.includes(l))
}

// Why the mutant runs are not all proven guarded, or '' where they are. `check` is the
// guard-check agent's answer, null where that agent died.
function guardBypass(mutants, prefix, check) {
  if (!check || !Array.isArray(check.missing)) {
    return 'the guard check did not complete, so its mutant runs are not proven to have run under limits'
  }
  const unproven = unprovenRuns(mutants, prefix, check.missing)
  return unproven.length ? `its mutant runs bypassed the guard: the run log proves no guarded run for ${unproven.join(', ')}` : ''
}

// A worker whose mutant runs are not all proven guarded measured nothing the report may use.
function applyGuardCheck(workerResult, idx, check) {
  const reason = guardBypass(workerResult.mutants, `w${idx}`, check)
  return reason
    ? { ...workerResult, audited: false, not_audited_reason: reason, mutants: [], noops: [], delays: [], flakes: [] }
    : workerResult
}

// The same for the coverage-truth probe: its mutants leave the result, so none caps the verdict.
function applyTruthGuardCheck(truth, check) {
  const reason = guardBypass(truth.mutants, 'truth', check)
  return reason ? { ...truth, ran: false, mutants: [], skipped_reason: reason } : truth
}

// Which abort gate the measured baseline trips, or null to proceed. ORDER MATTERS: a
// baseline the guard ended reports green=false too, so the limit gates must be evaluated
// before the red gate or every slow suite would be reported as a failing one.
function baselineAbort(baseline) {
  if (baseline.run_verdict === 'timeout') {
    return {
      reason: `suite too slow to audit — the baseline run did not finish within ${FIRST_RUN_TIME_S} s`,
      evidence:
        `Command: ${baseline.test_cmd}\nBaseline run: ended by the guard at its time limit (${FIRST_RUN_TIME_S} s), so its pass/fail state is unknown\n` +
        `Filter syntax: ${baseline.filter_syntax || 'none found'} (can_slice=${baseline.can_slice})\n` +
        `Slowest tests (from baseline timing data): ${baseline.slow_tests || 'not captured'}`,
      remediation: 'Speed the suite up, or scope the audit to a subdirectory with its own faster suite; the slowest tests in the evidence are the first candidates to exclude from the audited command.',
    }
  }
  if (baseline.run_verdict === 'oom') {
    return {
      reason: 'suite needs more memory than the audit can give one run on this machine',
      evidence:
        `Command: ${baseline.test_cmd}\nBaseline run: ended by the guard at its memory limit (half of the available memory; peak ${baseline.peak_mb} MB), so its pass/fail state is unknown\n` +
        `Notes: ${baseline.notes || '(none)'}`,
      remediation: 'Free memory on this machine, or scope the audit to a subdirectory whose suite needs less; where the suite starts services, name the one that holds the memory.',
    }
  }
  if (!baseline.green) {
    return {
      reason: 'suite is red at baseline — unauditable',
      evidence: `Command: ${baseline.test_cmd}\nFailures:\n${baseline.red_details || '(none captured)'}`,
      remediation: 'Fix or quarantine the failing tests so the suite is green, then re-run the audit. Name each failing test and the quarantine/skip mechanism this runner supports.',
    }
  }
  if (!baseline.worktree_ok) {
    return {
      reason: 'suite does not run in a fresh worktree — the audit mutates code only there',
      evidence:
        `Command: ${baseline.test_cmd}\nGreen in the live tree, not in a worktree of HEAD.\n` +
        `Uncommitted state the suite needs: ${baseline.worktree_fail_reason || '(not diagnosed)'}\n` +
        `Repair the workspace probe tried: ${baseline.worktree_setup || 'none'}`,
      remediation: 'Name each piece of uncommitted state in the evidence (a gitignored file, a build output, an installed dependency, a local config) and the one change that gives it to a fresh worktree: commit it, generate it in the test setup, or document the command that creates it.',
    }
  }
  // Coverage is deliberately NOT a gate. The audit measures reachability itself, one throw
  // probe per surviving mutant, so a repo with no coverage command is fully auditable — it
  // only loses the site-ranking hint and the coverage-truth probe, and both absences are
  // reported rather than hidden.
  return null
}

// Reachability as the workers measured it. A KILLED mutant proves its line executes; a
// SURVIVED one is followed by a throw probe at the same site, and only that settles whether
// the survivor is a blind assertion or code no test runs at all. Pure so the ratio the
// verdict cap keys on is testable without an audit run.
function reachabilitySummary(workers) {
  const all = (workers || []).filter(w => w && w.audited).flatMap(w => w.mutants || [])
  // A RUNAWAY mutant is no mutation site: the guard ended its run, so the run proved
  // nothing about the line or the tests. It is counted on its own.
  const mutants = all.filter(m => !(m && m.outcome === 'RUNAWAY'))
  const unreached = mutants.filter(m => m && m.reached === 'no').length
  const inconclusive = mutants.filter(m => m && m.reached === 'inconclusive').length
  // `sites`, not `probed`: it counts every mutation site at an audited component, killed
  // mutants included. Only survivors earn a throw probe, so "probed" would read as the
  // smaller number and make the cap's share look larger than it is.
  const killed = mutants.filter(m => m && m.outcome === 'KILLED').length
  // A survivor no test reaches measures missing tests, not weak ones, so it leaves the rate.
  const scored = killed + mutants.filter(m => m && m.outcome === 'SURVIVED' && m.reached !== 'no').length
  const kill_rate = scored ? Math.round(killed / scored * 1000) / 1000 : null
  return { sites: mutants.length, unreached, inconclusive, reached: mutants.length - unreached - inconclusive, runaway: all.length - mutants.length, killed, scored, kill_rate }
}

// kill_rate excludes sites no test reaches, so a suite that executes almost nothing can post
// a perfect rate over a handful of sites. Past this share of all mutation sites the top
// verdict is off the table and the headline has to say why. The same share of RUNAWAY
// mutants, which kill_rate excludes too, caps it the same way.
const UNREACHED_CAP_RATIO = 1 / 3

function allRunaway(mutants) {
  return (mutants || []).length > 0 && mutants.every(m => m.outcome === 'RUNAWAY')
}

// Guard the score's denominator, not just the component count. kill_rate is killed over
// total mutants across AUDITED components; that is 0/0 whenever no audited component
// carries a scoreable mutant, which includes a worker reporting audited=true with an empty
// mutants array or with RUNAWAY mutants only. Synthesis would still be asked for a verdict and the schema permits any of them,
// so a confident one could be reported on no evidence. The other three axes can carry
// findings even with no scoreable mutant and are real measurements, so only the case where
// EVERY axis is empty aborts. Returns null when there is something to score.
function scoreabilityAbort(workers) {
  const audited = workers.filter(w => w && w.audited)
  const mutants = audited.reduce((n, w) => n + (w.mutants || []).filter(m => m && m.outcome !== 'RUNAWAY').length, 0)
  const otherAxis = audited.reduce((n, w) => n +
    ((w.flakes && w.flakes.length) || 0) +
    ((w.noops && w.noops.length) || 0) +
    ((w.delays && w.delays.length) || 0), 0)
  if (mutants > 0 || otherAxis > 0) return null

  // Two distinct ways to get here, and only one of them means nobody finished:
  //  - no worker completed the protocol at all; or
  //  - workers completed but hold no mutant — at the deepest level the verify stage
  //    removes refuted equivalent mutants, so a component whose mutants were all refuted
  //    ends audited with an empty array.
  // Name whichever actually happened; a fixed string would be false in the second case.
  const reason = audited.length === 0
    ? 'no component completed the protocol, so nothing was measured'
    : 'every audited component finished with no scoreable mutant and no finding on any other axis'
  // One line per worker, not just the incomplete ones: with audited-but-empty workers a
  // filter on !audited yields an empty block while the counts above say otherwise.
  const perWorker = workers
    .map(w => w.audited
      ? `  ${w.component}: audited, 0 scoreable mutants${w.notes ? ` — ${w.notes}` : ''}`
      : `  ${w.component}: not audited — ${w.not_audited_reason || 'no reason reported'}`)
    .join('\n')
  return { reason, perWorker, auditedCount: audited.length }
}

// Everything the audit did NOT measure, so the report can say so out loud instead of
// letting a capped or skipped axis read as a clean one.
function notCheckedList({ level, dial, baseline, components, workerResults, skippedComponents, cappedComponents, probes }) {
  const capped = new Set(cappedComponents || [])
  return [
    ...skippedComponents.map(n => `component ${n} — beyond the level=${level} cap`),
    ...[...capped].map(n => `component ${n} — never audited: the run had already reached ${FINDINGS_CAP} findings`),
    ...components.filter((c, i) => !workerResults[i] && !capped.has(c.name)).map(c => `component ${c.name} — worker agent failed`),
    ...(baseline.shuffle_flag ? [] : ['test-order shuffle — the runner has no native shuffle flag']),
    ...(dial.verify ? [] : ['equivalent-mutant verification — runs at level=high and level=ultra only; survivors are candidates']),
    ...(dial.hermeticity ? [] : ['hermeticity probe — skipped at level=low; workers were serialized instead']),
    ...(dial.M === 0 ? ['specificity (no-op probes) — skipped at level=low'] : []),
    ...(dial.D === 0 ? ['delay injection — skipped at level=low'] : []),
    ...(dial.T === 0 ? ['coverage-truth probe — skipped at level=low; any coverage report the repo has was taken on trust'] : []),
    // An absent coverage report costs the audit a site-ranking hint and the coverage-truth
    // probe, nothing more — but a reader who is not told will assume both happened.
    // The condition must match the orchestration's `coverageOn` exactly: obtained=true with
    // no summary_file leaves nothing to read, so the audit skips both and this must say so.
    ...(baseline.coverage && baseline.coverage.obtained && baseline.coverage.summary_file
      ? []
      : ['repository coverage report — no mutation site was ranked by one and no untested_churn was derived; reachability was measured per site instead']),
    ...(dial.denial ? [] : ['unit-isolation denial probe — skipped at level=low']),
    // A probe that was budgeted but could not run says so with its own reason: a missing
    // measurement must not read as a passing one.
    ...(probes && probes.truth_skipped ? [`coverage-truth probe — ${probes.truth_skipped}`] : []),
    ...(probes && probes.denial_skipped ? [`unit-isolation denial probe — ${probes.denial_skipped}`] : []),
    ...(workerResults || []).filter(w => w && w.audited && allRunaway(w.mutants))
      .map(w => `sensitivity of component ${w.component} — the guard ended the run of every mutant, so none is scored`),
    ...(baseline.outside_guard ? [`the memory limit and the time limit of ${baseline.outside_guard} — it does the suite's work outside the guard, so nothing bounded it`] : []),
    ...(baseline.dirty_tree ? ['uncommitted working-tree changes — the audit measures HEAD, in worktrees'] : []),
  ]
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const BASELINE_SCHEMA = {
  type: 'object',
  properties: {
    test_cmd: { type: 'string' },
    cmd_source: { type: 'string' },
    green: { type: 'boolean' },
    red_details: { type: 'string' },
    // The four below are read off the guard's verdict line of the baseline run.
    run_verdict: { type: 'string', enum: ['ok', 'failed', 'timeout', 'oom'] },
    wall_s: { type: 'number' },
    peak_mb: { type: 'number' },
    memory_limit_mb: { type: 'number' },
    // The container runtime, build daemon or service the test command hands its work to.
    outside_guard: { type: 'string' },
    slow_tests: { type: 'string' },
    // OPTIONAL. obtained=false is a normal outcome: it costs the audit the site-ranking
    // hint and the coverage-truth probe, and nothing else. The audit proves reachability
    // for itself, per site, with a throw probe.
    coverage: {
      type: 'object',
      properties: {
        obtained: { type: 'boolean' },
        producer_cmd: { type: 'string' },
        producer_source: { type: 'string' },
        summary_file: { type: 'string' },
        pct: { type: 'number' },
        validation_errors: { type: 'string' },
        how_to_enable: { type: 'string' },
      },
      required: ['obtained'],
    },
    // The repository's own declaration of which tests are unit tests, discovered the same
    // way as the test command. The denial probe runs against unit_selector; deny_recipe is
    // how this repo's external dependencies are taken away.
    // external_env is what makes the probe honest: it lists the environment variables the
    // PRODUCTION CODE actually reads that name an external dependency. A repo whose code
    // reads none has nothing to deny, and a denied run there would pass while proving
    // nothing — so the probe reports that it did not run rather than returning a clean
    // isolation result. Verified against two real repos where exactly this happens.
    unit_split: {
      type: 'object',
      properties: {
        declared: { type: 'boolean' },
        unit_selector: { type: 'string' },
        external_env: { type: 'array', items: { type: 'string' } },
        deny_recipe: { type: 'string' },
        source: { type: 'string' },
        why_not: { type: 'string' },
      },
      required: ['declared'],
    },
    shuffle_flag: { type: 'string' },
    filter_syntax: { type: 'string' },
    can_slice: { type: 'boolean' },
    worktree_ok: { type: 'boolean' },
    worktree_setup: { type: 'string' },
    worktree_wall_s: { type: 'number' },
    worktree_peak_mb: { type: 'number' },
    worktree_fail_reason: { type: 'string' },
    dirty_tree: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: ['test_cmd', 'green', 'run_verdict', 'wall_s', 'peak_mb', 'memory_limit_mb', 'coverage', 'unit_split', 'can_slice', 'worktree_ok', 'dirty_tree'],
}

const COMPONENTS_SCHEMA = {
  type: 'object',
  properties: {
    components: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          prod_paths: { type: 'array', items: { type: 'string' } },
          test_selector: { type: 'string' },
          est_runtime_s: { type: 'number' },
          coverage_pct: { type: 'number' },
          churn_rank: { type: 'integer' },
        },
        required: ['name', 'prod_paths', 'test_selector'],
      },
    },
    // Uncovered code in the most-churned production files, taken from the REPOSITORY'S OWN
    // coverage report. Derived, not probed: both inputs are already on disk, so this costs
    // no suite run — and it is churn-ranked, never risk-ranked, which is why it carries no
    // severity downstream. Empty when the repo exposes no coverage command; the audit's own
    // proven-unreached sites are the measured counterpart, and those do carry findings.
    untested_churn: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          uncovered_ranges: { type: 'string' },
          uncovered_lines: { type: 'integer' },
          churn_commits: { type: 'integer' },
        },
        required: ['path', 'uncovered_ranges'],
      },
    },
    rationale: { type: 'string' },
  },
  required: ['components', 'untested_churn'],
}

const HERMETICITY_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    output_digest: { type: 'string' },
    symptoms: { type: 'string' },
  },
  required: ['passed', 'output_digest'],
}

// The coverage-truth probe mutates lines the coverage summary calls UNCOVERED. Only one of
// its two outcomes carries information: a KILLED mutant proves the coverage command
// under-reports, and every mutation site in the whole audit was drawn from that data. A
// SURVIVED mutant restates what the coverage summary already said, so it is discarded, and
// a RUNAWAY one (the guard ended its run) says nothing about the coverage claim.
const COVERAGE_TRUTH_SCHEMA = {
  type: 'object',
  properties: {
    ran: { type: 'boolean' },
    skipped_reason: { type: 'string' },
    mutants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          diff: { type: 'string' },
          why_suspected: { type: 'string' },
          run_label: { type: 'string' },
          outcome: { type: 'string', enum: ['KILLED', 'SURVIVED', 'RUNAWAY'] },
          killed_by: { type: 'string' },
        },
        required: ['file', 'line', 'diff', 'why_suspected', 'run_label', 'outcome'],
      },
    },
    integrity_ok: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: ['ran', 'integrity_ok'],
}

// The denial probe runs the repo's declared unit slice with its external environment taken
// away. A test that fails only because the environment is gone is an integration test
// wearing a unit-test label.
const DENIAL_SCHEMA = {
  type: 'object',
  properties: {
    ran: { type: 'boolean' },
    skipped_reason: { type: 'string' },
    unit_selector: { type: 'string' },
    deny_recipe: { type: 'string' },
    failures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          test: { type: 'string' },
          error: { type: 'string' },
          resource: { type: 'string' },
        },
        required: ['test', 'error'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['ran'],
}

const WORKER_SCHEMA = {
  type: 'object',
  properties: {
    component: { type: 'string' },
    audited: { type: 'boolean' },
    not_audited_reason: { type: 'string' },
    slice_wall_s: { type: 'number' },
    flakes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { test: { type: 'string' }, symptom: { type: 'string' } },
        required: ['test', 'symptom'],
      },
    },
    mutants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          diff: { type: 'string' },
          // Recorded so the report can tell a thorough mutant mix from a lazy one, and so
          // the boundary rule in the worker prompt is checkable after the fact.
          operator: {
            type: 'string',
            enum: ['negate-condition', 'flip-comparison', 'boundary-constant', 'delete-guard',
              'swap-args', 'replace-constant', 'logic-operator', 'delete-statement', 'return-constant'],
          },
          stated_behavior_change: { type: 'string' },
          // The label of the mutant's guarded run, w<worker index>-m<k>. The guard-check
          // agent looks each one up in the run log: a mutant run with no end record there
          // did not go through the guard.
          run_label: { type: 'string' },
          // RUNAWAY: the guard ended the run at its time or memory limit. It leaves
          // kill_rate on both sides, gets no reachability probe and is no finding.
          outcome: { type: 'string', enum: ['KILLED', 'SURVIVED', 'RUNAWAY'] },
          killed_by: { type: 'string' },
          implication: { type: 'string' },
          // What replaces the coverage report, measured per site instead of trusted. A KILLED
          // mutant carries 'yes' for free — a test failed on it, so the line ran. A SURVIVED
          // one earns its value from a throw probe at the same site: 'yes' makes it a blind
          // assertion, 'no' makes it untested code, 'inconclusive' means the probe could not
          // decide (the throw broke the build, or a broad catch could have swallowed it).
          reached: { type: 'string', enum: ['yes', 'no', 'inconclusive'] },
          reach_evidence: { type: 'string' },
        },
        required: ['file', 'line', 'diff', 'operator', 'stated_behavior_change', 'run_label', 'outcome', 'reached'],
      },
    },
    noops: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          diff: { type: 'string' },
          broke: { type: 'boolean' },
          broken_tests: { type: 'array', items: { type: 'string' } },
        },
        required: ['file', 'diff', 'broke'],
      },
    },
    delays: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          broke: { type: 'boolean' },
          broken_tests: { type: 'array', items: { type: 'string' } },
        },
        required: ['file', 'line', 'broke'],
      },
    },
    integrity_ok: { type: 'boolean' },
    notes: { type: 'string' },
  },
  required: ['component', 'audited', 'integrity_ok'],
}

const GUARD_CHECK_SCHEMA = {
  type: 'object',
  properties: { missing: { type: 'array', items: { type: 'string' } } },
  required: ['missing'],
}

const VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    refuted: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: ['refuted'],
}

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['strong', 'adequate', 'weak', 'untrustworthy', 'not-auditable'] },
    headline: { type: 'string' },
    scores: {
      type: 'object',
      properties: {
        kill_rate: { type: 'number' },
        runaway_mutants: { type: 'integer' },
        brittle_breaks: { type: 'integer' },
        flaky_tests: { type: 'integer' },
        timing_sensitive: { type: 'integer' },
        coverage_truth_kills: { type: 'integer' },
        unreached_sites: { type: 'integer' },
        mislabelled_unit_tests: { type: 'integer' },
        suite_wall_s: { type: 'number' },
      },
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          // Unique within one report; proposals point at it through related_finding_id.
          id: { type: 'string' },
          axis: { type: 'string', enum: ['sensitivity', 'specificity', 'reliability', 'timing', 'speed', 'isolation', 'auditability'] },
          // What the finding is about, named so a later run names the same thing the same
          // way: the triage step builds its cross-run dedup key from axis + subject.
          subject: { type: 'string' },
          // file:line of the mutation or delay site, as the worker recorded it, so the triage
          // step can find the mutant diff in raw.workers.
          site: { type: 'string' },
          component: { type: 'string' },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          observation: { type: 'string' },
          evidence: { type: 'string' },
          implication: { type: 'string' },
          candidate: { type: 'boolean' },
        },
        required: ['id', 'axis', 'subject', 'severity', 'observation', 'evidence', 'implication', 'candidate'],
      },
    },
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          rationale: { type: 'string' },
          // The id of the finding this proposal acts on.
          related_finding_id: { type: 'string' },
          // Settled or open — the vocabulary is defined once in references/decision-split.md.
          decision: { type: 'string', enum: ['settled', 'open'] },
          // Where the decision lands. The triage step files an open cross-cutting proposal
          // as a kind:design task, and an open local one as a bug or chore.
          scope: { type: 'string', enum: ['local', 'cross-cutting'] },
          // The three below are what an open decision needs to be answerable by someone who
          // did not watch the audit. Required in practice when decision is 'open' — JSON
          // Schema cannot express that conditional, so the synthesis prompt states it.
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          recommendation: { type: 'string' },
        },
        required: ['action', 'rationale', 'related_finding_id', 'decision', 'scope'],
      },
    },
    components: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          kill_rate: { type: 'number' },
          flakes: { type: 'integer' },
          brittle: { type: 'integer' },
          slice_wall_s: { type: 'number' },
          audited: { type: 'boolean' },
        },
        required: ['name', 'audited'],
      },
    },
    // Derived from the REPOSITORY'S OWN coverage report and git churn, never probed — so it
    // is a section of the report, not a finding: in a report where every finding is backed
    // by a probe that ran, a severity here would break that contract. Empty when the repo
    // exposes no coverage command.
    untested_churn: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          uncovered_ranges: { type: 'string' },
          uncovered_lines: { type: 'integer' },
          churn_commits: { type: 'integer' },
        },
        required: ['path', 'uncovered_ranges'],
      },
    },
    checked: { type: 'string' },
    not_checked: { type: 'array', items: { type: 'string' } },
  },
  required: ['verdict', 'headline', 'findings', 'proposals', 'checked', 'not_checked'],
}

// Expose the pure helpers to any module loader (the Node unit tests in
// tests/project-auto-work/script-tests use this). Assigned before the orchestration below
// so it is reached whichever path that takes.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { shareMb, worktreeCost, normalizeArgs, dialFor, baselineAbort, scoreabilityAbort, notCheckedList, findingSignals, reachabilitySummary,
    firstRunLimits, guardedRun, guardRules, limitsStep, workerJobs, unprovenRuns, applyGuardCheck, applyTruthGuardCheck, FIRST_RUN_TIME_S, WORKER_SCHEMA, COVERAGE_TRUTH_SCHEMA, LEVELS, DIALS, FINDINGS_CAP, UNREACHED_CAP_RATIO, REPORT_SCHEMA }
}

// ---------------------------------------------------------------------------
// Orchestration — runs only under the Workflow runtime, which injects the `agent`
// hook (plus args/log/parallel/pipeline/phase). Without that hook the runtime
// contract is broken, so we throw rather than silently no-op (see the else).
// ---------------------------------------------------------------------------

if (typeof agent === 'function') {
  const cfg = normalizeArgs(args)
  if (cfg.error) {
    // A bail-out return surfaces to the harness as status:completed, so echo what we
    // received to make the failure diagnosable rather than a silent no-op.
    log(`test-tests: ${cfg.error} (args arrived as type "${typeof args}", keys: ${cfg.receivedKeys.join(', ') || 'none'})`)
    return { error: cfg.error, got: { type: typeof args, keys: cfg.receivedKeys, repoRoot: cfg.repoRoot } }
  }

  const { repoRoot, level, dial, scratchDir, validateTool, schemaRef, guardTool, runLog } = cfg
  const GUARD_RULES = guardRules(cfg)
  const ENDED_BY_GUARD = 'a verdict of timeout or oom'

  // ── Abort helper — every abort IS a report (remediation proposals filled in).

  const abortReport = async (reason, evidence, remediationHint) => {
    phase('Synthesis')
    const report = await agent(
      `The test-suite strength audit of ${repoRoot} could not run. Produce the abort report — ` +
      `it is a REMEDIATION report, not an error message: the proposals must tell the user exactly ` +
      `how to make this repo auditable.\n\n` +
      `Abort reason: ${reason}\n` +
      `Evidence:\n${evidence}\n` +
      `Remediation direction: ${remediationHint}\n\n` +
      `Rules: verdict is '${reason.startsWith('suite is red') ? 'untrustworthy' : 'not-auditable'}'. ` +
      `One finding on axis '${reason.startsWith('suite is red') ? 'reliability' : 'auditability'}' (id "F1", subject "${reason}", severity blocker, candidate false) carrying the evidence verbatim. ` +
      `Each proposal is one concrete action with its exact command or edit where derivable from the evidence ` +
      `(e.g. the failing test to quarantine, the slow tests to exclude from the audited command), ` +
      `with decision "settled" (the audit cannot happen until it is done, so there is nothing to weigh), related_finding_id "F1" and scope "local". ` +
      `checked describes the little that WAS done; not_checked lists every audit axis that never ran.`,
      { label: 'abort-report', phase: 'Synthesis', schema: REPORT_SCHEMA }
    )
    return { repoRoot, level, aborted: true, abort_reason: reason, report, scratchDir }
  }

  // ── Phase 1 — Discovery, baseline, coverage, workspace probe

  phase('Baseline')

  const READ_ONLY_RULES =
    `HARD CONSTRAINTS: you are working against the user's live repository at ${repoRoot}. ` +
    `Do not create, modify, or delete any file inside it. Do not change git state (no commit, branch, ` +
    `stash, checkout, push). Never install packages into the repo or globally. Coverage/test artifacts the ` +
    `suite itself drops (e.g. an untracked coverage file or cache) are acceptable. ` +
    `Write everything you produce under ${scratchDir} (run \`mkdir -p ${scratchDir}\` first).`

  const baseline = await agent(
    `You are the baseline agent of a language-independent test-suite strength audit.\n` +
    `Target repository: ${repoRoot}\n${READ_ONLY_RULES}\n\n${GUARD_RULES}\n` +
    `Your baseline run takes \`${firstRunLimits('auto')}\`, and every later guarded run of yours \`${firstRunLimits('<memory_limit_mb>M')}\`, with the memory_limit_mb you record in step 2.\n\n` +
    `Do the following, in order:\n\n` +
    `1. DISCOVER the test command from the project's OWN documentation and config — its testing/contributor/agent docs, ` +
    `README, build and task files, package manifests, CI workflows: whatever this repo itself provides. ` +
    `Use exactly what the repo documents; never invent a framework invocation it doesn't document. Record where you found it (cmd_source).\n\n` +
    `2. BASELINE RUN: run the command once, cleanly, in the live tree, through the guard with label baseline. Record run_verdict, wall_s, peak_mb and memory_limit_mb (its limit_mb) from its verdict line: later agents size their limits from these. ` +
    `The guard bounds only the processes the command starts. Where the command hands the work to something that already runs or that another manager starts — a container runtime, a build daemon, a system service — name it in outside_guard, else leave that empty. ` +
    `On ${ENDED_BY_GUARD}, record green=false and name the verdict in notes — that IS a valid measurement, not a failure of yours. ` +
    `If it is RED (verdict failed), capture the failing tests' names and output excerpt in red_details, and set green=false; accuracy of red_details matters most. ` +
    `On any verdict but ok the audit stops after this baseline and uses nothing from the later steps, except step 4 after a timeout: leave out steps 3, 5, 6 and 7, and step 4 unless the run timed out, and return their required fields as false.\n` +
    `Also capture per-test timings if the runner offers them cheaply (a timing/durations flag or reporter it already has); summarize the slowest tests in slow_tests. ` +
    `If the runner offers no per-test timing output, record that fact in slow_tests and MOVE ON — do not dig for it.\n\n` +
    `3. COVERAGE — OPTIONAL, and a short search. The audit measures for itself which lines the tests execute, so a repo with no coverage report is fully auditable; ` +
    `what a report buys is a ranking hint for mutation sites and a claim the audit can then check. It never gates the run, and this audit does NOT parse coverage formats.\n` +
    `DISCOVER, the same way you found the test command and only from the project's OWN docs (testing/contributor/agent docs, README, task files), a command that emits a coverage summary as JSON on stdout ` +
    `in the neutral schema documented at ${schemaRef} (a "files" array of {repo-relative path, covered_ranges, uncovered_ranges}). ` +
    `Record it in producer_cmd and where you found it in producer_source. Do not invent one the repo does not document, never install anything, and do not go hunting: if the documented sources do not name one, that is the answer.\n` +
    `Where one exists, run it through the guard with label coverage and the redirect inside the command line (\`<producer_cmd> > ${scratchDir}/coverage_raw.json\`), so the verdict line stays out of the file. Then validate + normalize:\n` +
    `   ${validateTool} ${scratchDir}/coverage_raw.json --repo-root ${repoRoot} > ${scratchDir}/coverage_summary.json\n` +
    `CONTRACT: obtained=true is valid ONLY if the validator exits 0 AND ${scratchDir}/coverage_summary.json exists — then fill summary_file and pct (the summary's totals.pct).\n` +
    `If the repo documents NO such command, set obtained=false and put into how_to_enable exactly what to add (a command emitting the schema at ${schemaRef}, and where to document it). The audit continues without it.\n` +
    `If a command exists but the validator REJECTS its output (exit 3), set obtained=false, record the command in producer_cmd, and put the validator's stderr verbatim into validation_errors. The audit continues without it.\n\n` +
    `4. RUNNER FEATURES: record the runner's native order-shuffle flag if one exists (only a flag/plugin that is ALREADY available — never install one) ` +
    `in shuffle_flag, and the test-filter syntax (however this runner selects a subset — a path, a name filter, a package pattern) in filter_syntax. ` +
    `Set can_slice=true only after PROVING it by actually running one small subset (label slice-proof).\n\n` +
    `5. UNIT/INTEGRATION SPLIT: discover whether this repo DECLARES which of its tests are unit tests, from the same kind of sources as the test command — ` +
    `testing/contributor docs, task files, CI workflows, runner markers or tags, a test-directory convention the docs actually state. ` +
    `If it does: set declared=true, put the exact selector that runs ONLY the unit tests in unit_selector, and record where the declaration lives in source.\n` +
    `Then find what there is to deny. Grep the PRODUCTION code for the environment variables it reads (the language's env accessor — \`os.Getenv\`, \`process.env\`, \`ENV[\`, \`getenv\`), and keep only those naming an EXTERNAL dependency: a host, URL, port, DSN, endpoint, or credential. ` +
    `List them in external_env. Variables like PATH, HOME, USER, LANG or a debug flag are not external dependencies — leave them out.\n` +
    `Build deny_recipe from that list and nothing else: point each variable at something unroutable, or unset it (e.g. \`DATABASE_URL=postgres://127.0.0.1:1 REDIS_URL=redis://127.0.0.1:1 <selector>\`). ` +
    `Environment is the whole mechanism here: it is what makes the probe work the same on any operating system, with no privileges and nothing installed.\n` +
    `WHEN external_env IS EMPTY, leave deny_recipe empty too. That is a real and common answer — a repo whose code reaches the outside world through hardcoded hosts or in-process fakes has nothing an environment can take away — and the audit reports the probe as not run. ` +
    `A recipe naming variables the code never reads would run green while denying nothing, and that reads as proof of isolation when none was obtained.\n` +
    `If the repo declares no split, set declared=false and record in why_not what is missing — a split inferred from file names alone is a guess, and the audit reports the absent declaration instead.\n\n` +
    `6. WORKSPACE PROBE: create a throwaway worktree and check the suite runs there:\n` +
    `   git -C ${repoRoot} worktree add --detach ${scratchDir}/probe-wt HEAD\n` +
    `   (run the test command inside ${scratchDir}/probe-wt, through the guard with label probe-wt-1; a re-run takes probe-wt-2, and so on)\n` +
    `A fresh worktree contains ONLY committed files, and suites often depend on uncommitted, gitignored runtime state. ` +
    `So if the suite fails in the worktree although it was green in the live tree, that is a WORKSPACE defect, not a suite defect: ` +
    `diagnose from the actual error what uncommitted state the suite needs, make it available from the live checkout by linking or copying ` +
    `(never install anything, never write to the live checkout), and re-run. Record the exact repair commands VERBATIM in worktree_setup — ` +
    `later agents replay them in their own worktrees, adjusting only the worktree path.\n` +
    `worktree_ok=true only if the suite ends as green there as in the live tree (with at most that repair); worktree_fail_reason must then stay empty, and worktree_wall_s and worktree_peak_mb are the wall_s and peak_mb of the green run. ` +
    `If you cannot reach green, set worktree_ok=false and name in worktree_fail_reason each piece of uncommitted state the suite needs — the audit then stops with a report that tells the user how to supply it.\n` +
    `When done: git -C ${repoRoot} worktree remove --force ${scratchDir}/probe-wt\n\n` +
    `7. Record dirty_tree = whether \`git -C ${repoRoot} status --porcelain\` is non-empty.\n\n` +
    `Return the structured baseline object. Be precise: every number measured, not estimated.`,
    { label: 'baseline', phase: 'Baseline', schema: BASELINE_SCHEMA }
  )

  if (!baseline) return { error: 'baseline agent failed', repoRoot, level }

  // The repo's coverage report, where it has one, is an input this audit ranks sites with
  // and then checks — never one it depends on. Everything downstream branches on this flag.
  const coverageOn = !!(baseline.coverage && baseline.coverage.obtained && baseline.coverage.summary_file)

  log(`Baseline: cmd="${baseline.test_cmd}" green=${baseline.green} verdict=${baseline.run_verdict} wall=${baseline.wall_s}s peak=${baseline.peak_mb}MB in_worktree=${baseline.worktree_wall_s ?? '?'}s/${baseline.worktree_peak_mb ?? '?'}MB ` +
      `coverage=${coverageOn ? ((baseline.coverage.pct != null ? baseline.coverage.pct : '?') + '%') : 'none (optional — reachability is measured per site)'} ` +
      `worktree_ok=${baseline.worktree_ok} can_slice=${baseline.can_slice}`)

  const gate = baselineAbort(baseline)
  if (gate) return await abortReport(gate.reason, gate.evidence, gate.remediation)

  // ── Phase 2 — Grouping into components

  phase('Grouping')

  const grouping = await agent(
    `You are the grouping agent of a test-suite strength audit of ${repoRoot}. Read-only: do not modify anything.\n\n` +
    `Baseline facts (measured, do not re-derive): test command \`${baseline.test_cmd}\`, full-suite wall ${baseline.wall_s}s, ` +
    `filter syntax: ${baseline.filter_syntax || 'unknown'}, slowest tests: ${baseline.slow_tests || 'n/a'}.\n` +
    (coverageOn
      ? `Per-file coverage summary — the REPOSITORY'S OWN claim, an optional input this audit does not trust and will check: read ${scratchDir}/coverage_summary.json (already normalized).\n\n`
      : `This repo exposes no conforming coverage command, which is fine: the audit measures reachability itself, one probe per site. Group from the code and the tests alone.\n\n`) +
    `Partition the codebase into COMPONENTS: a component is a cohesive production-code slice plus the tests that exercise it, ` +
    `derived from directory structure, naming conventions${coverageOn ? ', and the coverage summary' : ''}. Do NOT rely on per-test coverage (not portable).\n` +
    `Rules:\n` +
    `- SMALL-REPO RULE (check this FIRST): if the suite runs in under ~60 s AND has fewer than ~20 test files, return exactly ONE component covering the whole suite ` +
    `(test_selector = the full command, churn_rank = 1 — skip the churn computation entirely). ` +
    `A fast suite with MANY test files still gets split into components: selectors are cheap to validate, and more components mean more mutation sites audited.\n` +
    `- Aim for 3-10 components.\n` +
    `- test_selector: the exact shell command that runs only that component's tests, built from the documented filter syntax. ` +
    `It MUST be portable: executed with the repo root (or a fresh worktree of it) as the working directory — so use repo-relative paths only, ` +
    `never absolute paths and never a leading \`cd\`. It will be validated before use.\n` +
    `- est_runtime_s: your estimate of the selector's wall time (from baseline timings where possible).\n` +
    (coverageOn
      ? `- coverage_pct: the component's aggregate line coverage computed from the per-file summary entries of its prod_paths — ` +
        `never totals.pct (the totals may include test helpers/fixtures and would skew the figure). It is the repo's claim, not a measurement of this audit's.\n`
      : `- coverage_pct: omit it. There is no coverage summary, and a figure guessed from file names would be read as measured.\n`) +
    `- churn_rank: 1 = most-churned. Compute from \`git -C ${repoRoot} log --since="6 months ago" --name-only --pretty=format:\` file-change counts aggregated per component.\n\n` +
    (coverageOn
      ? `ALSO PRODUCE untested_churn: up to 10 production files that carry uncovered lines, each with its uncovered_ranges from the summary, uncovered_lines (the total those ranges span), and churn_commits. ` +
        `Both inputs are already in your hands — the per-file coverage summary and the churn counts you just computed — so this is a join, not new work.\n` +
        `ORDER BY churn_commits × uncovered_lines, largest first. Ordering on churn alone puts a hot file with ONE uncovered line above a rarely-touched file with five hundred, and the top of a ten-item list is the part anyone reads. ` +
        `The product keeps a file that changes constantly ahead of a dormant one while still ranking by how much is actually untested.\n` +
        `Report it as exactly what it is: the REPOSITORY'S OWN coverage claim, CHURN-WEIGHTED, never risk-ranked, and unverified by this audit. How often a file changes and how much of it is untested are both counts; neither says how dangerous the gap is, and the report labels it that way. ` +
        `Empty array when every file carrying churn is fully covered.\n\n`
      : `untested_churn: return an EMPTY array. It is a join over a coverage summary, and there is none — a list of files you believe are untested would be a guess, and this audit reports only what it measured. The workers prove per site which lines no test reaches.\n\n`) +
    `Return the components list ordered by churn_rank (most-churned first), untested_churn, plus a short rationale.`,
    { label: 'grouping', phase: 'Grouping', schema: COMPONENTS_SCHEMA }
  )

  if (!grouping || !grouping.components || grouping.components.length === 0) {
    return await abortReport(
      'could not group the codebase into auditable components',
      'Grouping agent returned no components.',
      'Re-run the audit, or scope it to a subdirectory that holds production code and its tests.'
    )
  }

  const components = grouping.components.slice(0, dial.components)
  const skippedComponents = grouping.components.slice(dial.components).map(c => c.name)
  log(`Grouping: ${grouping.components.length} component(s), auditing ${components.length} (level=${level})` +
      (skippedComponents.length ? `, skipped: ${skippedComponents.join(', ')}` : ''))

  // ── Phase 2b — Hermeticity probe

  // Parallel workers require positive hermeticity evidence; the probe only runs at
  // medium and above, so low runs its workers one at a time (safe over fast).
  let parallelWorkers = dial.hermeticity
  let hermeticityNote = ''

  if (dial.hermeticity && components.length > 1) {
    phase('Hermeticity')
    const smallest = [...components].sort((a, b) => (a.est_runtime_s || 60) - (b.est_runtime_s || 60))[0]
    const probePrompt = (n) =>
      `Hermeticity probe ${n} of a test-suite audit. Target repo: ${repoRoot}.\n` +
      `Create a worktree, run ONE test slice in it, remove the worktree, report the outcome:\n` +
      `  git -C ${repoRoot} worktree add --detach ${scratchDir}/herm-${n} HEAD\n` +
      (baseline.worktree_setup
        ? `  (replay the baseline's workspace setup verbatim, adjusting only the worktree path: ${baseline.worktree_setup})\n`
        : '') +
      `  in ${scratchDir}/herm-${n}, through the guard with label herm-${n} and \`${firstRunLimits(`${shareMb(baseline, 2)}M`)}\`: ${smallest.test_selector}\n` +
      `  git -C ${repoRoot} worktree remove --force ${scratchDir}/herm-${n}\n` +
      `${GUARD_RULES}\n` +
      `Another probe runs the SAME slice at the same time in its own worktree — do not coordinate with it.\n` +
      `Return passed (true only for verdict ok; on ${ENDED_BY_GUARD}, name the verdict in symptoms), output_digest (pass/fail counts + failing test names, normalized — no timestamps/durations), ` +
      `and symptoms (port clashes, shared tmp paths, database errors, file-lock errors — empty if none).`
    const probes = await parallel([
      () => agent(probePrompt(1), { label: 'hermeticity-1', phase: 'Hermeticity', schema: HERMETICITY_SCHEMA }),
      () => agent(probePrompt(2), { label: 'hermeticity-2', phase: 'Hermeticity', schema: HERMETICITY_SCHEMA }),
    ])
    const [p1, p2] = probes
    const bothPassed = p1 && p2 && p1.passed && p2.passed
    const agree = p1 && p2 && p1.output_digest === p2.output_digest
    const symptoms = [p1 && p1.symptoms, p2 && p2.symptoms].filter(Boolean).join('; ')
    if (!bothPassed || !agree || symptoms) {
      parallelWorkers = false
      hermeticityNote = `Hermeticity probe failed (passed: ${p1 && p1.passed}/${p2 && p2.passed}, ` +
        `digests ${agree ? 'agree' : 'differ'}${symptoms ? ', symptoms: ' + symptoms : ''}) — workers serialized.`
      log(hermeticityNote)
    } else {
      log('Hermeticity: concurrent runs consistent — workers run in parallel.')
    }
  }

  // The guard is enforced by detection: a mutant run the run log does not hold did not go
  // through it, and the agent that made such a run measured nothing the report may use.
  const guardCheck = async (mutants, name, phaseName) => {
    // The labels go on a command line; unprovenRuns rejects every label left out here.
    const labels = mutants.map(m => String(m.run_label || '')).filter(l => /^[\w-]+$/.test(l))
    if (labels.length === 0) return { missing: [] }
    return agent(
      `Run this command and return the JSON object it prints, unchanged:\n  ${guardTool} check --log ${runLog} --labels ${labels.join(',')}`,
      { label: `guard-check:${name}`, phase: phaseName, schema: GUARD_CHECK_SCHEMA, effort: 'low' }
    )
  }

  // ── Workspace protocol — shared by the component workers and the coverage-truth probe.
  // Both mutate production code, so both work in a worktree of their own and owe the same
  // revert discipline; the index keeps their worktrees from colliding and the prefix keeps
  // their run labels apart.
  const workspaceProtocol = (idx, labelPrefix) => {
    const wt = `${scratchDir}/wt-${idx}`
    return `WORKSPACE: create your own worktree and do ALL work inside it — the user's tree is never touched:\n` +
      `  git -C ${repoRoot} worktree add --detach ${wt} HEAD\n` +
      `(If worktree add fails with a git lock/contention error — other workers create worktrees concurrently — retry once after a short pause. Run no selector until \`cd ${wt}\` succeeds: without the worktree it would run in the user's live checkout.)\n` +
      (baseline.worktree_setup
        ? `Then replay the baseline's workspace setup verbatim, adjusting only the worktree path:\n  ${baseline.worktree_setup}\n`
        : '') +
      `Work in ${wt}. Apply edits, run tests, and revert freely with \`git -C ${wt} checkout -- .\` between probes.\n` +
      `LANDING CHECK: after each edit and before the run it is for, \`git -C ${wt} diff --quiet -- <relpath>\` must exit 1 (0 means the edit never reached the tree the selector runs). If it does not exit 1, redo the edit in ${wt}; if a redo still does not land, record no outcome for that edit and name it in notes. After each revert the same command must exit 0 before the next edit.\n` +
      `WORKSPACE TRIAGE: a fresh worktree holds only committed files. If your selector fails here although the baseline was green in the live tree, ` +
      `that is a defect of YOUR WORKSPACE, not of the suite — diagnose what uncommitted state is missing from the actual error, ` +
      `link or copy it from the live checkout (never install anything, never write to the live checkout), and continue.\n` +
      `When completely done: remove any links your setup created, then git -C ${repoRoot} worktree remove --force ${wt}\n` +
      `INTEGRITY GATE: before removing, \`git -C ${wt} status --porcelain\` must be empty (ignoring untracked artifacts) and one final clean run of your selector (label ${labelPrefix}-final) must end with verdict ok.`
  }

  // Janitor: removes the worktree a mutating agent left behind when it died or failed its
  // integrity gate. Every agent that applies an edit gets one — the coverage-truth probe as
  // much as a component worker.
  const janitor = (name, idx, reason, phaseName = 'Workers') => {
    const wt = `${scratchDir}/wt-${idx}`
    return agent(
      `You are the cleanup agent of a test-suite audit. The mutating agent "${name}" ${reason}.\n` +
      `If the worktree ${wt} still exists: run \`git -C ${repoRoot} worktree remove --force ${wt}\` ` +
      `(and \`git -C ${repoRoot} worktree prune\`). If it does not exist, do nothing.\n` +
      `Then report what you found and did in one short paragraph. Touch nothing else.`,
      { label: `janitor:${name}`, phase: phaseName, schema: {
          type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] } }
    )
  }

  // Which sites a mutant may take. A mutated loop exit, recursion base case or retry bound
  // makes the suite run without end: the guard then ends the run, and the mutant measured
  // nothing.
  const SITE_RULE =
    `SITE RULE: before you pick a site, read the whole function that encloses it. Pick a site whose mutation leaves every loop, recursion and retry bounded: ` +
    `the exit condition of a loop, the base case of a recursion and the bound of a retry or backoff are not mutation sites.`

  // ── Phase 3 — Audit-wide probes: does the coverage report tell the truth, and are the
  // unit tests actually isolated? Both are properties of the REPOSITORY rather than of any
  // one component, so each runs once for the whole audit. They run sequentially, before the
  // workers: each one runs the suite, and its memory limit is sized for one run at a time.

  let coverageTruth = null
  let denial = null

  if (dial.T > 0 || dial.denial) {
    phase('Probes')
  }

  if (dial.T > 0 && !coverageOn) {
    // The probe exists to catch a coverage command that under-reports; this repo exposes
    // none, so there is no claim to check. The per-site reachability probes settle the same
    // question where it actually bites, and this is a skip with a reason, not a silent gap.
    coverageTruth = {
      ran: false,
      integrity_ok: true,
      skipped_reason: 'the repository exposes no conforming coverage-summary command, so there is no coverage claim to check',
    }
    log(`Coverage-truth probe: skipped — ${coverageTruth.skipped_reason}`)
  } else if (dial.T > 0) {
    coverageTruth = await agent(
      `You are the coverage-truth probe of a test-suite audit of ${repoRoot}.\n` +
      `This repo has a coverage command, and the audit used it to RANK its mutation sites. Your job is to find out whether that command LIES.\n\n` +
      `${workspaceProtocol('truth', 'truth')}\n\n` +
      `${GUARD_RULES}\n` +
      `${limitsStep(cfg, worktreeCost(baseline).wall_s, worktreeCost(baseline).peak_mb, shareMb(baseline, 1))}\n\n` +
      `Coverage summary (normalized): read ${scratchDir}/coverage_summary.json. Its uncovered_ranges are your targets — the lines the summary claims no test runs.\n` +
      `Full test command: ${baseline.test_cmd} (this is "your selector" in the workspace protocol above).\n` +
      `Components and their production paths: ${JSON.stringify(components.map(c => ({ name: c.name, prod_paths: c.prod_paths, coverage_pct: c.coverage_pct })))}\n\n` +
      `Apply ${dial.T} mutants on lines the summary calls UNCOVERED. Choose the ${dial.T} sites where the summary is MOST LIKELY WRONG, and state that suspicion in why_suspected for each:\n` +
      `  - production code exercised by tests that spawn a subprocess, start a server, or drive a real service — instrumentation commonly misses another process entirely, and integration tests are where that happens;\n` +
      `  - an uncovered range sitting INSIDE a function whose other lines are covered;\n` +
      `  - a component whose coverage_pct looks implausibly low against test files that clearly exercise it.\n` +
      `Use the same operators as the audit's other mutants and keep each diff small. ${SITE_RULE}\n` +
      `For each: apply → LANDING CHECK → run the full test command through the guard (label truth-m<k>, k counting your mutants from 1) → record run_label (that label) and outcome → revert per the protocol.\n\n` +
      `WHAT THE OUTCOMES MEAN: a KILLED mutant is the finding — a test executed a line the coverage command reported as uncovered, so the data that ranked this audit's sites under-reports. Record killed_by. ` +
      `A SURVIVED mutant restates what the summary already said and is worth nothing; still record it so the report can say how many sites were probed, and expect most of them. ` +
      `On ${ENDED_BY_GUARD} the outcome is RUNAWAY: the mutant made the suite run past its limits, which says nothing about the coverage command.\n` +
      `Set ran=true only if the protocol completed and the integrity gate passed.`,
      { label: 'coverage-truth', phase: 'Probes', schema: COVERAGE_TRUTH_SCHEMA }
    )
    if (coverageTruth && (coverageTruth.mutants || []).length) {
      const checked = applyTruthGuardCheck(coverageTruth, await guardCheck(coverageTruth.mutants, 'coverage-truth', 'Probes'))
      if (checked !== coverageTruth) log(`Guard check coverage-truth: ${checked.skipped_reason}`)
      coverageTruth = checked
    }
    const kills = ((coverageTruth && coverageTruth.mutants) || []).filter(m => m.outcome === 'KILLED')
    log(`Coverage-truth probe: ${kills.length} kill(s) of ${((coverageTruth && coverageTruth.mutants) || []).length} mutant(s)` +
        `${kills.length ? ' — the coverage command under-reports; strong is now unreachable' : ''}`)
    if (!coverageTruth || !coverageTruth.integrity_ok) {
      const j = await janitor('coverage-truth', 'truth',
        coverageTruth ? 'failed its integrity gate' : 'died mid-run', 'Probes')
      if (j) log(`Janitor coverage-truth: ${j.summary}`)
    }
  }

  const unitSplit = baseline.unit_split || { declared: false }

  // Two ways the probe has no question to ask, and each must report itself as NOT RUN.
  // The second is the subtle one: with nothing to deny, the denied run is just the suite
  // again — it passes, and an empty failures list would read as proven isolation.
  const nothingToDeny = !(unitSplit.external_env && unitSplit.external_env.length) && !unitSplit.deny_recipe

  if (dial.denial) {
    if (!unitSplit.declared || !unitSplit.unit_selector) {
      denial = {
        ran: false,
        skipped_reason: `the repository declares no unit/integration split${unitSplit.why_not ? ` — ${unitSplit.why_not}` : ''}`,
      }
      log(`Denial probe: skipped — ${denial.skipped_reason}`)
    } else if (nothingToDeny) {
      denial = {
        ran: false,
        skipped_reason: 'nothing external to deny — the production code reads no environment variable naming a host, URL, port, DSN or credential, so a denied run would prove nothing about isolation',
      }
      log(`Denial probe: skipped — ${denial.skipped_reason}`)
    } else {
      denial = await agent(
        `You are the unit-isolation probe of a test-suite audit of ${repoRoot}. Read-only with respect to FILES: change nothing in the repository, and change git state not at all. Your only lever is the environment of one command.\n\n` +
        `This repo declares its unit tests here: ${unitSplit.source || '(source not recorded)'}\n` +
        `Unit selector: ${unitSplit.unit_selector}\n` +
        `External environment the production code actually reads: ${(unitSplit.external_env || []).join(', ') || '(none recorded)'}\n` +
        `Deny recipe (from the baseline): ${unitSplit.deny_recipe}\n\n` +
        `Run the unit selector ONCE with that environment denied, from ${repoRoot}, through the guard with label denial and \`${firstRunLimits(`${shareMb(baseline, 1)}M`)}\`. The guard passes its own environment on to the run.\n` +
        `${GUARD_RULES}\n` +
        `On ${ENDED_BY_GUARD} the run decided nothing: set ran=false with the verdict line as skipped_reason.\n` +
        `A unit test does not need a database, a socket, a broker, or any other external process. So every test that fails ONLY because the environment was taken away is an integration test wearing a unit-test label: it costs CI time under a name that promises speed, and it hides the true cost of the integration coverage. ` +
        `Record each one in failures with its name, the error line proving what it reached for, and the resource it wanted (database, network, broker, filesystem path outside tmp).\n` +
        `A test that fails for an unrelated reason is not a finding — leave it out and note it.\n` +
        `BEFORE reporting a clean result, confirm the run was capable of failing: at least one variable in the recipe must be one the production code reads, and the denied value must be one that cannot resolve. ` +
        `If neither holds — the recipe touched nothing the code consults, or the selector would not run — set ran=false with skipped_reason saying so. ` +
        `An empty failures list means "every unit test survived losing its external environment"; it must never mean "there was nothing to take away", because the report cannot tell those apart.`,
        { label: 'denial', phase: 'Probes', schema: DENIAL_SCHEMA }
      )
      log(`Denial probe: ${denial && denial.ran ? `${((denial.failures) || []).length} mislabelled unit test(s)` : 'did not run'}`)
    }
  }

  const probeNotes = {
    truth_skipped: dial.T > 0 && !(coverageTruth && coverageTruth.ran)
      ? ((coverageTruth && coverageTruth.skipped_reason) || 'the probe agent did not complete')
      : coverageTruth && allRunaway(coverageTruth.mutants) ? 'the guard ended the run of every mutant, so the coverage claim stays unchecked' : '',
    denial_skipped: dial.denial && !(denial && denial.ran)
      ? ((denial && denial.skipped_reason) || 'the probe agent did not complete')
      : '',
  }

  // ── Phase 4 — Per-component workers

  const jobs = workerJobs(parallelWorkers, components.length, baseline)

  const workerPrompt = (comp, idx) => {
    const run = `w${idx}`
    const workspaceInstructions = workspaceProtocol(idx, run)

    return (
      `You are the worker auditing ONE component of the test suite of ${repoRoot}.\n` +
      `Component: ${comp.name}\nProduction paths: ${JSON.stringify(comp.prod_paths)}\n` +
      `Test selector (run tests with exactly this): ${comp.test_selector}\n` +
      `Suite facts: filter syntax ${baseline.filter_syntax || 'n/a'}; shuffle flag ${baseline.shuffle_flag || 'none'}.\n` +
      (coverageOn
        ? `Coverage hint — a RANKING preference, never a filter: read ${scratchDir}/coverage_summary.json, one normalized document, plain JSON. Find each production file by its repo-relative path in the "files" array. ` +
          `Prefer sites inside covered_ranges: a line the tests already reach yields its answer in one run. But this is the repository's own claim and this audit does not trust it — a line in uncovered_ranges is a legal target, and step 3b settles which lines actually run.\n\n`
        : `No coverage report is available for this repo, and none is needed: step 3b measures reachability directly, per site. Choose sites from the code and the tests themselves.\n\n`) +
      `${workspaceInstructions}\n\n` +
      `${GUARD_RULES}\n` +
      `Your run labels start with ${run}-; each step names the rest.\n\n` +
      `Never install anything. ` +
      `Tee every selector/suite run to a log file under ${scratchDir} and extract failures/details from the log — NEVER re-run the suite just to re-read its output. ` +
      `Work SEQUENTIALLY through the protocol:\n\n` +
      `1. VALIDATE SELECTOR: run \`${comp.test_selector}\` once, through the guard with label ${run}-slice and \`${firstRunLimits(`${shareMb(baseline, jobs)}M`)}\`. It must end with verdict ok. ` +
      `If it fails, first apply the workspace triage above; if the selector itself is invalid, or the failure persists in a correctly set-up workspace, ` +
      `STOP: return audited=false with not_audited_reason describing what happened — never silently substitute a different selector. On ${ENDED_BY_GUARD}, STOP the same way with the verdict line as the reason. ` +
      `Record slice_wall_s = the wall_s of the green run.\n` +
      `${limitsStep(cfg, '<wall_s>', '<peak_mb>', shareMb(baseline, jobs))} The two inputs are the wall_s and peak_mb of the green run.\n\n` +
      `2. RELIABILITY: ${baseline.shuffle_flag
        ? `run the selector ${Math.max(1, dial.R - 1)} more time(s) as-is, plus ONE run with the shuffle flag (${baseline.shuffle_flag}) using a FIXED seed you record`
        : `run the selector ${dial.R} more times`}. ` +
      `Labels ${run}-r1, ${run}-r2, …. Any test whose outcome differs across runs is a flake: record {test, symptom (what differed, and the shuffle seed/order if the shuffled run exposed it)}.\n\n` +
      `3. SENSITIVITY — ${dial.K} mutants. Pick sites anywhere in this component's production paths, preferring branch-dense, recently-churned code whose functions or classes this component's own test files name — a symbol the tests call by name is the likeliest to be executed. One mutant per site; spread across files where possible.\n` +
      `${SITE_RULE}\n` +
      `Operators, with the name to record for each: negate a condition (negate-condition); flip a comparison, < ↔ <= or == ↔ != (flip-comparison); ±1 on a boundary constant (boundary-constant); delete a guard clause/early return (delete-guard); swap same-typed arguments (swap-args); replace a constant with 0, 1, "" or a null-equivalent (replace-constant); && ↔ || (logic-operator); delete a statement whose result is unused (delete-statement); return a constant instead of the computed value (return-constant).\n` +
      `BOUNDARY RULE: the edge cases that break in production — an empty collection, a single item, the maximum, the line between valid and invalid — live in comparisons, size and limit constants, and empty/null guards. Where this component's production code contains any of those constructs, at least ONE mutant must be boundary-class: flip-comparison, boundary-constant, delete-guard, or replace-constant. A mix drawn only from the other operators leaves every boundary unprobed, and a suite that pins no edge case would score clean on it. Where the code genuinely holds no such construct, record that in notes.\n` +
      `RULE: before applying each mutant, STATE the behavior change you believe it introduces (e.g. "empty input now passes validation"). If you cannot state one, pick a different site — never apply an edit with no statable behavior change.\n` +
      `For each mutant: apply (keep the diff ≤ ~15 lines) → LANDING CHECK → run the selector through the guard with label ${run}-m<k> (k counts your mutants from 1) → record run_label (that label), operator (exactly one of the names above) and outcome KILLED (with killed_by = the failing test) or SURVIVED (with implication = what broken behavior would ship undetected) → revert per the workspace protocol.\n` +
      `On ${ENDED_BY_GUARD} the outcome is RUNAWAY: the mutant made the slice run past its limits, and that measures nothing about the tests. Record reached="inconclusive" with the verdict line as reach_evidence, revert, and go to the next mutant.\n\n` +
      `3b. REACHABILITY — one probe per SURVIVING mutant, and none for a KILLED or RUNAWAY one. This is what lets this audit run without trusting a coverage report, so do not skip it.\n` +
      `A survivor has two innocent explanations: no test executes that line, or the mutation changes nothing observable. This step removes the first.\n` +
      `A KILLED mutant needs no probe and must not get one — a test failed on it, so the line demonstrably ran: record reached="yes" with the killing test as reach_evidence and spend no run on it.\n` +
      `For each SURVIVOR: at the SAME site, in place of the mutant, apply the most lethal one-line edit the language allows — throw an exception carrying the marker string TT-REACH ` +
      `(Python \`raise Exception("TT-REACH")\`, JavaScript \`throw new Error("TT-REACH")\`, Go \`panic("TT-REACH")\`, Java \`throw new RuntimeException("TT-REACH")\`, Ruby \`raise "TT-REACH"\`). Run the LANDING CHECK, run the selector once (label ${run}-m<k>-reach; a control probe takes ${run}-m<k>-control), then revert per the workspace protocol. Read the outcome:\n` +
      `  - a test FAILED and the output names TT-REACH → reached="yes". The tests execute this line and assert nothing the mutation breaks: a real blind spot. reach_evidence = the failing test.\n` +
      `  - a test FAILED but the marker is nowhere in the output → still reached="yes", and this is COMMON: a browser harness with no pageerror handler, or any runner that swallows a subprocess's stderr, never echoes it. Read the red selector as the signal, and say in reach_evidence that the marker was not surfaced and which test went red.\n` +
      `  - the selector stayed GREEN → run a CONTROL probe before you conclude anything. Put the same throw on a neighbouring line the tests certainly DO reach — the sibling branch of the same conditional, the statement above it — and run the selector again. ` +
      `Control turns the selector RED → the harness does surface a throw from here, so the green result is real: reached="no". No test executes this line at all. That is UNTESTED CODE, not a weak assertion, and the report must say so — the fix is a new test, never a stronger one. reach_evidence = "selector green with a throw at the site; control throw at <line> turned it red". ` +
      `Control ALSO stays green → the harness swallows throws in this file and the probe can decide nothing: reached="inconclusive". Skipping the control makes "no test reaches it" and "nothing here can ever fail" look identical, and they are opposite findings.\n` +
      `  - the edit did not compile or parse (an unreachable-statement or missing-return error is the common one), or the site sits inside a catch/rescue/recover broad enough to swallow the throw → reached="inconclusive", with which of the two it was in reach_evidence. ` +
      `Never guess: a build error proves nothing about the tests, and a swallowed throw looks exactly like an unreached line.\n` +
      `  - the throw run or the control run ended on ${ENDED_BY_GUARD} → reached="inconclusive", with the verdict line as reach_evidence.\n\n` +
      (dial.M > 0
        ? `4. SPECIFICITY — ${dial.M} no-op edits from this whitelist ONLY: rename a local variable (function scope; skip if reflection/dynamic access nearby); extract a local constant/variable; insert an unused local statement; whitespace-only reformat of one function. ` +
          `NEVER: statement reordering, non-local renames, arithmetic rewrites. For each: apply → run (label ${run}-n<k>) → any failing test is a brittle candidate (record broke=true + broken_tests + the diff) → revert. ` +
          `A run that ends on ${ENDED_BY_GUARD} decides nothing: leave that edit out of noops and name it in notes.\n\n`
        : `4. SPECIFICITY: skipped at this level — return an empty noops array.\n\n`) +
      (dial.D > 0
        ? `5. DELAYS — ${dial.D} delay injections: insert a one-line ~100 ms sleep (the language's obvious construct) into a covered production path. ` +
          `For each: apply → run (label ${run}-d<k>) → record broke + broken_tests → revert. A break here is NOT proof of brittleness — it may be a legitimate latency contract; just record it. ` +
          `A run that ends on ${ENDED_BY_GUARD} decides nothing: leave that edit out of delays and name it in notes.\n\n`
        : `5. DELAYS: skipped at this level — return an empty delays array.\n\n`) +
      `6. INTEGRITY GATE (see workspace instructions), then return the structured record. ` +
      `audited=true only if the full protocol ran and the integrity gate passed. Every diff you report must be the real applied diff. ` +
      `Report every file field as a REPO-RELATIVE path (e.g. src/parser.py) — never a worktree or absolute path; later verification agents resolve them against ${repoRoot}.`
    )
  }

  const verifierStage = async (workerResult, comp) => {
    if (!workerResult || !dial.verify || !workerResult.audited) return workerResult
    // A survivor the reachability probe proved unreached is not an equivalence question:
    // no test runs the line, and the audit MEASURED that rather than arguing it. Sending it
    // to a refuter spends an agent to risk dropping a proven finding on a reading of code.
    const survivors = (workerResult.mutants || []).filter(m => m.outcome === 'SURVIVED' && m.reached !== 'no')
    const brittle = (workerResult.noops || []).filter(n => n.broke)
    if (survivors.length === 0 && brittle.length === 0) return workerResult

    // parallel() returns copies in the order of its thunks, so a verdict finds its record by index.
    const checks = [...survivors.map(item => ({ kind: 'mutant', item })), ...brittle.map(item => ({ kind: 'noop', item }))]
    const verdicts = await parallel([
      ...survivors.map(m => () =>
        agent(
          `Adversarial verification in a test-suite audit of ${repoRoot}. Read-only.\n` +
          `A mutant SURVIVED (no test failed). Try to REFUTE the finding by proving the mutant is EQUIVALENT ` +
          `(no observable behavior change)${m.reached === 'yes' ? '' : ' or sits in dead/unreachable code'}.\n` +
          `File: ${m.file}:${m.line} (repo-relative — resolve it against ${repoRoot}; the worker's workspace no longer exists)\n` +
          `Diff:\n${m.diff}\nWorker's claimed behavior change: ${m.stated_behavior_change}\n` +
          `MEASURED reachability at this site: ${m.reached || 'not measured'}${m.reach_evidence ? ` — ${m.reach_evidence}` : ''}.\n` +
          (m.reached === 'yes'
            ? `The audit already PROVED a test executes this line: a throw at the same site failed a test. "Nothing reaches it" is therefore not available to you — equivalence is the only refutation left.\n`
            : '') +
          `\nRead the surrounding code. refuted=true ONLY if you can concretely argue ${m.reached === 'yes' ? 'equivalence' : 'equivalence or unreachability'} (state the argument in reason). ` +
          `If the claimed behavior change is real and observable, refuted=false.`,
          { label: `verify-mutant:${comp.name}`, phase: 'Verify', schema: VERIFY_SCHEMA }
        )),
      ...brittle.map(n => () =>
        agent(
          `Adversarial verification in a test-suite audit of ${repoRoot}. Read-only.\n` +
          `A supposedly behavior-preserving edit BROKE tests (${(n.broken_tests || []).join(', ')}). ` +
          `Try to REFUTE the brittleness finding by proving the edit actually CHANGED behavior (then the tests were right to fail).\n` +
          `File: ${n.file} (repo-relative — resolve it against ${repoRoot})\nDiff:\n${n.diff}\n\n` +
          `refuted=true ONLY if you can concretely show a behavior change (state it in reason); otherwise refuted=false.`,
          { label: `verify-noop:${comp.name}`, phase: 'Verify', schema: VERIFY_SCHEMA }
        )),
    ])

    for (const [i, { kind, item }] of checks.entries()) {
      const verdict = verdicts[i]
      if (!verdict) {
        // Verify agent died: the finding is NOT verified — keep it, but as a candidate.
        item.verify_failed = true
        workerResult.notes = ((workerResult.notes || '') +
          ` [verify: agent failed for ${item.file} — finding stays candidate, NOT verify-confirmed]`).trim()
        continue
      }
      if (!verdict.refuted) continue
      if (kind === 'mutant') {
        workerResult.mutants = workerResult.mutants.filter(m => m !== item)
        workerResult.notes = ((workerResult.notes || '') +
          ` [verify: dropped equivalent mutant ${item.file}:${item.line} — ${verdict.reason}]`).trim()
      } else {
        item.broke = false
        item.broken_tests = []
        workerResult.notes = ((workerResult.notes || '') +
          ` [verify: no-op in ${item.file} actually changed behavior — brittle candidate dropped — ${verdict.reason}]`).trim()
      }
    }
    const dropped = verdicts.filter(v => v && v.refuted).length
    if (dropped) log(`Verify ${comp.name}: dropped ${dropped} refuted finding(s)`)
    return workerResult
  }

  const guardCheckStage = async (workerResult, comp, idx) => {
    if (!workerResult || !workerResult.audited || !(workerResult.mutants || []).length) return workerResult
    const checked = applyGuardCheck(workerResult, idx, await guardCheck(workerResult.mutants, comp.name, 'Workers'))
    if (!checked.audited) log(`Guard check ${comp.name}: ${checked.not_audited_reason}`)
    return checked
  }

  // Runs after one worker returned: clean up after a failed one, prove its runs were
  // guarded, verify its survivors, and count its findings toward the cap.
  const afterWorker = async (res, comp, idx) => {
    if (!res || !res.integrity_ok) {
      const j = await janitor(comp.name, idx, res ? 'failed its integrity gate' : 'died mid-run')
      if (j) log(`Janitor ${comp.name}: ${j.summary}`)
    }
    const verified = await verifierStage(await guardCheckStage(res, comp, idx), comp)
    signalCount += findingSignals(verified)
    return verified
  }

  phase('Workers')
  const workerResults = components.map(() => null)
  // Findings accumulated so far, and the components the cap stopped us taking on. A worker
  // only mutates a component if the count is still under the cap when its turn comes up, so
  // this gate is exactly "do not start new work", never "abandon work in flight".
  let signalCount = 0
  const cappedComponents = []
  const underCap = (comp) => {
    if (signalCount < FINDINGS_CAP) return true
    cappedComponents.push(comp.name)
    log(`Skipping component ${comp.name}: the audit already has ${signalCount} findings (cap ${FINDINGS_CAP}).`)
    return false
  }

  // `jobs` lanes take components off one queue, so no more guarded runs are active than
  // their memory shares allow.
  const queue = components.map((comp, idx) => ({ comp, idx }))
  await parallel(Array.from({ length: jobs }, () => async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (!underCap(next.comp)) continue
      try {
        const res = await agent(workerPrompt(next.comp, next.idx),
          { label: `worker:${next.comp.name}`, phase: 'Workers', schema: WORKER_SCHEMA })
        workerResults[next.idx] = await afterWorker(res, next.comp, next.idx)
      } catch (error) {
        // The lane goes on: the other components in the queue have not failed.
        log(`Worker ${next.comp.name} failed: ${error.message}`)
      }
    }
  }))

  const workers = workerResults.filter(Boolean)
  const audited = workers.filter(w => w.audited)
  log(`Workers: ${audited.length}/${components.length} component(s) fully audited (${jobs} at once)`)

  const scoreGate = scoreabilityAbort(workers)
  if (scoreGate) {
    return await abortReport(
      scoreGate.reason,
      `Components selected: ${components.length} (${components.map(c => c.name).join(', ') || 'none'})\n` +
      `Workers returning a record: ${workers.length}\n` +
      `Workers reporting audited=true: ${scoreGate.auditedCount}\n` +
      `Scoreable mutants across audited components: 0 (a RUNAWAY mutant, whose run the guard ended, is not scoreable)\n` +
      `Findings on other axes (flakes/no-ops/delays): 0\n` +
      (scoreGate.perWorker ? `Per worker:\n${scoreGate.perWorker}\n` : '') +
      `Workers: ${jobs} at once, level=${level}\n` +
      `Baseline: cmd="${baseline.test_cmd}" wall=${baseline.wall_s}s coverage=${baseline.coverage.pct != null ? baseline.coverage.pct + '%' : 'none'} ` +
      `can_slice=${baseline.can_slice} filter_syntax=${baseline.filter_syntax || 'none found'}`,
      'Start from the per-worker lines above. "not audited" citing filtering means the suite could not be sliced to a single component — check can_slice and filter_syntax and scope the audit to one component with a known-good filter; citing the workspace means the worker could not write to the scratch dir or the integrity check failed; citing the guard means its mutant runs are not in the run log, so nothing proves they ran under limits — re-run the audit; citing a verdict of oom means one run needs more than its share of the memory: free memory or re-run at level=low, which runs one worker at a time.'
    )
  }

  // ── Phase 5 — Synthesis

  phase('Synthesis')

  const notChecked = notCheckedList({ level, dial, baseline, components, workerResults, skippedComponents, cappedComponents, probes: probeNotes })

  const truthKills = ((coverageTruth && coverageTruth.mutants) || []).filter(m => m.outcome === 'KILLED')
  const untestedChurn = (grouping && grouping.untested_churn) || []
  const reach = reachabilitySummary(workers)
  const componentRates = workers.filter(w => w && w.audited).map(w => ({ component: w.component, kill_rate: reachabilitySummary([w]).kill_rate }))
  const coverageRejected = !coverageOn && !!baseline.coverage.producer_cmd

  const report = await agent(
    `Assemble the final test-suite strength report for ${repoRoot}.\n\n` +
    `AUDIT SETUP: level=${level}, ${jobs} worker(s) at once, each in its own worktree of HEAD, dials K=${dial.K} M=${dial.M} D=${dial.D} R=${dial.R} T=${dial.T} denial=${dial.denial}.\n` +
    `${hermeticityNote ? 'HERMETICITY: ' + hermeticityNote + '\n' : ''}` +
    `BASELINE (measured): ${JSON.stringify({ test_cmd: baseline.test_cmd, wall_s: baseline.wall_s, peak_mb: baseline.peak_mb, coverage: { pct: baseline.coverage.pct, producer_cmd: baseline.coverage.producer_cmd, how_to_enable: baseline.coverage.how_to_enable, validation_errors: baseline.coverage.validation_errors }, shuffle_flag: baseline.shuffle_flag, dirty_tree: baseline.dirty_tree, slow_tests: baseline.slow_tests }, null, 2)}\n\n` +
    `COVERAGE-TRUTH PROBE (mutants on lines the coverage command called UNCOVERED; a KILLED one proves it under-reports, a SURVIVED one is worth nothing, a RUNAWAY one decided nothing):\n` +
    `${coverageTruth ? JSON.stringify(coverageTruth, null, 2) : '(not run at this level)'}\n\n` +
    `UNIT-ISOLATION DENIAL PROBE (the declared unit slice run with its external environment taken away):\n` +
    `${denial ? JSON.stringify(denial, null, 2) : '(not run at this level)'}\n\n` +
    `REACHABILITY (every mutation site at an audited component, classified by what the run proved — a killed mutant proves its own line runs, and each survivor earned one throw probe. This is what replaces a trusted coverage report. "runaway" counts the RUNAWAY mutants, which are no site):\n` +
    `${JSON.stringify(reach, null, 2)}\n` +
    `KILL RATE PER COMPONENT (null: no mutant of it could be scored): ${JSON.stringify(componentRates)}\n` +
    `${coverageOn ? 'The repo also exposes a coverage command; it ranked candidate sites and was itself probed above.' : `${coverageRejected ? 'This repo has a coverage command, but the audit could not use its output' : 'This repo exposes NO coverage command'}. That cost the audit a site-ranking hint and the coverage-truth probe, nothing else — every reachability figure above was measured by this run.`}\n\n` +
    `UNTESTED CODE, CHURN-WEIGHTED (the REPOSITORY'S OWN coverage report joined with git churn — nothing was probed to produce it, and this audit did not verify it):\n` +
    `${JSON.stringify(untestedChurn, null, 2)}\n\n` +
    `PER-COMPONENT WORKER RECORDS${dial.verify ? ' (survivors already adversarially verified; refuted findings dropped, see notes)' : ''}:\n${JSON.stringify(workers, null, 2)}\n\n` +
    `NOT-CHECKED LIST (include verbatim, plus anything you notice is missing):\n${JSON.stringify(notChecked, null, 2)}\n\n` +
    `Build the report:\n` +
    `1. scores: kill_rate = the kill_rate in REACHABILITY above, copied, not recomputed; where it is null, leave it out and say in the headline that no mutant could be scored. It is killed / (killed + survivors whose reached is "yes" or "inconclusive") across AUDITED components. ` +
    `Survivors with reached="no" leave BOTH halves of that ratio: no test executes those lines, so they measure missing tests rather than weak ones, and counting them would report a coverage gap as an assertion gap. ` +
    `An "inconclusive" survivor stays in the denominator — the pessimistic reading, because the audit could not prove the line is unreached. ` +
    `A RUNAWAY mutant leaves both halves too: the guard ended its run at the time or memory limit, so the run measured nothing about the tests. It is no finding by itself. ` +
    `The coverage-truth mutants are NOT part of this ratio either; they measure the coverage command rather than the tests. ` +
    `runaway_mutants = the runaway count in REACHABILITY above; unreached_sites = mutation sites with reached="no"; brittle_breaks = no-ops that broke tests; flaky_tests = distinct flaky tests; timing_sensitive = distinct tests broken by delay injection; ` +
    `coverage_truth_kills = KILLED coverage-truth mutants; mislabelled_unit_tests = distinct tests in the denial probe's failures; suite_wall_s = baseline wall.\n` +
    `2. findings: one per proven weakness. axis: sensitivity — TWO kinds, which must never be merged because their fixes are opposite: ` +
    `(a) a mutant that SURVIVED with reached="yes" or "inconclusive" — the tests run this code and do not pin the behavior the mutation changed, so the fix is a stronger assertion; ` +
    `(b) a mutant that SURVIVED with reached="no" — no test executes the line at all, so the observation reads "no test reaches <file>:<line>" and the fix is a new test. Its evidence is the throw probe that left the suite green, and it is never candidate=true: unreachability here was measured, not argued. ` +
    `Then: specificity (brittle break), reliability (flake), timing (test broken by delay injection), speed (slow suite/tests), ` +
    `isolation (a "unit" test that failed once its external environment was denied — name the test and the resource it reached for; major when several share one resource, minor for an isolated case), ` +
    `auditability (a KILLED coverage-truth mutant: the repo's coverage command under-reports, and any site it ranked was ranked from data that is provably incomplete — severity major, candidate false, evidence = the diff and the test that killed it` +
    `${coverageOn ? '' : `; and, on this run, ${coverageRejected ? 'that the audit could not use the output of the repo\'s coverage command — severity minor, candidate false, evidence = producer_cmd with the baseline validation_errors text' : 'that the repo exposes no coverage-summary command at all — severity minor, candidate false, evidence = the baseline how_to_enable text'}. The audit did not need it, so it is not a blocker; it is the one axis the missing report touches`}). ` +
    `Give each finding an id (F1, F2, … unique in this report) and a subject: the one thing it is about, named the way a later audit of the same code would name it — ` +
    `sensitivity and timing: <file>::<enclosing function or method>; specificity, reliability and isolation: the test's full name; speed: the test, or "suite"; auditability: exactly "no coverage command" when the repository has none, exactly "coverage command rejected" when the audit could not use its output, else "coverage misses <file>". ` +
    `No line numbers, counts or run-specific words in subject: the triage step dedups across runs on axis + subject. ` +
    `Sensitivity and timing findings also carry site: the "<file>:<line>" of the mutation or delay, copied from the worker record.\n` +
    `Each carries the concrete evidence (the diff or run-log excerpt), an implication stating what broken behavior would ship undetected or what the weakness costs, and candidate: ` +
    `${dial.verify
      ? 'false for verify-confirmed survivors and brittle breaks — EXCEPT items flagged verify_failed=true (their verify agent failed), which stay candidate=true; '
      : 'true for surviving mutants with reached="yes" or "inconclusive", and for brittle breaks (no verify pass ran, so equivalence stays possible); '}` +
    `a survivor with reached="no" is candidate=false at EVERY level — the throw probe measured that no test runs the line, and there is nothing left for a human to weigh; ` +
    `delay-injection findings are ALWAYS candidate=true (a latency contract may be legitimate). Dedupe: the same weakness surfaced twice is ONE finding with the strongest evidence.\n` +
    `Severity rubric: blocker = a core behavior could be fully inverted/removed undetected or a test is proven vacuous; major = a meaningful branch, bound, or computation is unpinned, or a proven flake/brittle break; minor = a narrow edge case or an inefficiency. ` +
    `Timing findings: major when multiple tests share the timing dependence, minor for an isolated test.\n` +
    `3. proposals: concrete next actions — "add a test that kills this survivor in <file>:<line> (assert <behavior>)", "quarantine flaky test X", "split/exclude slow test Y", ` +
    `"move test Z into the integration suite, or give it a double for <resource>", "fix the coverage command so it sees <file>". Each tied to its finding: related_finding_id is that finding's id. No code, just the actions. ` +
    `Classify every one with decision: "settled" when there is one correct answer and no consequence anyone could reasonably weigh differently — ` +
    `a verify-confirmed survivor with an obvious missing assertion is settled, and needs no question. "open" when a competent person could answer ` +
    `differently: it trades one cost against another, picks between conventions the suite already uses, or is big enough that "not now" is a real ` +
    `answer. Anything resting on a finding with candidate=true is open by construction — a possible equivalent mutant or a legitimate latency ` +
    `contract is exactly the call a human has to make. Every open proposal MUST also carry question (what the human is being asked, in ` +
    `ASD-STE100 Simplified Technical English — one idea per sentence, every identifier and abbreviation expanded — so it is understandable ` +
    `without having watched the audit), options (the answers they can pick between), and recommendation (which one you ` +
    `would take and the tradeoff that decided it). Leave those three off settled proposals. ` +
    `Give every proposal a scope: "cross-cutting" when acting on it changes how something works across the suite — a convention, a tool, a shared structure — ` +
    `"local" when it touches one place.\n` +
    `4. components table: per component kill_rate (copied from KILL RATE PER COMPONENT above; leave it out where that is null), flakes, brittle, slice_wall_s, audited.\n` +
    `5. untested_churn: copy the derived list above through unchanged, in the order given. Present it as what it is — the REPOSITORY'S OWN coverage claim, unverified by this audit, churn-weighted and not risk-ranked: it ranks by how often a file changes and how much of it is untested, neither of which says how dangerous the gap is. No severity, no findings built from it, and it changes no score. ` +
    `The proven-unreached sites are its audited counterpart, and those DO carry findings.` +
    `${coverageOn ? '' : ' This run had no coverage report, so the list is empty — say that in the section rather than leaving it blank.'}\n` +
    `6. checked: one compact prose line — components audited, mutants applied and which operator classes they covered, reachability probes run and what they proved, no-ops, delays, reruns, whether a coverage report was available at all, probes run, the number of RUNAWAY mutants, and whether the workers ran in parallel.\n` +
    `7. verdict: untrustworthy = baseline flaky enough to distrust results; strong = kill_rate >= 0.75 across audited components AND zero flakes AND zero brittle breaks AND suite < ~120 s; weak = kill_rate low (one left out is not low) or vacuous tests proven; else adequate.\n` +
    `${truthKills.length
      ? `COVERAGE CAP (binding): ${truthKills.length} coverage-truth mutant(s) were killed, so this repo's coverage command demonstrably under-reports. It ranked this audit's mutation sites and it produced untested_churn, so the sample was steered by data now proven incomplete — it pulled the run toward code the report called covered, which is exactly where the report was wrong. kill_rate is still measured on sites proven reachable, but it is a rate over a biased sample of them. The verdict therefore CANNOT be 'strong' — cap it at 'adequate' or lower — and the headline must say the coverage source is unreliable.\n`
      : ''}` +
    `${reach.sites > 0 && reach.unreached >= reach.sites * UNREACHED_CAP_RATIO
      ? `REACHABILITY CAP (binding): ${reach.unreached} of the ${reach.sites} mutation sites are run by NO test — proven, not inferred: a throw at each of those sites left the suite green. kill_rate excludes them, so it is a rate over the code the tests actually execute and says nothing about the rest. The verdict therefore CANNOT be 'strong' — cap it at 'adequate' or lower — and the headline must give the share of mutation sites that no test reaches.\n`
      : ''}` +
    `${reach.runaway > 0 && reach.runaway >= (reach.sites + reach.runaway) * UNREACHED_CAP_RATIO
      ? `RUNAWAY CAP (binding): the guard ended the runs of ${reach.runaway} of ${reach.sites + reach.runaway} mutants at a limit. kill_rate excludes them, so it is a rate over the ${reach.sites} that are left. The verdict therefore CANNOT be 'strong' — cap it at 'adequate' or lower — and the headline must give the share of RUNAWAY mutants.\n`
      : ''}` +
    `${cappedComponents.length
      ? `FINDINGS CAP (binding): the audit stopped taking on new components after reaching ${FINDINGS_CAP} findings, so ${cappedComponents.length} component(s) were never mutated (${cappedComponents.join(', ')}). kill_rate is a rate over the components that DID run — the headline must say the audit was capped, or the score reads as covering the whole suite.\n`
      : ''}` +
    `Headline must not claim strength unless the verdict is strong.`,
    { label: 'synthesis', phase: 'Synthesis', schema: REPORT_SCHEMA, effort: 'high' }
  )

  return {
    repoRoot,
    level,
    parallel_workers: jobs > 1,
    report,
    scratchDir,
    raw: {
      baseline: {
        test_cmd: baseline.test_cmd, wall_s: baseline.wall_s, peak_mb: baseline.peak_mb,
        coverage: baseline.coverage, shuffle_flag: baseline.shuffle_flag,
        memory_limit_mb: baseline.memory_limit_mb, worktree_cost: worktreeCost(baseline), outside_guard: baseline.outside_guard || '',
        worktree_ok: baseline.worktree_ok, worktree_setup: baseline.worktree_setup || '',
        dirty_tree: baseline.dirty_tree,
      },
      components: grouping.components,
      reachability: reach,
      untested_churn: untestedChurn,
      coverage_truth: coverageTruth,
      denial,
      workers,
      not_checked: notChecked,
      hermeticity_note: hermeticityNote,
    },
  }
} else {
  // No `agent` hook: the Workflow runtime failed to inject it. Fail LOUD — returning
  // undefined here would be recorded by the harness as status:completed, i.e. a silent
  // no-op.
  throw new Error('test-tests: the Workflow runtime did not inject the `agent` hook')
}
