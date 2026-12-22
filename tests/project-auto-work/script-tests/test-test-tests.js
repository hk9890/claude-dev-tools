'use strict';
// test-test-tests.js — unit tests for the pure helpers in
// plugins/project-auto-work/skills/test-tests/workflows/test-tests.js.
//
// test-tests.js is a Workflow-tool script: it begins with `export const meta` (ESM syntax)
// and uses top-level `await`/`return`, so stock require()/import() cannot load it. We strip
// the lone `export ` keyword and run the body inside an async-function wrapper — the same
// shape the Workflow runtime uses. The script assigns module.exports before its
// orchestration block, so the helpers are reachable whichever path that takes.
//
// This matters more here than in the sibling workflows: the only other way to exercise
// these gates is a full audit run, and an audit run mutates production code.
//
// Coverage:
//   - normalizeArgs parses a JSON-*string* args payload and rejects an unusable config
//     before anything mutates a file
//   - the level vocabulary shared with the two project-review skills, and its dials
//   - baselineAbort's GATE ORDERING — a baseline the guard ended reports green=false too,
//     so the limit gates must win over the red gate; a suite that is not green in a fresh
//     worktree aborts, since the audit mutates code nowhere else
//   - every prompt that runs the suite sends the run through the guard, with a label and
//     limits, and none names a bare timeout
//   - a mutant whose run the guard ended is RUNAWAY: outside kill_rate, no site, no finding
//   - a worker whose mutant runs the run log does not prove guarded is not audited
//   - scoreabilityAbort distinguishes "nobody finished" from "finished with nothing to
//     score", and abstains when any axis carries a measurement
//   - notCheckedList names every axis that did not run, including a probe that was
//     budgeted but could not run — silence there would read as a passing measurement
//   - a repository with no coverage report is still auditable: no gate trips, the
//     coverage-truth probe skips with a reason, and the absence is disclosed
//   - reachabilitySummary counts what the throw probes proved, and a suite that runs
//     almost none of the probed code cannot reach the top verdict
//   - the two audit-wide probes (coverage-truth, unit-isolation denial) are spawned once
//     per audit, are level-gated, and a killed coverage-truth mutant caps the verdict
//   - the bad-args bailout returns the diagnostic error object without spawning agents
//   - a broken runtime (no agent hook) fails loudly instead of no-op

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT = path.resolve(
  __dirname,
  '../../../plugins/project-auto-work/skills/test-tests/workflows/test-tests.js'
);

async function load(globals = {}) {
  const src = fs.readFileSync(SCRIPT, 'utf8').replace(/^export const meta/m, 'const meta');
  const moduleObj = { exports: {} };
  const names = Object.keys(globals);
  const wrapper = `(async function(module, exports${names.length ? ', ' + names.join(', ') : ''}) {\n${src}\n})`;
  const fn = vm.runInThisContext(wrapper, { filename: SCRIPT });
  const ret = await fn(moduleObj, moduleObj.exports, ...names.map((n) => globals[n]));
  return { exports: moduleObj.exports, ret };
}

let pass = 0;
let fail = 0;

function ok(label) {
  console.log(`PASS: ${label}`);
  pass += 1;
}

function bad(label, detail) {
  console.log(`FAIL: ${label}${detail ? ' — ' + detail : ''}`);
  fail += 1;
}

function eq(label, expected, actual) {
  const e = JSON.stringify(expected);
  const a = JSON.stringify(actual);
  if (e === a) ok(label);
  else bad(label, `expected ${e}, got ${a}`);
}

function truthy(label, value, detail) {
  if (value) ok(label);
  else bad(label, detail);
}

// A baseline that trips no abort gate. Each gate test spreads one bad field over it.
const healthyBaseline = () => ({
  test_cmd: 'bash tests/run-all.sh',
  green: true,
  run_verdict: 'ok',
  wall_s: 12,
  peak_mb: 300,
  memory_limit_mb: 16384,
  worktree_wall_s: 20,
  worktree_peak_mb: 400,
  can_slice: true,
  filter_syntax: 'path',
  slow_tests: 'none',
  shuffle_flag: '--shuffle',
  worktree_ok: true,
  dirty_tree: false,
  coverage: { obtained: true, summary_file: '/tmp/s.json', pct: 81, producer_cmd: 'make coverage' },
});

async function main() {
  let agentCalled = false;
  const throwIfCalled = (name) => () => { throw new Error(`${name} must not be called on the bad-args path`); };
  const { exports: helpers, ret } = await load({
    agent: () => { agentCalled = true; throw new Error('agent must not be called on the bad-args path'); },
    args: '{}',
    log: () => {},
    phase: throwIfCalled('phase'),
    parallel: throwIfCalled('parallel'),
    pipeline: throwIfCalled('pipeline'),
  });

  const { normalizeArgs, dialFor, baselineAbort, scoreabilityAbort, notCheckedList, findingSignals,
    reachabilitySummary, firstRunLimits, guardedRun, guardRules, limitsStep, workerJobs, unprovenRuns, applyGuardCheck, applyTruthGuardCheck,
    DIALS, UNREACHED_CAP_RATIO, FIRST_RUN_TIME_S, WORKER_SCHEMA } = helpers;

  const required = { normalizeArgs, dialFor, baselineAbort, scoreabilityAbort, notCheckedList, findingSignals, reachabilitySummary,
    firstRunLimits, guardedRun, guardRules, limitsStep, workerJobs, unprovenRuns, applyGuardCheck, applyTruthGuardCheck };
  const missingExport = Object.keys(required).filter((k) => typeof required[k] !== 'function');
  if (missingExport.length) {
    bad('test-tests.js exposes its pure helpers', `missing or not a function: ${missingExport.join(', ')}`);
    console.log(`\nResults: ${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  ok('test-tests.js exposes its pure helpers');

  // ── normalizeArgs ────────────────────────────────────────────────────────────
  const good = normalizeArgs({ repoRoot: '/r', scriptsDir: '/s/scripts', guard: '/g/bounded-run.py' });
  eq('normalizeArgs: a valid config carries no error', null, good.error);
  eq('normalizeArgs: level defaults to medium', 'medium', good.level);
  truthy('normalizeArgs: the coverage validator resolves under scriptsDir',
    good.validateTool.includes('/s/scripts/validate-coverage-summary.py'));
  truthy('normalizeArgs: the schema reference resolves beside the scripts dir',
    good.schemaRef.endsWith('/s/references/coverage-summary-schema.md'));
  eq('normalizeArgs: a trailing slash on scriptsDir does not double the separator',
    good.schemaRef, normalizeArgs({ repoRoot: '/r', scriptsDir: '/s/scripts/', guard: '/g/bounded-run.py' }).schemaRef);

  // The regression the seam exists for: args arriving as a JSON STRING must be parsed.
  eq('normalizeArgs: JSON-string payload is parsed', '/parsed/root',
    normalizeArgs('{"repoRoot":"/parsed/root","scriptsDir":"/s/scripts","guard":"/g/bounded-run.py"}').repoRoot);

  truthy('normalizeArgs: a missing repoRoot is rejected',
    /repoRoot, scriptsDir and guard/.test(normalizeArgs({ scriptsDir: '/s', guard: '/g' }).error || ''));
  truthy('normalizeArgs: a missing scriptsDir is rejected',
    /repoRoot, scriptsDir and guard/.test(normalizeArgs({ repoRoot: '/r', guard: '/g' }).error || ''));
  // Without the guard nothing bounds a run, so the audit does not start.
  truthy('normalizeArgs: a missing guard is rejected',
    /repoRoot, scriptsDir and guard/.test(normalizeArgs({ repoRoot: '/r', scriptsDir: '/s' }).error || ''));
  truthy('normalizeArgs: an unsubstituted placeholder guard is rejected',
    /guard must be an absolute path/.test(normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '<SKILL_DIR>/../../libexec/bounded-run.py' }).error || ''));
  eq('normalizeArgs: the guard runs by its path under python3', 'python3 "/g/bounded-run.py"', good.guardTool);
  eq('normalizeArgs: the run log sits in the scratch dir', '/tmp/x/runs.jsonl',
    normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', scratchDir: '/tmp/x' }).runLog);
  truthy('normalizeArgs: non-JSON string is rejected', normalizeArgs('not json').error);
  truthy('normalizeArgs: undefined is rejected', normalizeArgs(undefined).error);

  // An unsubstituted "<…>" placeholder from the SKILL.md args template is a NON-EMPTY
  // string, so a truthiness check passes it through — and this workflow interpolates
  // repoRoot into `git -C <root> worktree add` and then mutates production files under it.
  truthy('normalizeArgs: an unsubstituted placeholder repoRoot is rejected before any worktree',
    /absolute path/.test(normalizeArgs({ repoRoot: '<path>', scriptsDir: '/s/scripts', guard: '/g/bounded-run.py' }).error || ''));
  truthy('normalizeArgs: a relative repoRoot is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: 'some/dir', scriptsDir: '/s/scripts', guard: '/g/bounded-run.py' }).error || ''));
  truthy('normalizeArgs: a relative scriptsDir is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: '/r', scriptsDir: 'rel/scripts', guard: '/g' }).error || ''));
  // The error names two arguments; without the keys that arrived, a caller who sent
  // `scripts_dir` cannot tell which of the two is the wrong one.
  eq('normalizeArgs: the received keys are echoed for diagnosis',
    ['repoRoot', 'scripts_dir'], normalizeArgs({ repoRoot: '/r', scripts_dir: '/s' }).receivedKeys);

  // scratchDir is interpolated into `git worktree add` and `git worktree remove --force`.
  // A relative value would put worktrees and the run log inside the repository under audit;
  // an unsubstituted "<SCRATCH>" placeholder is truthy and slips past a bare falsy check.
  truthy('normalizeArgs: a relative scratchDir is rejected before any worktree is created',
    /absolute path/.test(normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', scratchDir: '<SCRATCH>' }).error || ''));
  eq('normalizeArgs: an absolute scratchDir is accepted', null,
    normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', scratchDir: '/tmp/x' }).error);

  // ── the shared level vocabulary and its dials ────────────────────────────────
  for (const lvl of ['low', 'medium', 'high', 'ultra']) {
    eq(`level: ${lvl} is accepted`, lvl, normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', level: lvl }).level);
  }
  eq('level: an unknown token falls back to medium', 'medium',
    normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', level: 'turbo' }).level);
  eq('level: is case-insensitive', 'high',
    normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', level: 'HIGH' }).level);

  eq('dials: low skips no-op and delay probes', [0, 0], [dialFor('low').M, dialFor('low').D]);
  // The two audit-wide probes are per AUDIT, not per component — their budget must not
  // scale with the component count, or one repo-level question costs a suite run each time.
  eq('dials: low skips both audit-wide probes', [0, false], [dialFor('low').T, dialFor('low').denial]);
  eq('dials: the coverage-truth budget deepens with the level',
    [0, 3, 5], ['low', 'medium', 'high'].map((l) => dialFor(l).T));
  eq('dials: the denial probe runs at medium and above',
    [false, true, true], ['low', 'medium', 'high'].map((l) => dialFor(l).denial));
  eq('dials: low serializes workers rather than probing hermeticity', false, dialFor('low').hermeticity);
  eq('dials: the verify pass runs at high, not below',
    [false, false, true], ['low', 'medium', 'high'].map((l) => dialFor(l).verify));
  // ultra is part of the shared vocabulary but this audit has no rung above high: its
  // cost is the suite's own runtime, not a refutation pass.
  eq('dials: ultra runs the high dials', DIALS.high, dialFor('ultra'));
  eq('dials: an unknown level falls back to the medium dials', DIALS.medium, dialFor('turbo'));
  eq('dials: the level in the config selects the dial',
    DIALS.high, normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g', level: 'ultra' }).dial);

  // ── baselineAbort ────────────────────────────────────────────────────────────
  eq('baselineAbort: a healthy baseline proceeds', null, baselineAbort(healthyBaseline()));

  // THE ordering regression: a baseline the guard ended reports green=false too. Evaluated
  // in the wrong order it would be reported as a failing suite, sending the user to debug
  // tests that never actually ran.
  const timedOut = baselineAbort({ ...healthyBaseline(), run_verdict: 'timeout', green: false });
  truthy('baselineAbort: a timed-out baseline reports "too slow", not "red" (gate ordering)',
    timedOut && /too slow/.test(timedOut.reason), `got ${timedOut && timedOut.reason}`);
  truthy('baselineAbort: the slow abort names the guard time limit',
    timedOut && timedOut.reason.includes(`${FIRST_RUN_TIME_S} s`));
  truthy('baselineAbort: the slow abort says the pass/fail state is unknown',
    timedOut && /pass\/fail state is unknown/.test(timedOut.evidence));
  truthy('baselineAbort: the slow abort carries the slowest tests as remediation input',
    timedOut && timedOut.remediation.includes('slowest tests'));
  const overMemory = baselineAbort({ ...healthyBaseline(), run_verdict: 'oom', green: false, peak_mb: 9000 });
  truthy('baselineAbort: a baseline ended at the memory limit reports that, not "red"',
    overMemory && /more memory/.test(overMemory.reason) && overMemory.evidence.includes('9000 MB'),
    `got ${overMemory && overMemory.reason}`);

  // The audit mutates code only in worktrees. A suite that is not green there has nowhere
  // to be audited, and the report has to name the uncommitted state it needs.
  const noWorktree = baselineAbort({ ...healthyBaseline(), worktree_ok: false,
    worktree_fail_reason: 'needs the gitignored .env.test', worktree_setup: 'ln -s /repo/node_modules .' });
  truthy('baselineAbort: a suite that is not green in a fresh worktree aborts',
    noWorktree && /fresh worktree/.test(noWorktree.reason), `got ${noWorktree && noWorktree.reason}`);
  truthy('baselineAbort: the worktree abort names the uncommitted state and the repair that was tried',
    noWorktree && noWorktree.evidence.includes('needs the gitignored .env.test') &&
    noWorktree.evidence.includes('ln -s /repo/node_modules .'));
  truthy('baselineAbort: a red suite is reported as red even where the worktree probe failed too',
    /suite is red/.test(baselineAbort({ ...healthyBaseline(), green: false, run_verdict: 'failed', worktree_ok: false }).reason));

  // ── the guard ────────────────────────────────────────────────────────────────
  const guardCfg = normalizeArgs({ repoRoot: '/r', scriptsDir: '/s', guard: '/g/bounded-run.py', scratchDir: '/tmp/x' });
  eq('guard: a first run takes the fixed time and the memory it is given',
    '--time 560 --memory 512M', firstRunLimits('512M'));
  eq('guard: a run names the log, the label and the limits, and takes a shell line',
    `python3 "/g/bounded-run.py" run --log /tmp/x/runs.jsonl --label w0-m1 --time 30 --memory 2048M -- bash -c '<command line>'`,
    guardedRun(guardCfg, 'w0-m1', '--time 30 --memory 2048M'));
  truthy('guard: the rules tell the agent to read the verdict line',
    /verdict=<ok\|failed\|timeout\|oom>/.test(guardRules(guardCfg)));
  // The shell tool backgrounds a command at its own timeout and leaves it running.
  truthy('guard: the rules set the shell tool timeout to its maximum, above the longest guard time',
    /timeout of the shell tool call to 600000 ms, its maximum/.test(guardRules(guardCfg)) && helpers.FIRST_RUN_TIME_S <= 560);
  truthy('guard: a run the shell tool moved to the background is read from the run log, not run again',
    /wait for the end record of that label in \/tmp\/x\/runs\.jsonl/.test(guardRules(guardCfg)) && /Each label runs once/.test(guardRules(guardCfg)));
  truthy('guard: the rules keep a pipe out of the guarded command line, where it would hide a failed suite',
    /pipe the guard command itself \(`\.\.\. 2>&1 \| tee <log file>`\)/.test(guardRules(guardCfg)));
  truthy('guard: the rules send a command line with a single quote through a script file',
    /holds a single quote goes into a script file, and the guard runs that: `-- bash \/tmp\/x\/<label>\.sh`/.test(guardRules(guardCfg)));
  truthy('guard: an exit code of the suite is not read as a failure of the guard',
    /A run that has ended with no verdict line and no end record started nothing/.test(guardRules(guardCfg)) && !/exit code of 3/.test(guardRules(guardCfg)));
  truthy('guard: the limits step calls the guard with the measured run and the memory share',
    limitsStep(guardCfg, 12, 300, 4096).includes('python3 "/g/bounded-run.py" limits --wall 12 --peak-mb 300 --share-mb 4096'));
  eq('guard: the memory share is a part of what the baseline run had', 2730, helpers.shareMb(healthyBaseline(), 6));
  eq('guard: the cost of a suite run is the larger of the live tree and the fresh worktree',
    { wall_s: 20, peak_mb: 400 }, helpers.worktreeCost(healthyBaseline()));
  eq('guard: every component gets a worker where the memory holds them all', 6, workerJobs(true, 6, healthyBaseline()));
  eq('guard: fewer workers run at once where the memory holds fewer', 2, workerJobs(true, 6, { ...healthyBaseline(), memory_limit_mb: 4096, worktree_peak_mb: 900 }));
  eq('guard: one worker runs where the memory holds not even one at twice its peak', 1, workerJobs(true, 6, { ...healthyBaseline(), memory_limit_mb: 1000 }));
  eq('guard: serialized workers run one at a time', 1, workerJobs(false, 6, healthyBaseline()));

  // The guard is enforced by detection.
  const guarded = { component: 'core', audited: true, mutants: [{ run_label: 'w2-m1' }, { run_label: 'w2-m2' }] };
  eq('guard check: every label proven leaves the worker as it is', guarded, applyGuardCheck(guarded, 2, { missing: [] }));
  const bypassed = applyGuardCheck({ ...guarded, noops: [{}], delays: [{}], flakes: [{}] }, 2, { missing: ['w2-m2'] });
  eq('guard check: nothing a rejected worker measured stays in its result',
    [0, 0, 0, 0], [bypassed.mutants, bypassed.noops, bypassed.delays, bypassed.flakes].map((l) => l.length));
  eq('guard check: a label with no end record makes the worker not audited', false, bypassed.audited);
  truthy('guard check: the reason says the runs bypassed the guard and names the label',
    /bypassed the guard/.test(bypassed.not_audited_reason) && bypassed.not_audited_reason.includes('w2-m2'));
  eq('guard check: a label of another worker, a repeated label and an absent one are all unproven',
    ['w3-m1', 'w2-m1', '(none)'],
    unprovenRuns([{ run_label: 'w2-m1' }, { run_label: 'w3-m1' }, { run_label: 'w2-m1' }, {}], 'w2', []));
  eq('guard check: the label of a run made again is proven, the label of another kind of run is not',
    ['w2-m1-reach'],
    unprovenRuns([{ run_label: 'w2-m1-redo' }, { run_label: 'w2-m2-redo2' }, { run_label: 'w2-m3-redo-redo' }, { run_label: 'w2-m1-reach' }], 'w2', []));
  truthy('guardRules: a run made again takes its label with -redo', /takes its label with `-redo` added/.test(guardRules(guardCfg)));
  const truth = { ran: true, integrity_ok: true, mutants: [{ run_label: 'truth-m1', outcome: 'KILLED' }] };
  eq('guard check: a coverage-truth probe with every label proven stays as it is', truth, applyTruthGuardCheck(truth, { missing: [] }));
  const truthBypassed = applyTruthGuardCheck(truth, { missing: ['truth-m1'] });
  truthy('guard check: a coverage-truth probe with an unlogged mutant run did not run and keeps no mutant',
    truthBypassed.ran === false && truthBypassed.mutants.length === 0 &&
    /bypassed the guard/.test(truthBypassed.skipped_reason) && truthBypassed.skipped_reason.includes('truth-m1'));
  eq('guard check: a dead check agent leaves the coverage-truth probe as not run', false, applyTruthGuardCheck(truth, null).ran);
  truthy('coverage-truth schema: a mutant record requires its run label',
    helpers.COVERAGE_TRUTH_SCHEMA.properties.mutants.items.required.includes('run_label'));
  eq('guard check: a check agent that died proves nothing', false, applyGuardCheck(guarded, 2, null).audited);
  truthy('worker schema: a mutant record requires its run label and may be RUNAWAY',
    WORKER_SCHEMA.properties.mutants.items.required.includes('run_label') &&
    WORKER_SCHEMA.properties.mutants.items.properties.outcome.enum.includes('RUNAWAY'));

  const red = baselineAbort({ ...healthyBaseline(), green: false, red_details: 'test_foo failed' });
  truthy('baselineAbort: a red suite aborts as unauditable', red && /suite is red/.test(red.reason));
  truthy('baselineAbort: the red abort carries the failing tests', red && red.evidence.includes('test_foo failed'));
  // abortReport keys the verdict off this prefix ('untrustworthy' vs 'not-auditable').
  truthy('baselineAbort: the red reason keeps the prefix the verdict is keyed on',
    red && red.reason.startsWith('suite is red'));

  // Coverage is an optional INPUT, not a gate: the audit proves reachability per site with
  // its own throw probes, so a repo with no coverage command is fully auditable. Each of
  // these three shapes used to abort the run before the first mutant was ever applied.
  eq('baselineAbort: no coverage command does not abort — reachability is measured, not read',
    null, baselineAbort({ ...healthyBaseline(), coverage: { obtained: false, how_to_enable: 'add `make coverage`' } }));
  eq('baselineAbort: a coverage payload the validator rejected does not abort either',
    null, baselineAbort({ ...healthyBaseline(), coverage: { obtained: false, producer_cmd: 'make cov', validation_errors: 'line 3: bad range' } }));
  eq('baselineAbort: obtained=true with no summary file does not abort',
    null, baselineAbort({ ...healthyBaseline(), coverage: { obtained: true, producer_cmd: 'make cov' } }));

  // ── reachabilitySummary ──────────────────────────────────────────────────────
  // What the throw probes proved, and the denominator the verdict cap keys on.
  const mut = (over) => ({ file: 'src/a.js', line: 1, diff: 'd', operator: 'negate-condition',
    stated_behavior_change: 'b', outcome: 'SURVIVED', reached: 'yes', ...over });

  eq('reachabilitySummary: an empty run counts nothing',
    { sites: 0, unreached: 0, inconclusive: 0, reached: 0, runaway: 0, killed: 0, scored: 0, kill_rate: null }, reachabilitySummary([]));
  eq('reachabilitySummary: each outcome lands in its own bucket',
    { sites: 4, unreached: 1, inconclusive: 1, reached: 2, runaway: 0, killed: 1, scored: 3, kill_rate: 0.333 },
    reachabilitySummary([{ audited: true, mutants: [
      mut({ outcome: 'KILLED' }), mut({}), mut({ reached: 'no' }), mut({ reached: 'inconclusive' })] }]));
  // The guard ended the run, so it proved nothing about the line: no site, its own count.
  eq('reachabilitySummary: a RUNAWAY mutant is no site and is counted on its own',
    { sites: 1, unreached: 0, inconclusive: 0, reached: 1, runaway: 2, killed: 1, scored: 1, kill_rate: 1 },
    reachabilitySummary([{ audited: true, mutants: [
      mut({ outcome: 'KILLED' }), mut({ outcome: 'RUNAWAY', reached: 'inconclusive' }), mut({ outcome: 'RUNAWAY', reached: 'inconclusive' })] }]));
  // A component that never completed the protocol proves nothing about what the tests run.
  eq('reachabilitySummary: an unaudited component contributes nothing',
    { sites: 0, unreached: 0, inconclusive: 0, reached: 0, runaway: 0, killed: 0, scored: 0, kill_rate: null },
    reachabilitySummary([{ audited: false, mutants: [mut({ reached: 'no' })] }]));
  // A range assertion passes for every value in the range, so it pins nothing: the ratio
  // decides whether a suite can be called strong, and moving it would fail no test.
  eq('reachabilitySummary: the cap ratio is exactly one third', 1 / 3, UNREACHED_CAP_RATIO);

  // ── scoreabilityAbort ────────────────────────────────────────────────────────
  const worker = (over) => ({ component: 'core', audited: true, mutants: [], noops: [], delays: [], flakes: [], ...over });

  eq('scoreabilityAbort: a scoreable mutant means no abort', null,
    scoreabilityAbort([worker({ mutants: [{ outcome: 'KILLED' }] })]));
  // The other three axes are real measurements; aborting on a zero mutant count alone
  // would discard them and label a run that did measure something 'not-auditable'.
  eq('scoreabilityAbort: a flake alone is still a measurement', null,
    scoreabilityAbort([worker({ flakes: [{ test: 't', symptom: 's' }] })]));
  eq('scoreabilityAbort: a no-op break alone is still a measurement', null,
    scoreabilityAbort([worker({ noops: [{ file: 'f', diff: 'd', broke: true }] })]));
  eq('scoreabilityAbort: a delay result alone is still a measurement', null,
    scoreabilityAbort([worker({ delays: [{ file: 'f', line: 1, broke: false }] })]));
  // Only AUDITED components count toward the score's denominator.
  truthy('scoreabilityAbort: RUNAWAY mutants alone leave nothing to score',
    scoreabilityAbort([worker({ mutants: [{ outcome: 'RUNAWAY' }] })]));
  truthy('scoreabilityAbort: mutants on an unaudited component do not count as scoreable',
    scoreabilityAbort([worker({ audited: false, mutants: [{ outcome: 'KILLED' }] })]));

  const nobodyFinished = scoreabilityAbort([
    { component: 'core', audited: false, not_audited_reason: 'selector never went green' },
  ]);
  truthy('scoreabilityAbort: no audited component reports that nothing was measured',
    nobodyFinished && /nothing was measured/.test(nobodyFinished.reason));
  eq('scoreabilityAbort: the audited count is reported', 0, nobodyFinished && nobodyFinished.auditedCount);
  truthy('scoreabilityAbort: an unaudited worker line carries its reason',
    nobodyFinished && nobodyFinished.perWorker.includes('selector never went green'));

  // The second, easily-missed way in: workers completed but the verify stage refuted
  // every mutant as equivalent, so they end audited with an empty array. A fixed reason
  // string would be false here.
  const finishedEmpty = scoreabilityAbort([worker({ notes: '[verify: dropped equivalent mutant]' })]);
  truthy('scoreabilityAbort: audited-but-empty reports the right reason, not "nothing ran"',
    finishedEmpty && /every audited component finished with no scoreable mutant/.test(finishedEmpty.reason));
  eq('scoreabilityAbort: the audited count distinguishes the two cases', 1, finishedEmpty && finishedEmpty.auditedCount);
  truthy('scoreabilityAbort: an audited-but-empty worker line shows 0 scoreable mutants and its notes',
    finishedEmpty && finishedEmpty.perWorker.includes('audited, 0 scoreable mutants') &&
    finishedEmpty.perWorker.includes('[verify: dropped equivalent mutant]'));
  // A filter on !audited would print an empty block while the counts above say otherwise.
  truthy('scoreabilityAbort: every worker gets a line, audited or not',
    (scoreabilityAbort([worker({}), { component: 'other', audited: false }]) || { perWorker: '' })
      .perWorker.split('\n').length === 2);

  // ── findingSignals ───────────────────────────────────────────────────────────
  // What the cap counts. A killed mutant is the suite working, so counting it would stop the
  // audit early on a strong suite — exactly backwards.
  eq('findingSignals: a dead worker contributes nothing', 0, findingSignals(null));
  eq('findingSignals: killed mutants do not count', 0,
    findingSignals({ mutants: [{ outcome: 'KILLED' }, { outcome: 'KILLED' }] }));
  eq('findingSignals: a RUNAWAY mutant is no finding', 0,
    findingSignals({ mutants: [{ outcome: 'RUNAWAY' }] }));
  eq('findingSignals: survivors, flakes and brittle breaks all count', 4,
    findingSignals({
      mutants: [{ outcome: 'SURVIVED' }, { outcome: 'KILLED' }, { outcome: 'SURVIVED' }],
      flakes: [{ test: 'a', symptom: 'b' }],
      noops: [{ broke: true }, { broke: false }],
    }));

  // ── notCheckedList ───────────────────────────────────────────────────────────
  const baseNotChecked = {
    level: 'low',
    dial: DIALS.low,
    baseline: { ...healthyBaseline(), shuffle_flag: '', dirty_tree: true },
    components: [{ name: 'core' }],
    workerResults: [{ component: 'core' }],
    skippedComponents: ['extra'],
  };
  const lowList = notCheckedList(baseNotChecked);
  const has = (needle) => lowList.some((s) => s.includes(needle));
  truthy('notCheckedList: names the component beyond the level cap', has('component extra'));
  truthy('notCheckedList: names the missing shuffle flag', has('test-order shuffle'));
  truthy('notCheckedList: names the skipped verify pass', has('equivalent-mutant verification'));
  truthy('notCheckedList: says the verify pass runs at high and ultra',
    lowList.some((s) => /level=high and level=ultra/.test(s)));
  truthy('notCheckedList: names the skipped hermeticity probe', has('hermeticity probe'));
  truthy('notCheckedList: names the skipped no-op probes', has('specificity'));
  truthy('notCheckedList: names the skipped delay injection', has('delay injection'));
  truthy('notCheckedList: names the skipped coverage-truth probe', has('coverage-truth probe'));
  truthy('notCheckedList: says the coverage report was taken on trust when unprobed',
    lowList.some((s) => /taken on trust/.test(s)));
  truthy('notCheckedList: names the skipped denial probe', has('unit-isolation denial probe'));
  truthy('notCheckedList: warns that the audit measures HEAD, not the dirty tree',
    has('uncommitted working-tree changes'));
  // A coverage report the repo does not have is no longer a blocker, but its absence still
  // has to be said: unmentioned, the reader assumes sites were ranked by one.
  truthy('notCheckedList: an absent coverage report is disclosed, not hidden',
    notCheckedList({ ...baseNotChecked, baseline: { ...healthyBaseline(), coverage: { obtained: false } } })
      .some((s) => /repository coverage report/.test(s)));
  truthy('notCheckedList: a repo WITH coverage says nothing about a missing report',
    !lowList.some((s) => /repository coverage report/.test(s)));
  // obtained=true with no summary_file leaves nothing to read, so the orchestration treats
  // coverage as absent. This list has to agree with it: the shape used to abort the run, so
  // it only became reachable when coverage stopped being a gate, and a silent skip here
  // would read as a ranking hint the audit never had.
  truthy('notCheckedList: obtained=true with no summary file counts as no coverage report',
    notCheckedList({ ...baseNotChecked, baseline: { ...healthyBaseline(), coverage: { obtained: true, producer_cmd: 'make cov' } } })
      .some((s) => /repository coverage report/.test(s)));

  // A probe that was BUDGETED but could not run is the dangerous case: with nothing said,
  // its absence from the findings reads as a clean measurement.
  const probeSkipped = notCheckedList({
    ...baseNotChecked,
    level: 'high',
    dial: DIALS.high,
    baseline: healthyBaseline(),
    skippedComponents: [],
    probes: { denial_skipped: 'the repository declares no unit/integration split' },
  });
  truthy('notCheckedList: a budgeted probe that could not run names its reason',
    probeSkipped.some((s) => /declares no unit\/integration split/.test(s)));

  // A component the findings cap stopped us reaching has a null worker result, exactly like
  // one whose agent died. Reporting it as a failure would send the reader chasing a crash
  // that never happened, so the cap must claim its own components.
  const cappedList = notCheckedList({
    ...baseNotChecked,
    components: [{ name: 'core' }, { name: 'billing' }],
    workerResults: [{ component: 'core' }, null],
    cappedComponents: ['billing'],
  });
  truthy('notCheckedList: a capped component says the run was already full',
    cappedList.some((s) => /component billing — never audited/.test(s)));
  truthy('notCheckedList: a capped component is NOT reported as a failed worker',
    !cappedList.some((s) => /component billing — worker agent failed/.test(s)));
  truthy('notCheckedList: a genuinely failed worker is still reported as one',
    notCheckedList({
      ...baseNotChecked,
      components: [{ name: 'core' }, { name: 'billing' }],
      workerResults: [{ component: 'core' }, null],
    }).some((s) => /component billing — worker agent failed/.test(s)));

  const highList = notCheckedList({
    ...baseNotChecked,
    level: 'high',
    dial: DIALS.high,
    baseline: healthyBaseline(),
    skippedComponents: [],
  });
  eq('notCheckedList: a full high run with a shuffle flag has nothing to disclaim', [], highList);
  truthy('notCheckedList: a worker that died is named',
    notCheckedList({ ...baseNotChecked, dial: DIALS.high, baseline: healthyBaseline(), skippedComponents: [], workerResults: [null] })
      .some((s) => s.includes('worker agent failed')));

  // ── bad-args bailout (orchestration) ─────────────────────────────────────────
  truthy('bailout: bad args return the diagnostic error object',
    ret && typeof ret.error === 'string' && /repoRoot, scriptsDir and guard/.test(ret.error),
    `got ${JSON.stringify(ret)}`);
  eq('bailout: the error object echoes the received args type', 'string', ret && ret.got && ret.got.type);
  if (!agentCalled) ok('bailout: no agent spawned on the bad-args path');
  else bad('bailout: no agent spawned on the bad-args path');

  // ── orchestration ────────────────────────────────────────────────────────────
  // Drive the FULL baseline → grouping → workers → (verify) → synthesis pipeline through
  // stubbed hooks. Without this the orchestration block never executes, so a variable
  // dropped from its destructure would throw a ReferenceError only mid-audit — after
  // workers have already mutated production files.
  const runAudit = async (over, agentOver = {}) => {
    const labels = [];
    const prompts = [];
    const efforts = [];
    const agent = async (prompt, opts = {}) => {
      labels.push(opts.label);
      prompts.push(prompt);
      efforts.push(opts.effort);
      if (agentOver[opts.label]) return agentOver[opts.label];
      if (opts.label === 'baseline') return agentOver.baseline || healthyBaseline();
      if (opts.label === 'grouping') {
        return { components: [{ name: 'core', prod_paths: ['src/a.js'], test_selector: 'make test' }] };
      }
      if (opts.label.startsWith('worker:')) {
        const survivors = agentOver.__workerSurvivors || 1;
        // The stub components are 'core' (index 0) and 'comp-<n>' (index n - 1).
        const componentNumber = Number(opts.label.replace(/\D/g, ''));
        const workerIndex = componentNumber ? componentNumber - 1 : 0;
        return {
          component: opts.label.slice('worker:'.length), audited: true, integrity_ok: true,
          mutants: Array.from({ length: survivors }, (_, i) => ({
            file: 'src/a.js', line: i + 1, diff: 'd', stated_behavior_change: 'b',
            run_label: `w${workerIndex}-m${i + 1}`,
            outcome: (agentOver.__workerOutcomes || [])[i] || 'SURVIVED',
            reached: Array.isArray(agentOver.__workerReached)
              ? (agentOver.__workerReached[i] || 'yes')
              : (agentOver.__workerReached || 'yes'),
          })),
          noops: [], delays: [], flakes: [],
        };
      }
      if (opts.label === 'coverage-truth') {
        return {
          ran: true, integrity_ok: true,
          mutants: [{ file: 'src/a.js', line: 9, diff: 'd', why_suspected: 'driven by a subprocess test', run_label: 'truth-m1', outcome: 'KILLED', killed_by: 'test_x' }],
        };
      }
      if (opts.label.startsWith('guard-check:')) return { missing: [] };
      if (opts.label.startsWith('hermeticity-')) return { passed: true, output_digest: 'same' };
      if (opts.label === 'denial') return { ran: true, failures: [{ test: 'test_db', error: 'connection refused' }] };
      if (opts.label.startsWith('verify-mutant:')) return (agentOver.__verify || (() => ({ refuted: false })))(prompt);
      return { verdict: 'adequate', headline: 'h', findings: [], proposals: [], checked: 'c', not_checked: [] };
    };
    const { ret } = await load({
      agent,
      args: { repoRoot: '/repo', scriptsDir: '/s/scripts', guard: '/g/bounded-run.py', scratchDir: '/tmp/sc', ...over },
      log: () => {},
      phase: () => {},
      // The runtime returns copies of what the thunks return, never the same objects.
      parallel: async (thunks) => JSON.parse(JSON.stringify(await Promise.all(thunks.map((t) => t())))),
      pipeline: async (items, ...stages) => Promise.all(items.map(async (item, i) => {
        let v = item;
        for (const s of stages) v = await s(v, item, i);
        return v;
      })),
    });
    return { ret, labels, prompts, efforts };
  };
  const promptsOf = (run, prefix) => run.prompts.filter((p, i) => run.labels[i].startsWith(prefix));

  const deep = await runAudit({ level: 'ultra' });
  eq('orchestration: the audit completes and reports', 'adequate',
    deep.ret && deep.ret.report && deep.ret.report.verdict);
  eq('orchestration: it does not abort', undefined, deep.ret && deep.ret.aborted);
  eq('orchestration: ultra verifies the surviving mutant',
    1, deep.labels.filter((l) => l.startsWith('verify-mutant:')).length);
  eq('orchestration: the mutant run labels of the coverage-truth probe and of the worker are checked against the run log',
    ['python3 "/g/bounded-run.py" check --log /tmp/sc/runs.jsonl --labels truth-m1',
      'python3 "/g/bounded-run.py" check --log /tmp/sc/runs.jsonl --labels w0-m1'],
    promptsOf(deep, 'guard-check:').map((p) => p.split('\n  ')[1]));
  eq('orchestration: the guard check is a low-effort agent',
    'low', deep.efforts[deep.labels.indexOf('guard-check:core')]);
  eq('orchestration: the level is echoed back', 'ultra', deep.ret && deep.ret.level);
  // The regression that motivates driving the pipeline: repoRoot and scratchDir reach the
  // worker prompt, which is where worktrees are created and production files are mutated.
  truthy('orchestration: the repo root reaches the worker prompt',
    deep.prompts.some((p) => p.includes('/repo')));
  truthy('orchestration: the scratch dir reaches the worker prompt',
    deep.prompts.some((p) => p.includes('/tmp/sc')));
  // An edit that never reached the tested tree survives every test, so an unproven landing
  // reads as a blind spot the suite does not have.
  truthy('orchestration: a worktree worker proves each edit landed before the run',
    deep.prompts.some((p, i) => deep.labels[i].startsWith('worker:') &&
      /LANDING CHECK: .*git -C \/tmp\/sc\/wt-\d+ diff --quiet -- <relpath>` must exit 1 .*name it in notes\. After each revert the same command must exit 0/.test(p)));

  // ── the verify verdicts reach the worker records ────────────────────────────
  const verified = await runAudit({ level: 'high' }, {
    __workerSurvivors: 3,
    __verify: (prompt) => (/src\/a\.js:1 /.test(prompt) ? { refuted: true, reason: 'equivalent' }
      : /src\/a\.js:2 /.test(prompt) ? null : { refuted: false }),
  });
  const verifiedMutants = verified.ret.raw.workers[0].mutants;
  eq('verify: a refuted mutant leaves the worker record', [2, 3], verifiedMutants.map((m) => m.line));
  eq('verify: a mutant whose verify agent died is marked', [true, undefined], verifiedMutants.map((m) => m.verify_failed));

  truthy('kill_rate: synthesis gets the rate the code computed from the verified records',
    promptsOf(verified, 'synthesis').every((p) => p.includes('"scored": 2') && p.includes('kill_rate = the kill_rate in REACHABILITY above')
      && p.includes('[{"component":"core","kill_rate":0}]')));
  truthy('baseline: a run that is not ok skips the steps whose results the abort discards',
    promptsOf(verified, 'baseline').every((p) => /On any verdict but ok the audit stops/.test(p) && !/still attempt steps/.test(p)));

  // ── the findings cap ─────────────────────────────────────────────────────────
  // Workers that failed the hermeticity probe run one at a time, which is the path the cap
  // is built for: each component's findings land before the next component starts. A
  // parallel run fans out inside the concurrency width instead, so the cap can only catch a
  // queued tail.
  const manyComponents = (n) => ({
    components: Array.from({ length: n }, (_, i) => ({
      name: `comp-${i + 1}`, prod_paths: [`src/${i + 1}.js`], test_selector: 'make test',
    })),
  });
  const serialCap = await runAudit({ level: 'medium' }, {
    'hermeticity-1': { passed: false, output_digest: 'port clash' },
    grouping: manyComponents(6),
    __workerSurvivors: 7,
  });
  const serialWorkers = serialCap.labels.filter((l) => l.startsWith('worker:'));
  truthy('orchestration: serialized workers still work in worktrees of their own',
    promptsOf(serialCap, 'worker:').every((p, i) => p.includes(`git -C /repo worktree add --detach /tmp/sc/wt-${i} HEAD`)));
  truthy('orchestration: every worktree of the audit is detached, as a guard can refuse any other',
    ['baseline', 'hermeticity-', 'worker:'].every((prefix) =>
      promptsOf(serialCap, prefix).length > 0 && promptsOf(serialCap, prefix).every((p) => p.includes('worktree add --detach /tmp/sc/')))
    && !serialCap.prompts.some((p) => /worktree add (?!--detach|fails)/.test(p)));
  truthy('orchestration: a worker with no worktree runs no selector',
    promptsOf(serialCap, 'worker:').every((p, i) => p.includes(`Run no selector until \`cd /tmp/sc/wt-${i}\` succeeds`)));
  eq('cap: a serialized audit stops taking on components once the findings are in', 3, serialWorkers.length);
  // raw.not_checked is the list assembled in code; report.not_checked is the agent's copy
  // of it, so the code-assembled one is what proves the cap cannot go unmentioned.
  truthy('cap: the components it never reached are named in not_checked',
    serialCap.ret.raw.not_checked.some((s) => /comp-4 — never audited/.test(s)),
    JSON.stringify(serialCap.ret.raw.not_checked));
  truthy('cap: a skipped component is not reported as a failed worker',
    !serialCap.ret.raw.not_checked.some((s) => /comp-4 — worker agent failed/.test(s)));
  truthy('cap: synthesis is told the run was capped so kill_rate is not read as whole-suite',
    serialCap.prompts.some((p, i) => serialCap.labels[i] === 'synthesis' && /FINDINGS CAP \(binding\)/.test(p)),
    'the synthesis prompt never mentioned the cap');

  // Under the cap every component is still audited.
  const noCap = await runAudit({ level: 'medium' }, {
    'hermeticity-1': { passed: false, output_digest: 'port clash' },
    grouping: manyComponents(6),
    __workerSurvivors: 1,
  });
  eq('cap: an audit under the cap works every component',
    6, noCap.labels.filter((l) => l.startsWith('worker:')).length);
  truthy('cap: an uncapped run does not tell synthesis it was capped',
    !noCap.prompts.some((p, i) => noCap.labels[i] === 'synthesis' && /FINDINGS CAP/.test(p)));

  const shallow = await runAudit({ level: 'medium' });
  eq('orchestration: below high nothing is verified',
    0, shallow.labels.filter((l) => l.startsWith('verify-mutant:')).length);
  eq('orchestration: the shallow run still reports', 'adequate',
    shallow.ret && shallow.ret.report && shallow.ret.report.verdict);

  // ── a repository with no coverage report ─────────────────────────────────────
  // The change this whole design turns on: coverage used to gate the audit, so a repo
  // without a conforming command got a remediation report and no measurement at all.
  const noCoverageBaseline = {
    ...healthyBaseline(),
    coverage: { obtained: false, how_to_enable: 'add a command emitting the neutral schema' },
  };
  const bare = await runAudit({ level: 'medium' }, { baseline: noCoverageBaseline });
  eq('no-coverage: the audit runs to a report instead of aborting', undefined, bare.ret && bare.ret.aborted);
  truthy('no-coverage: synthesis gets the how_to_enable text it must quote',
    promptsOf(bare, 'synthesis').some((p) => p.includes('add a command emitting the neutral schema')));
  const rejected = await runAudit({ level: 'medium' }, { baseline: {
    ...healthyBaseline(),
    coverage: { obtained: false, producer_cmd: 'make cov', validation_errors: 'no files key' },
  } });
  truthy('rejected coverage: synthesis gets the command and the error, and does not call it missing',
    promptsOf(rejected, 'synthesis').every((p) => p.includes('make cov') && p.includes('no files key')
      && !p.includes('exposes NO coverage command') && !p.includes('exposes no coverage-summary command')));
  eq('no-coverage: components are still worked', 1, bare.labels.filter((l) => l.startsWith('worker:')).length);
  // Nothing to check against: the probe exists to catch a coverage command that
  // under-reports, and there is no command. Spending a suite run on it would prove nothing.
  eq('no-coverage: no coverage-truth agent is spawned', 0, bare.labels.filter((l) => l === 'coverage-truth').length);
  truthy('no-coverage: the skipped coverage-truth probe carries its reason into synthesis',
    bare.prompts.some((p) => /no conforming coverage-summary command/.test(p)));
  truthy('no-coverage: the absence reaches the report as not-checked',
    bare.ret.raw.not_checked.some((s) => /repository coverage report/.test(s)));
  // The worker must be told to measure rather than to look for a summary file that is
  // not there — a prompt that still points at coverage_summary.json would strand it.
  truthy('no-coverage: the worker prompt sends the agent to measure reachability directly',
    bare.prompts.some((p, i) => bare.labels[i].startsWith('worker:') && /No coverage report is available/.test(p)));
  truthy('no-coverage: the worker prompt does not point at a coverage summary that does not exist',
    !bare.prompts.some((p, i) => bare.labels[i].startsWith('worker:') && /coverage_summary\.json/.test(p)));
  // A guessed list of untested files would be read as measured. There is none to guess from.
  truthy('no-coverage: grouping is told to return an empty untested_churn rather than guess',
    bare.prompts.some((p, i) => bare.labels[i] === 'grouping' && /return an EMPTY array/.test(p)));

  // With a coverage report the hint is offered — as a ranking preference, never a filter.
  const withCoverage = await runAudit({ level: 'medium' });
  truthy('coverage present: the worker gets the summary as a ranking hint, not a filter',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /RANKING preference, never a filter/.test(p)));

  // ── the reachability probe ───────────────────────────────────────────────────
  // Every survivor costs one extra run, and that run is what makes the survivor readable.
  truthy('reachability: the worker is told to probe survivors and not killed mutants',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /one probe per SURVIVING mutant/.test(p) && /A KILLED mutant needs no probe/.test(p)));
  truthy('reachability: a green selector under a throw is reported as untested code, not a weak test',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /UNTESTED CODE, not a weak assertion/.test(p)));
  // A throw that will not compile, or one a broad catch could swallow, decides nothing.
  truthy('reachability: an undecidable probe is inconclusive rather than guessed',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /reached="inconclusive"/.test(p)));
  // Found by the first real run of this protocol against this repo: two browser-side probes
  // went red without the marker ever appearing, because test-browser.js registers no
  // pageerror handler. The worker improvised correctly; the prompt must not need it to.
  truthy('reachability: a red selector counts even when the runner never echoes the marker',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /marker is nowhere in the output/.test(p)));
  // And the green case is the one that needs proof: without a control throw on a line the
  // tests do reach, "no test runs this line" and "this harness swallows throws" are the
  // same observation, and they are opposite findings.
  truthy('reachability: a green selector needs a control probe before it means unreached',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i].startsWith('worker:') &&
      /CONTROL probe/.test(p) && /Control ALSO stays green/.test(p)));
  truthy('reachability: kill_rate excludes the sites no test reaches',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i] === 'synthesis' &&
      /Survivors with reached="no" leave BOTH halves/.test(p)));

  truthy('kill_rate: a suite with no scored mutant gets no rate, and that is not a low one',
    withCoverage.prompts.some((p, i) => withCoverage.labels[i] === 'synthesis' &&
      /where it is null, leave it out/.test(p) && /one left out is not low/.test(p)));

  // A perfect kill_rate over the few sites the tests DO reach is not strength.
  const mostlyUnreached = await runAudit({ level: 'medium' }, { __workerReached: 'no' });
  truthy('reachability: a suite that runs almost none of the probed code cannot be strong',
    mostlyUnreached.prompts.some((p, i) => mostlyUnreached.labels[i] === 'synthesis' &&
      /REACHABILITY CAP \(binding\)/.test(p)));
  truthy('reachability: the cap makes the headline give the share no test reaches',
    mostlyUnreached.prompts.some((p) => /share of mutation sites that no test reaches/.test(p)));
  // "probed" would read as survivors only, which is the smaller number: the same share
  // would then look larger than it is. The denominator is every mutation site.
  truthy('reachability: the cap names its denominator as mutation sites, not probes',
    mostlyUnreached.prompts.some((p) => /of the 1 mutation sites are run by NO test/.test(p)));
  truthy('reachability: a reached suite is not capped',
    !withCoverage.prompts.some((p) => /REACHABILITY CAP/.test(p)));
  eq('reachability: the measured counts are returned raw for the relay',
    { sites: 1, unreached: 1, inconclusive: 0, reached: 0, runaway: 0, killed: 0, scored: 0, kill_rate: null }, mostlyUnreached.ret.raw.reachability);

  // The cap's exact boundary, from both sides. `>=` is the intended comparison, so one
  // unreached site in three must fire it and one in four must not — and the arithmetic has to
  // survive binary floating point, where a third of three sites is the awkward case.
  const capAtBoundary = await runAudit({ level: 'medium' }, {
    __workerSurvivors: 3, __workerReached: ['no', 'yes', 'yes'],
  });
  truthy('cap boundary: exactly one third unreached fires the reachability cap',
    capAtBoundary.prompts.some((p, i) => capAtBoundary.labels[i] === 'synthesis' &&
      /REACHABILITY CAP \(binding\)/.test(p)),
    'one unreached of three did not trip the cap');
  const capBelowBoundary = await runAudit({ level: 'medium' }, {
    __workerSurvivors: 4, __workerReached: ['no', 'yes', 'yes', 'yes'],
  });
  truthy('cap boundary: one unreached in four stays under the cap',
    !capBelowBoundary.prompts.some((p, i) => capBelowBoundary.labels[i] === 'synthesis' &&
      /REACHABILITY CAP \(binding\)/.test(p)),
    'one unreached of four tripped the cap');

  // Refuting a proven-unreached survivor would spend an agent to argue away a measurement.
  const unreachedDeep = await runAudit({ level: 'ultra' }, { __workerReached: 'no' });
  eq('reachability: a proven-unreached survivor is not sent to the equivalent-mutant refuter',
    0, unreachedDeep.labels.filter((l) => l.startsWith('verify-mutant:')).length);

  // ── the audit-wide probes ────────────────────────────────────────────────────
  const declaredSplit = {
    ...healthyBaseline(),
    unit_split: {
      declared: true, unit_selector: 'make test-unit', source: 'CONTRIBUTING.md',
      external_env: ['DATABASE_URL'], deny_recipe: 'DATABASE_URL=postgres://127.0.0.1:1',
    },
  };
  const probed = await runAudit({ level: 'medium' }, { baseline: declaredSplit });
  eq('probes: the coverage-truth probe runs once for the whole audit, not once per component',
    1, probed.labels.filter((l) => l === 'coverage-truth').length);
  eq('probes: the denial probe runs once when the repo declares a unit split',
    1, probed.labels.filter((l) => l === 'denial').length);
  truthy('probes: the declared unit selector reaches the denial agent',
    probed.prompts.some((p) => p.includes('make test-unit')));
  // The cap is the whole point of the probe: kill_rate was measured on sites drawn from
  // coverage data this run just proved incomplete, so the top label is off the table.
  truthy('probes: a killed coverage-truth mutant caps the verdict below strong',
    probed.prompts.some((p) => /COVERAGE CAP \(binding\)/.test(p)));
  truthy('probes: the cap tells the headline to say the coverage source is unreliable',
    probed.prompts.some((p) => /coverage source is unreliable/.test(p)));

  eq('probes: level=low spawns neither audit-wide probe',
    0, (await runAudit({ level: 'low' })).labels.filter((l) => l === 'coverage-truth' || l === 'denial').length);

  // With no declared split the probe is skipped with a reason rather than guessed at from
  // file names — and the reason has to reach the report.
  const noSplit = await runAudit({ level: 'medium' });
  eq('probes: an undeclared unit split spawns no denial agent',
    0, noSplit.labels.filter((l) => l === 'denial').length);
  truthy('probes: the skipped denial probe carries its reason into the synthesis prompt',
    noSplit.prompts.some((p) => /declares no unit\/integration split/.test(p)));

  // The vacuous-probe regression, found by running this against two real repositories:
  // both declare a unit/integration split, and NEITHER routes an external dependency
  // through the environment (one reads only USER/PATH, the other runs entirely on
  // in-process fakes). A denied run there passes while denying nothing, and an empty
  // failures list would be reported as proven isolation. It must report NOT RUN instead.
  const nothingToDeny = await runAudit({ level: 'medium' }, {
    baseline: {
      ...healthyBaseline(),
      unit_split: { declared: true, unit_selector: 'go test ./...', source: 'docs/TESTING.md', external_env: [], deny_recipe: '' },
    },
  });
  eq('probes: a declared split with nothing to deny spawns no denial agent',
    0, nothingToDeny.labels.filter((l) => l === 'denial').length);
  truthy('probes: "nothing to deny" reaches the report as not-checked, not as clean isolation',
    nothingToDeny.prompts.some((p) => /nothing external to deny/.test(p)));
  // The distinction the report must preserve: no isolation finding may be inferred from
  // the absence of failures when the probe never ran.
  truthy('probes: the not-run reason states that a denied run would prove nothing',
    nothingToDeny.prompts.some((p) => /would prove nothing about isolation/.test(p)));

  // Each abort gate must produce a remediation report through the real pipeline, not crash.
  const redRun = await runAudit({ level: 'low' }, { baseline: { ...healthyBaseline(), green: false, red_details: 'test_x failed' } });
  eq('orchestration: a red baseline aborts with a remediation report', true, redRun.ret && redRun.ret.aborted);
  truthy('orchestration: the red abort names its reason',
    redRun.ret && /suite is red/.test(redRun.ret.abort_reason || ''));
  truthy('orchestration: the abort still returns a report object', redRun.ret && !!redRun.ret.report);
  eq('orchestration: an aborted run spawns no worker',
    0, redRun.labels.filter((l) => l.startsWith('worker:')).length);

  const slow = await runAudit({ level: 'low' }, { baseline: { ...healthyBaseline(), run_verdict: 'timeout', green: false } });
  truthy('orchestration: a timed-out baseline aborts as too slow, not as red (gate ordering)',
    slow.ret && /too slow/.test(slow.ret.abort_reason || ''), `got ${slow.ret && slow.ret.abort_reason}`);

  const noWorktreeRun = await runAudit({ level: 'medium' }, {
    baseline: { ...healthyBaseline(), worktree_ok: false, worktree_fail_reason: 'needs the gitignored .env.test' },
  });
  truthy('orchestration: a suite that is not green in a worktree aborts with a remediation report',
    noWorktreeRun.ret && noWorktreeRun.ret.aborted && /fresh worktree/.test(noWorktreeRun.ret.abort_reason || ''));
  truthy('orchestration: the worktree abort hands the uncommitted state to the report agent',
    promptsOf(noWorktreeRun, 'abort-report').some((p) => p.includes('needs the gitignored .env.test')));
  eq('orchestration: the worktree abort spawns no worker',
    0, noWorktreeRun.labels.filter((l) => l.startsWith('worker:')).length);

  // ── every run goes through the guard ─────────────────────────────────────────
  // One mutant that loops, run bare, can take all memory of the machine. So every agent
  // that runs the suite gets the guard command with the run log, and none a bare timeout.
  const guardedAudit = await runAudit({ level: 'medium' }, { baseline: declaredSplit, grouping: manyComponents(6) });
  for (const prefix of ['baseline', 'hermeticity-', 'coverage-truth', 'denial', 'worker:']) {
    truthy(`guard: the ${prefix} prompt runs through the guard and logs to the run log`,
      promptsOf(guardedAudit, prefix).length > 0 && promptsOf(guardedAudit, prefix).every((p) =>
        p.includes(`python3 "/g/bounded-run.py" run --log /tmp/sc/runs.jsonl --label`) && /verdict line/.test(p)));
  }
  truthy('guard: no prompt names a bare timeout or the old 600 s cap',
    !guardedAudit.prompts.some((p) => /timeout \d|600 s/.test(p)));
  truthy('guard: the baseline run is unmeasured, so it takes the first-run limits for one job',
    promptsOf(guardedAudit, 'baseline')[0].includes('--time 560 --memory auto`') &&
    /label baseline\. Record run_verdict, wall_s, peak_mb and memory_limit_mb \(its limit_mb\)/.test(promptsOf(guardedAudit, 'baseline')[0]));
  truthy('guard: every later run of the baseline agent takes the limit of the first, so no peak it reports is above the share',
    promptsOf(guardedAudit, 'baseline')[0].includes('every later guarded run of yours `--time 560 --memory <memory_limit_mb>M`'));
  truthy('guard: the two hermeticity probes share the memory',
    promptsOf(guardedAudit, 'hermeticity-').every((p) => p.includes('--time 560 --memory 8192M')));
  truthy('guard: the coverage-truth probe sizes its limits from the run in a fresh worktree',
    promptsOf(guardedAudit, 'coverage-truth')[0].includes('limits --wall 20 --peak-mb 400 --share-mb 16384'));
  truthy('guard: parallel workers measure their slice with the memory split between all of them',
    promptsOf(guardedAudit, 'worker:').every((p, i) =>
      p.includes(`label w${i}-slice and \`--time 560 --memory 2730M\``) &&
      p.includes('limits --wall <wall_s> --peak-mb <peak_mb> --share-mb 2730')));
  truthy('guard: serialized workers each get the whole share',
    promptsOf(noCap, 'worker:').every((p) => p.includes('--time 560 --memory 16384M') && p.includes('--peak-mb <peak_mb> --share-mb 16384')));
  let active = 0, mostActive = 0;
  const slowWorker = { then(done) { active++; mostActive = Math.max(mostActive, active); setTimeout(() => { active--; done(null); }, 5); } };
  await runAudit({ level: 'medium' }, {
    grouping: manyComponents(6), baseline: { ...healthyBaseline(), memory_limit_mb: 2048 },
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`worker:comp-${n}`, slowWorker])),
  });
  eq('guard: no more workers run at once than the memory holds', 2, mostActive);
  const oneThrows = await runAudit({ level: 'low' }, { grouping: manyComponents(3), 'worker:comp-1': { then(_, fail) { fail(new Error('boom')); } } });
  eq('workers: one that throws does not stop the components after it', 3, promptsOf(oneThrows, 'worker:').length);
  const lowRun = await runAudit({ level: 'low' }, { grouping: manyComponents(3) });
  truthy('guard: level=low runs its workers one at a time, each in a worktree',
    promptsOf(lowRun, 'worker:').length === 3 &&
    promptsOf(lowRun, 'worker:').every((p, i) => p.includes('--time 560 --memory 16384M') && p.includes(`/tmp/sc/wt-${i} HEAD`)));
  // One assertion per run site, on the text of its own step: the shared guard paragraph
  // alone does not send a run through the guard.
  truthy('guard: each mutant run goes through the guard under the label the record reports',
    promptsOf(guardedAudit, 'worker:').every((p, i) =>
      p.includes(`run the selector through the guard with label w${i}-m<k> (k counts`) && /record run_label/.test(p)));
  truthy('guard: the reliability, reachability, no-op and delay runs of a worker each carry a label',
    promptsOf(guardedAudit, 'worker:').every((p, i) =>
      [`Labels w${i}-r1`, `(label w${i}-m<k>-reach; a control probe takes w${i}-m<k>-control)`, `run (label w${i}-n<k>)`, `run (label w${i}-d<k>)`]
        .every((site) => p.includes(site))));
  truthy('guard: the final clean run of a worker and of the coverage-truth probe carries a label',
    promptsOf(guardedAudit, 'worker:').every((p, i) => p.includes(`(label w${i}-final)`)) &&
    promptsOf(guardedAudit, 'coverage-truth')[0].includes('(label truth-final)'));
  const truthPrompt = promptsOf(guardedAudit, 'coverage-truth')[0];
  truthy('guard: each coverage-truth mutant run goes through the guard and records its label',
    truthPrompt.includes('run the full test command through the guard (label truth-m<k>') && /record run_label \(that label\) and outcome/.test(truthPrompt));
  truthy('runaway: a coverage-truth mutant run the guard ended is RUNAWAY',
    /On a verdict of timeout or oom the outcome is RUNAWAY/.test(truthPrompt));
  const denialPrompt = promptsOf(guardedAudit, 'denial')[0];
  truthy('guard: the denial run goes through the guard with the first-run limits for one job',
    denialPrompt.includes('through the guard with label denial and `--time 560 --memory 16384M`'));
  truthy('runaway: a denial run the guard ended decides nothing',
    /On a verdict of timeout or oom the run decided nothing: set ran=false/.test(denialPrompt));
  const baselinePrompt = promptsOf(guardedAudit, 'baseline')[0];
  truthy('guard: the workspace probe, the slice proof and the coverage command of the baseline each go through the guard',
    ['through the guard with label probe-wt-1', '(label slice-proof)', 'run it through the guard with label coverage']
      .every((site) => baselinePrompt.includes(site)));
  truthy('guard: each hermeticity probe names its own label',
    promptsOf(guardedAudit, 'hermeticity-').every((p, i) => p.includes(`through the guard with label herm-${i + 1} and`)));

  // ── mutant selection and RUNAWAY ─────────────────────────────────────────────
  truthy('selection: the worker reads the enclosing function and keeps loops, recursions and retries bounded',
    promptsOf(guardedAudit, 'worker:').every((p) =>
      /SITE RULE: before you pick a site, read the whole function that encloses it/.test(p) &&
      /exit condition of a loop, the base case of a recursion and the bound of a retry or backoff are not mutation sites/.test(p)));
  truthy('selection: the coverage-truth mutants obey the same site rule',
    /SITE RULE/.test(promptsOf(guardedAudit, 'coverage-truth')[0]));
  truthy('runaway: a mutant run the guard ended is RUNAWAY and gets no reachability probe',
    promptsOf(guardedAudit, 'worker:').every((p) =>
      /On a verdict of timeout or oom the outcome is RUNAWAY/.test(p) && /none for a KILLED or RUNAWAY one/.test(p)));
  truthy('runaway: a throw or control run the guard ended is inconclusive',
    promptsOf(guardedAudit, 'worker:').every((p) =>
      /the throw run or the control run ended on a verdict of timeout or oom → reached="inconclusive"/.test(p)));
  truthy('runaway: a no-op or delay run the guard ended gets no outcome and a note',
    promptsOf(guardedAudit, 'worker:').every((p) =>
      /leave that edit out of noops and name it in notes/.test(p) && /leave that edit out of delays and name it in notes/.test(p)));

  const runaway = await runAudit({ level: 'ultra' }, { __workerSurvivors: 2, __workerOutcomes: ['RUNAWAY', 'KILLED'] });
  eq('runaway: a RUNAWAY mutant is not sent to the equivalent-mutant refuter',
    0, runaway.labels.filter((l) => l.startsWith('verify-mutant:')).length);
  eq('runaway: it is no mutation site and is counted on its own',
    { sites: 1, unreached: 0, inconclusive: 0, reached: 1, runaway: 1, killed: 1, scored: 1, kill_rate: 1 }, runaway.ret.raw.reachability);
  truthy('runaway: synthesis leaves it out of kill_rate and reports its count',
    promptsOf(runaway, 'synthesis').some((p) =>
      /A RUNAWAY mutant leaves both halves too/.test(p) && /runaway_mutants = the runaway count/.test(p) && /It is no finding by itself/.test(p)));
  eq('report schema: scores carry the runaway count', 'integer',
    helpers.REPORT_SCHEMA.properties.scores.properties.runaway_mutants.type);

  // A mix the guard mostly ended is a rate over what is left.
  const mostlyRunaway = await runAudit({ level: 'low' }, { __workerSurvivors: 3, __workerOutcomes: ['KILLED', 'RUNAWAY', 'RUNAWAY'] });
  truthy('runaway: a third of the mutants or more caps the verdict',
    promptsOf(mostlyRunaway, 'synthesis').some((p) => /RUNAWAY CAP \(binding\): the guard ended the runs of 2 of 3 mutants/.test(p)));
  truthy('runaway: an audit with no RUNAWAY mutant has no such cap',
    !guardedAudit.prompts.some((p) => /RUNAWAY CAP/.test(p)));
  const oneAllRunaway = await runAudit({ level: 'medium' }, {
    grouping: manyComponents(2), baseline: { ...declaredSplit, outside_guard: 'docker compose' },
    'worker:comp-1': { component: 'comp-1', audited: true, integrity_ok: true, noops: [], delays: [], flakes: [],
      mutants: [{ file: 'src/a.js', line: 1, diff: 'd', stated_behavior_change: 'b', run_label: 'w0-m1', outcome: 'RUNAWAY' }] },
    'coverage-truth': { ran: true, integrity_ok: true, mutants: [{ file: 'src/a.js', line: 9, diff: 'd', why_suspected: 's', run_label: 'truth-m1', outcome: 'RUNAWAY' }] },
  });
  eq('not checked: a component and a probe with RUNAWAY mutants only, and work the guard cannot reach',
    ['coverage-truth probe — the guard ended the run of every mutant, so the coverage claim stays unchecked',
      'sensitivity of component comp-1 — the guard ended the run of every mutant, so none is scored',
      "the memory limit and the time limit of docker compose — it does the suite's work outside the guard, so nothing bounded it"],
    ((oneAllRunaway.ret.raw && oneAllRunaway.ret.raw.not_checked) || []).filter((c) => /guard/.test(c)));

  // ── the guard check ──────────────────────────────────────────────────────────
  const bypass = await runAudit({ level: 'ultra' }, { 'guard-check:core': { missing: ['w0-m1'] } });
  // The only worker is not audited, so nothing is left to score and the abort report says why.
  truthy('guard check: a worker with an unlogged mutant run is reported as not audited',
    bypass.ret.aborted && promptsOf(bypass, 'abort-report').some((p) =>
      /core: not audited — its mutant runs bypassed the guard: .* w0-m1/.test(p)));
  const redo = await runAudit({ level: 'low' }, {
    'worker:core': {
      component: 'core', audited: true, integrity_ok: true, noops: [], delays: [], flakes: [],
      mutants: [{ file: 'src/a.js', line: 1, diff: 'd', stated_behavior_change: 'b', run_label: 'w0-m1-redo', outcome: 'KILLED', reached: 'yes' }],
    },
    'guard-check:core': { missing: ['w0-m1-redo'] },
  });
  truthy('guard check: a run made again is looked up in the run log too',
    redo.ret.aborted && promptsOf(redo, 'guard-check:').some((p) => / --labels w0-m1-redo$/.test(p)));
  eq('guard check: its survivors are not verified',
    0, bypass.labels.filter((l) => l.startsWith('verify-mutant:')).length);
  truthy('guard check: the abort report says what to do where the memory limit stopped the workers',
    promptsOf(bypass, 'abort-report').some((p) => /citing a verdict of oom means one run needs more than its share of the memory: free memory or re-run at level=low/.test(p)));
  const truthBypass = await runAudit({ level: 'medium' }, { baseline: declaredSplit, 'guard-check:coverage-truth': { missing: ['truth-m1'] } });
  truthy('guard check: a coverage-truth probe with an unlogged mutant run caps nothing and is reported as not run',
    !truthBypass.prompts.some((p) => /COVERAGE CAP \(binding\)/.test(p)) &&
    truthBypass.ret.raw.coverage_truth.ran === false &&
    promptsOf(truthBypass, 'synthesis').some((p) => /bypassed the guard: .* truth-m1/.test(p)));

  // ── triage contract: libexec/triage-plan.py links proposals to findings by id ────────
  {
    const s = helpers.REPORT_SCHEMA.properties;
    const finding = s.findings.items;
    eq('report schema: finding requires id and subject', true,
      ['id', 'subject'].every((k) => finding.required.includes(k)));
    eq('report schema: finding carries site', 'string', finding.properties.site && finding.properties.site.type);
    eq('report schema: proposal requires related_finding_id and scope', true,
      ['related_finding_id', 'scope'].every((k) => s.proposals.items.required.includes(k)));
  }

  // ── broken-runtime guard ─────────────────────────────────────────────────────
  let threw = false;
  try {
    await load();
  } catch (err) {
    threw = /did not inject the .agent. hook/.test(String(err && err.message));
  }
  if (threw) ok('broken-runtime: missing agent hook fails loudly');
  else bad('broken-runtime: missing agent hook fails loudly', 'expected a throw');

  console.log(`\nResults: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((err) => {
  console.log(`FAIL: unexpected error — ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
