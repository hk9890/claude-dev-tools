'use strict';
// test-test-app.js — unit tests for the pure helpers and the loop control flow in
// plugins/project-auto-work/skills/test-app/workflows/test-app.js.
//
// test-app.js is a Workflow-tool script: it begins with `export const meta` (ESM syntax)
// and uses top-level `await`/`return`, so stock require()/import() cannot load it. We strip
// the lone `export ` keyword and run the body inside an async-function wrapper — the same
// shape the Workflow runtime uses. The script assigns module.exports before its
// orchestration block, so the helpers are reachable whichever path that takes.
//
// This matters more here than in any sibling workflow: the only other way to exercise this
// control flow is a real run, and a real run launches the user's application and uses it
// for real — creating, changing and deleting live data. Every branch below is therefore
// driven through stubbed agent hooks.
//
// Coverage:
//   - normalizeArgs parses a JSON-*string* args payload and rejects an unusable config
//     before anything launches an application
//   - the level vocabulary shared with test-tests and the project-review skills, and the
//     dials — including ultra being a REAL rung here (it re-runs the app to confirm)
//   - reconAbort's GATE ORDERING — an unlaunchable app must not be reported as a focus
//     mismatch, or the user fixes the wrong thing
//   - composeBatch puts analyst leads ahead of the remaining plan
//   - isDry treats a dead analyst as unknown, never as quiet
//   - evidenceBasis / stampBasis: the surface-only caveat cannot be dropped from a headline
//   - the loop: ceiling, dry early-exit, leads becoming assigned flows, a driver that
//     cannot launch, and the janitor that follows it
//   - the resource guard: its path is validated, every driver and confirm prompt starts the
//     application through it, and every janitor prompt ends its runs
//   - the bad-args bailout returns the diagnostic error object without spawning agents
//   - a dead synthesis agent returns an error whose raw keeps the mutating actions
//   - a driver that dies or does not launch: the fallback document names its iteration
//     as mutations unknown, or lists the mutations it reported
//   - a confirm agent that dies, cannot launch, or leaves the application running: a janitor
//     runs before the next confirm run and is told what was left running, and a finding
//     whose confirm run died or could not launch stays not-run and is named as not re-checked
//   - a confirm run on another build than the drivers is reported as build drift
//   - a janitor that dies or cannot stop the application: not_checked says so, and the
//     report keeps that entry where synthesis dropped it
//   - a broken runtime (no agent hook) fails loudly instead of no-op

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT = path.resolve(
  __dirname,
  '../../../plugins/project-auto-work/skills/test-app/workflows/test-app.js'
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

// A recon result that trips no abort gate. Each gate test spreads one bad field over it.
const healthyRecon = (flows = 12) => ({
  app_summary: 'a file-based task tracker driven from the command line',
  docs_read: 'README.md, docs/RUNNING.md',
  launch_contract: {
    start_cmd: 'taskmgr list',
    ready_check: 'the process exits',
    teardown_cmd: 'none needed',
    source: 'README.md',
    version_check: 'taskmgr --version',
    complete: true,
  },
  monitoring_contract: {
    available: true,
    source_doc: 'docs/MONITORING.md',
    sources: [{ name: 'session log', how_to_read: 'cat .tasks/log', live_only: false }],
  },
  flow_inventory: Array.from({ length: flows }, (_, i) => ({
    area: `area-${i + 1}`,
    exercise: `exercise thing ${i + 1}`,
    expectation: `it should do thing ${i + 1}`,
    doc_source: 'README.md',
  })),
  focus_map: { in_scope_ids: Array.from({ length: flows }, (_, i) => i), focus_understood: 'broad' },
});

async function main() {
  let agentCalled = false;
  const { exports: helpers, ret } = await load({
    agent: () => { agentCalled = true; throw new Error('agent must not be called on the bad-args path'); },
    args: '{}',
    log: () => {},
    phase: () => { throw new Error('phase must not be called on the bad-args path'); },
  });

  const {
    normalizeArgs, dialFor, reconAbort, composeBatch, leadId, isDry,
    evidenceBasis, stampBasis, notCheckedList, unreachedReason,
    buildDrift, isUsableMarkdown, renderFallbackMarkdown,
    DIALS, DRY_LIMIT, FINDINGS_CAP, AGGRESSION_BRIEF,
  } = helpers;

  const required = {
    normalizeArgs, dialFor, reconAbort, composeBatch, leadId, isDry,
    evidenceBasis, stampBasis, notCheckedList, unreachedReason,
    buildDrift, isUsableMarkdown, renderFallbackMarkdown,
  };
  const missingExport = Object.keys(required).filter((k) => typeof required[k] !== 'function');
  if (missingExport.length) {
    bad('test-app.js exposes its pure helpers', `missing or not a function: ${missingExport.join(', ')}`);
    console.log(`\nResults: ${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  ok('test-app.js exposes its pure helpers');

  // ── normalizeArgs ────────────────────────────────────────────────────────────
  const good = normalizeArgs({ repoRoot: '/r', referencesDir: '/s/references', guard: '/p/libexec/bounded-run.py' });
  eq('normalizeArgs: a valid config carries no error', null, good.error);
  eq('normalizeArgs: level defaults to medium', 'medium', good.level);
  eq('normalizeArgs: an absent focus is empty, not an error', '', good.focus);
  truthy('normalizeArgs: break-it.md resolves under referencesDir',
    good.breakItFile === '/s/references/break-it.md', good.breakItFile);
  eq('normalizeArgs: a trailing slash on referencesDir does not double the separator',
    good.breakItFile, normalizeArgs({ repoRoot: '/r', referencesDir: '/s/references/' }).breakItFile);
  eq('normalizeArgs: the focus is trimmed', 'the export feature',
    normalizeArgs({ repoRoot: '/r', referencesDir: '/s', focus: '  the export feature  ' }).focus);

  // The regression the seam exists for: args arriving as a JSON STRING must be parsed.
  eq('normalizeArgs: JSON-string payload is parsed', '/parsed/root',
    normalizeArgs('{"repoRoot":"/parsed/root","referencesDir":"/s"}').repoRoot);

  truthy('normalizeArgs: a missing repoRoot is rejected',
    /repoRoot and referencesDir/.test(normalizeArgs({ referencesDir: '/s' }).error || ''));
  truthy('normalizeArgs: a missing referencesDir is rejected',
    /repoRoot and referencesDir/.test(normalizeArgs({ repoRoot: '/r' }).error || ''));
  truthy('normalizeArgs: non-JSON string is rejected', normalizeArgs('not json').error);
  truthy('normalizeArgs: undefined is rejected', normalizeArgs(undefined).error);

  // An unsubstituted "<…>" placeholder from the SKILL.md args template is a NON-EMPTY
  // string, so a truthiness check passes it through — and agents cd into repoRoot and
  // launch the user's application from it.
  truthy('normalizeArgs: an unsubstituted placeholder repoRoot is rejected before any launch',
    /absolute path/.test(normalizeArgs({ repoRoot: '<path>', referencesDir: '/s' }).error || ''));
  truthy('normalizeArgs: a relative repoRoot is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: 'some/dir', referencesDir: '/s' }).error || ''));
  truthy('normalizeArgs: a relative referencesDir is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: '/r', referencesDir: 'rel/refs' }).error || ''));
  truthy('normalizeArgs: a relative scratchDir is rejected before any evidence is written',
    /absolute path/.test(normalizeArgs({ repoRoot: '/r', referencesDir: '/s', scratchDir: '<SCRATCH>' }).error || ''));
  eq('normalizeArgs: an absolute scratchDir is accepted', null,
    normalizeArgs({ repoRoot: '/r', referencesDir: '/s', guard: '/g.py', scratchDir: '/tmp/x' }).error);
  truthy('normalizeArgs: a relative scratchDir is rejected where the guard is valid',
    /scratchDir must be an absolute path/.test(normalizeArgs({ repoRoot: '/r', referencesDir: '/s', guard: '/g.py', scratchDir: '<SCRATCH>' }).error || ''));
  truthy('normalizeArgs: a missing guard is rejected before any launch',
    /guard must be an absolute path/.test(normalizeArgs({ repoRoot: '/r', referencesDir: '/s' }).error || ''));
  truthy('normalizeArgs: an unsubstituted placeholder guard is rejected',
    /guard must be an absolute path/.test(normalizeArgs({ repoRoot: '/r', referencesDir: '/s', guard: '<SKILL_DIR>/../../libexec/bounded-run.py' }).error || ''));
  eq('normalizeArgs: the run log sits in the scratch dir', '/tmp/x/runs.jsonl',
    normalizeArgs({ repoRoot: '/r', referencesDir: '/s', guard: '/g.py', scratchDir: '/tmp/x/' }).runLog);
  eq('normalizeArgs: the received keys are echoed for diagnosis',
    ['repoRoot', 'references_dir'], normalizeArgs({ repoRoot: '/r', references_dir: '/s' }).receivedKeys);

  // ── the shared level vocabulary and its dials ────────────────────────────────
  for (const lvl of ['low', 'medium', 'high', 'ultra']) {
    eq(`level: ${lvl} is accepted`, lvl, normalizeArgs({ repoRoot: '/r', referencesDir: '/s', level: lvl }).level);
  }
  eq('level: an unknown token falls back to medium', 'medium',
    normalizeArgs({ repoRoot: '/r', referencesDir: '/s', level: 'turbo' }).level);
  eq('level: is case-insensitive', 'high',
    normalizeArgs({ repoRoot: '/r', referencesDir: '/s', level: 'HIGH' }).level);

  // Unlike test-tests — where ultra is an alias for high — ultra is a real rung here: it is
  // the only one that runs the application a second time to confirm a finding.
  eq('dials: the repro-confirm pass runs at ultra only',
    [false, false, false, true], ['low', 'medium', 'high', 'ultra'].map((l) => dialFor(l).confirm));
  eq('dials: low stays on documented happy paths', 'happy-path', dialFor('low').aggression);
  eq('dials: the iteration ceiling grows with the level',
    [2, 4, 8, 8], ['low', 'medium', 'high', 'ultra'].map((l) => dialFor(l).ceiling));
  eq('dials: an unknown level falls back to the medium dials', DIALS.medium, dialFor('turbo'));
  eq('dials: the level in the config selects the dial',
    DIALS.ultra, normalizeArgs({ repoRoot: '/r', referencesDir: '/s', level: 'ultra' }).dial);
  eq('dials: every aggression rung has a brief the driver can act on',
    [], Object.values(DIALS).map((d) => d.aggression).filter((a) => !AGGRESSION_BRIEF[a]));

  // ── reconAbort ───────────────────────────────────────────────────────────────
  eq('reconAbort: a documented app with a matched focus proceeds', null,
    reconAbort(healthyRecon(), 'area-1'));
  eq('reconAbort: a documented app with no focus proceeds', null, reconAbort(healthyRecon(), ''));

  const noLaunch = reconAbort(
    { ...healthyRecon(), launch_contract: { complete: false, missing: 'no start command anywhere' } }, '');
  truthy('reconAbort: an undocumented launch stops the run',
    noLaunch && /does not document how to run/.test(noLaunch.reason), `got ${noLaunch && noLaunch.reason}`);
  truthy('reconAbort: the launch abort names what is missing',
    noLaunch && noLaunch.evidence.includes('no start command anywhere'));
  truthy('reconAbort: the launch abort refuses to guess and says so',
    noLaunch && /never guesses/.test(noLaunch.remediation));

  // THE ordering regression: an app that cannot be launched cannot be tested under ANY
  // focus. Evaluated in the wrong order, an unlaunchable app with an unmatched focus would
  // send the user to rename their focus instead of documenting how to start the thing.
  const both = reconAbort({
    ...healthyRecon(),
    launch_contract: { complete: false, missing: 'no start command' },
    focus_map: { in_scope_ids: [] },
  }, 'billing');
  truthy('reconAbort: an unlaunchable app reports the launch gate, not the focus (gate ordering)',
    both && /does not document how to run/.test(both.reason), `got ${both && both.reason}`);

  const noFocus = reconAbort({ ...healthyRecon(3), focus_map: { in_scope_ids: [], unmatched_reason: 'no billing here' } }, 'billing');
  truthy('reconAbort: a focus matching nothing stops the run',
    noFocus && /focus does not match/.test(noFocus.reason), `got ${noFocus && noFocus.reason}`);
  truthy('reconAbort: the focus abort lists the areas that DO exist',
    noFocus && noFocus.evidence.includes('area-1') && noFocus.evidence.includes('area-3'));
  // Testing the wrong area is worse than not testing: the run mutates a live environment.
  truthy('reconAbort: the focus abort says why guessing a near-match was refused',
    noFocus && /wrong part of your environment/.test(noFocus.remediation));

  // An empty in_scope_ids with NO focus means "everything", not "nothing" — aborting there
  // would make the no-argument form of the skill unusable.
  eq('reconAbort: an empty scope with no focus is not a mismatch', null,
    reconAbort({ ...healthyRecon(), focus_map: { in_scope_ids: [] } }, ''));

  // ── composeBatch ─────────────────────────────────────────────────────────────
  const inv = [
    { id: 'flow-1', origin: 'recon' },
    { id: 'flow-2', origin: 'recon' },
    { id: 'flow-3', origin: 'recon' },
    { id: 'lead-1-1', origin: 'lead' },
  ];
  eq('composeBatch: a lead is planned ahead of the untouched plan',
    ['lead-1-1', 'flow-1'], composeBatch(inv, [], 2).map((f) => f.id));
  eq('composeBatch: already-exercised flows are never re-assigned',
    ['lead-1-1', 'flow-3'], composeBatch(inv, ['flow-1', 'flow-2'], 2).map((f) => f.id));
  eq('composeBatch: the batch is capped at the level\'s flows-per-iteration',
    2, composeBatch(inv, [], 2).length);
  eq('composeBatch: an exhausted inventory yields an empty batch',
    [], composeBatch(inv, ['flow-1', 'flow-2', 'flow-3', 'lead-1-1'], 3));
  eq('leadId: lead ids are deterministic', 'lead-2-3', leadId(2, 2));

  // ── isDry ────────────────────────────────────────────────────────────────────
  eq('isDry: an iteration with nothing new is dry', true, isDry({ findings: [], questions: [], leads: [] }));
  eq('isDry: a finding is not dry', false, isDry({ findings: [{}], questions: [], leads: [] }));
  eq('isDry: a question alone is not dry', false, isDry({ findings: [], questions: [{}], leads: [] }));
  eq('isDry: a lead alone is not dry', false, isDry({ findings: [], questions: [], leads: [{}] }));
  // A dead analyst produced no evidence of quiet. Counting it as dry would end the run
  // early on an agent failure and report the app as having gone silent.
  eq('isDry: a failed analyst is not evidence of quiet', false, isDry(null));

  // ── evidence basis and the headline cap ──────────────────────────────────────
  eq('evidenceBasis: a documented monitoring source backs the evidence', 'monitoring-backed',
    evidenceBasis({ available: true, sources: [{ name: 'log' }] }));
  eq('evidenceBasis: no monitoring contract means surface-only', 'surface-only',
    evidenceBasis({ available: false }));
  // available=true with an empty source list is a contract that names nothing readable.
  eq('evidenceBasis: an empty source list is surface-only', 'surface-only',
    evidenceBasis({ available: true, sources: [] }));
  eq('evidenceBasis: a missing contract object is surface-only', 'surface-only', evidenceBasis(null));

  truthy('stampBasis: a surface-only headline gains the caveat',
    /surface-only/.test(stampBasis({ headline: 'Nothing broke' }, 'surface-only').headline));
  eq('stampBasis: a headline that already says it is not doubled',
    'Clean, but surface-only', stampBasis({ headline: 'Clean, but surface-only' }, 'surface-only').headline);
  eq('stampBasis: a monitoring-backed headline is left alone',
    'Nothing broke', stampBasis({ headline: 'Nothing broke' }, 'monitoring-backed').headline);

  // ── notCheckedList ───────────────────────────────────────────────────────────
  const baseNotChecked = {
    level: 'medium', dial: DIALS.medium, focus: '',
    monitoring: { available: true, sources: [{ name: 'log' }] },
    inventory: [{ id: 'flow-1', area: 'a', exercise: 'x' }, { id: 'flow-2', area: 'b', exercise: 'y' }],
    exercisedIds: ['flow-1'], stopReason: 'ceiling', failedIterations: [],
  };
  const nc = notCheckedList(baseNotChecked);
  truthy('notCheckedList: a flow never reached is named', nc.some((s) => s.includes('b: y')));
  truthy('notCheckedList: a flow that was exercised is not listed', !nc.some((s) => s.includes('a: x')));
  truthy('notCheckedList: below ultra it discloses that findings were never re-run',
    nc.some((s) => /repro-confirmation/.test(s)));
  truthy('notCheckedList: with monitoring it does not claim blindness',
    !nc.some((s) => /internal behaviour/.test(s)));
  truthy('notCheckedList: without monitoring it says internal behaviour went unseen',
    notCheckedList({ ...baseNotChecked, monitoring: { available: false, why_absent: 'no docs' } })
      .some((s) => /internal behaviour/.test(s)));
  truthy('notCheckedList: at low it discloses that only happy paths ran',
    notCheckedList({ ...baseNotChecked, level: 'low', dial: DIALS.low })
      .some((s) => /happy paths only/.test(s)));
  eq('notCheckedList: volume is named as not checked at medium only',
    [false, true, false, false], ['low', 'medium', 'high', 'ultra'].map((level) =>
      notCheckedList({ ...baseNotChecked, level, dial: DIALS[level] }).some((s) => /^volume — /.test(s))));
  truthy('notCheckedList: at ultra the repro-confirm disclaimer is gone',
    !notCheckedList({ ...baseNotChecked, dial: DIALS.ultra }).some((s) => /repro-confirmation/.test(s)));
  truthy('notCheckedList: a focus discloses everything outside it',
    notCheckedList({ ...baseNotChecked, focus: 'export' }).some((s) => /outside the requested focus/.test(s)));
  truthy('notCheckedList: an iteration whose agent died is named',
    notCheckedList({ ...baseNotChecked, failedIterations: [2] }).some((s) => /iteration 2/.test(s)));
  truthy('notCheckedList: a dry exit is named as the reason a flow went unreached',
    notCheckedList({ ...baseNotChecked, stopReason: 'dry' }).some((s) => /dry streak/.test(s)));

  // A flow the driver tried and could not complete is NOT never-reached. Reporting it that
  // way sends the reader looking for time, when the real problem is that nothing can drive
  // that interface.
  const withBlocked = notCheckedList({
    ...baseNotChecked,
    attemptedIds: ['flow-1', 'flow-2'],
    blocked: [{ id: 'flow-2', area: 'b', exercise: 'y', reason: 'no way to drive the GUI from a shell' }],
  });
  truthy('notCheckedList: an attempted-but-blocked flow is not reported as never reached',
    !withBlocked.some((s) => /b: y.*never reached/.test(s)));
  truthy('notCheckedList: it is reported as attempted, with the driver\'s reason',
    withBlocked.some((s) => /attempted but could not be exercised: no way to drive the GUI/.test(s)));
  truthy('notCheckedList: attemptedIds falls back to exercisedIds when absent',
    notCheckedList(baseNotChecked).some((s) => /b: y/.test(s)));

  // ── unreachedReason ──────────────────────────────────────────────────────────
  // The loop has five exits; naming the ceiling after an aborted run explains the gap with
  // a cause that did not happen, inside the section meant to prevent false impressions.
  truthy('unreachedReason: a dry exit says so',
    /dry streak/.test(unreachedReason('dry', DIALS.medium, 'medium')));
  truthy('unreachedReason: the ceiling names the level and the number',
    /ceiling of 4 at level=medium/.test(unreachedReason('ceiling', DIALS.medium, 'medium')));
  truthy('unreachedReason: an abort does NOT blame the ceiling',
    !/ceiling/.test(unreachedReason('abort:the documented launch command did not start the application', DIALS.medium, 'medium')));
  truthy('unreachedReason: an abort carries its own cause',
    /did not start the application/.test(unreachedReason('abort:the documented launch command did not start the application', DIALS.medium, 'medium')));
  truthy('unreachedReason: an exhausted inventory says so',
    /inventory was exhausted/.test(unreachedReason('exhausted', DIALS.medium, 'medium')));
  // The findings cap is the one exit a reader could mistake for coverage: the flows it left
  // unreached are unreached because the report was already full, not because they passed.
  truthy('unreachedReason: the findings cap says the run was already full',
    /already had \d+ findings/.test(unreachedReason('findings-cap', DIALS.medium, 'medium')));
  truthy('unreachedReason: the findings cap does NOT blame the ceiling',
    !/ceiling/.test(unreachedReason('findings-cap', DIALS.medium, 'medium')));

  // ── buildDrift ───────────────────────────────────────────────────────────────
  // Each driver launches the application itself, so nothing structurally binds the
  // iterations to one build. The first live run silently exercised the installed release in
  // iterations 1-2 and a HEAD build in 3-4, and only the headline mentioned it.
  eq('buildDrift: one consistent build is not drift', null,
    buildDrift([{ iteration: 1, build_identity: 'v1.0' }, { iteration: 2, build_identity: 'v1.0' }]));
  eq('buildDrift: whitespace differences are not drift', null,
    buildDrift([{ iteration: 1, build_identity: 'v1.0' }, { iteration: 2, build_identity: ' v1.0 ' }]));
  eq('buildDrift: nothing reported is not drift', null, buildDrift([{ iteration: 1, build_identity: '' }]));
  const drifted = buildDrift([{ iteration: 1, build_identity: 'v0.6.2' }, { iteration: 3, build_identity: 'v0.6.2-4-gde49095' }]);
  truthy('buildDrift: two builds across iterations is drift', drifted && /did not all exercise the same build/.test(drifted));
  truthy('buildDrift: the drift names which iteration ran which build',
    drifted && /iteration 1 ran "v0\.6\.2"/.test(drifted) && /iteration 3 ran "v0\.6\.2-4-gde49095"/.test(drifted));
  truthy('buildDrift: the drift says the findings are not comparable',
    drifted && /not directly comparable/.test(drifted));
  const confirmDrift = buildDrift([{ iteration: 1, build_identity: 'v1.0' }, { run: 2, title: 'beta', build_identity: 'v0.9' }]);
  truthy('buildDrift: a confirm run on another build is drift, named as a confirm run with its finding',
    confirmDrift && /iterations and confirm runs did not all exercise the same build/.test(confirmDrift)
      && /confirm run 2 \("beta"\) ran "v0\.9"/.test(confirmDrift) && /iteration 1 ran "v1\.0"/.test(confirmDrift));
  const confirmOnlyDrift = buildDrift([{ run: 1, title: 'alpha', build_identity: 'v1.0' }, { run: 2, title: 'beta', build_identity: 'v0.9' }]);
  truthy('buildDrift: drift between confirm runs alone names only the confirm runs',
    confirmOnlyDrift && /^the confirm runs did not all exercise the same build/.test(confirmOnlyDrift), confirmOnlyDrift);
  eq('buildDrift: a whitespace-only build is not a second build', null,
    buildDrift([{ iteration: 1, build_identity: 'v1.0' }, { run: 1, title: 'alpha', build_identity: ' \n' }]));

  // ── the document guard ───────────────────────────────────────────────────────
  // THE regression this exists for: on the first live run the synthesis agent emitted 39
  // findings and then answered the markdown field with "« see below »" — 13 bytes — so the
  // file the user opens was empty.
  const bigReport = { findings: Array.from({ length: 39 }, (_, i) => ({ title: `f${i}` })) };
  eq('isUsableMarkdown: a placeholder is rejected', false, isUsableMarkdown('« see below »', bigReport));
  eq('isUsableMarkdown: a missing document is rejected', false, isUsableMarkdown(undefined, bigReport));
  eq('isUsableMarkdown: a non-string is rejected', false, isUsableMarkdown({ md: 'x' }, bigReport));
  eq('isUsableMarkdown: a real document passes', true, isUsableMarkdown('x'.repeat(4000), bigReport));
  // The floor scales with the findings: prose that would pass for a clean run must not pass
  // for a 39-finding one.
  eq('isUsableMarkdown: the floor scales with the finding count',
    [true, false], [isUsableMarkdown('x'.repeat(500), { findings: [] }), isUsableMarkdown('x'.repeat(500), bigReport)]);
  eq('isUsableMarkdown: a short clean report is still usable', true,
    isUsableMarkdown('x'.repeat(320), { findings: [] }));

  const fb = renderFallbackMarkdown({
    verdict: 'broken', evidence_basis: 'surface-only', headline: 'it broke', stop_reason: 'ceiling',
    findings: [{
      title: 'delete does not confirm', severity: 'major', what_was_done: 'ran delete',
      expected: 'a prompt', expected_source: 'README.md', actual: 'no prompt',
      repro: 'run delete', evidence: 'log line 4', repro_confirmed: 'not-run',
    }],
    questions: [{ title: 'q1', context: 'c', why_unclear: 'w' }],
    proposals: [{ action: 'add a prompt', rationale: 'data loss', decision: 'open', question: 'prompt always?', options: ['always', 'never'], recommendation: 'always, it is safer' }],
    checked: ['flow-1'], not_checked: ['flow-2 — never reached'],
  }, { repoRoot: '/repo', level: 'medium', focus: '' });
  truthy('renderFallbackMarkdown: the verdict and basis survive', /broken \(surface-only\)/.test(fb));
  truthy('renderFallbackMarkdown: the finding survives with its repro and evidence',
    /delete does not confirm/.test(fb) && /run delete/.test(fb) && /log line 4/.test(fb));
  truthy('renderFallbackMarkdown: the expectation cites its source', /README\.md/.test(fb));
  truthy('renderFallbackMarkdown: questions, proposals and coverage survive',
    /q1/.test(fb) && /add a prompt/.test(fb) && /never reached/.test(fb));
  truthy('renderFallbackMarkdown: an open proposal keeps its question, options and recommendation',
    /prompt always\?/.test(fb) && /always; never/.test(fb) && /it is safer/.test(fb));
  // A mechanically assembled document must say so, or it reads as the intended prose.
  truthy('renderFallbackMarkdown: it discloses that it was assembled mechanically',
    /assembled mechanically/.test(fb));
  truthy('renderFallbackMarkdown: its own output clears the usability floor',
    isUsableMarkdown(fb, { findings: [{}] }));
  truthy('renderFallbackMarkdown: with no mutations it says none were reported',
    /## Mutating actions this run performed\n\nnone reported/.test(fb));
  const fbMut = renderFallbackMarkdown({ verdict: 'rough', findings: [] }, {
    repoRoot: '/repo', level: 'medium', focus: '',
    mutations: [{ iteration: 2, action: 'deleted record 7' }, { iteration: 3, action: 'reset the cache' }],
  });
  truthy('renderFallbackMarkdown: it lists every mutation with its iteration',
    /- iteration 2: deleted record 7/.test(fbMut) && /- iteration 3: reset the cache/.test(fbMut)
      && !/none reported/.test(fbMut));

  // ── bad-args bailout (orchestration) ─────────────────────────────────────────
  truthy('bailout: bad args return the diagnostic error object',
    ret && typeof ret.error === 'string' && /repoRoot and referencesDir/.test(ret.error),
    `got ${JSON.stringify(ret)}`);
  eq('bailout: the error object echoes the received args type', 'string', ret && ret.got && ret.got.type);
  if (!agentCalled) ok('bailout: no agent spawned on the bad-args path');
  else bad('bailout: no agent spawned on the bad-args path');

  // ── orchestration ────────────────────────────────────────────────────────────
  // Drive the FULL recon → loop → confirm → synthesis pipeline through stubbed hooks.
  // Without this the loop never executes, so a variable dropped from its destructure would
  // throw a ReferenceError only mid-run — after the application has already been launched
  // and used against live data.
  const BATCH_IDS = /\[((?:flow|lead)-[0-9-]+)\]/g;

  const runTest = async (over, opts = {}) => {
    const labels = [];
    const prompts = [];
    const analystFor = opts.analyst || (() => ({ findings: [], questions: [], leads: [] }));
    let iteration = 0;
    const agent = async (prompt, o = {}) => {
      labels.push(o.label);
      prompts.push(prompt);
      if (o.label === 'recon') return opts.recon || healthyRecon();
      if (o.label && o.label.startsWith('driver-')) {
        iteration = Number(o.label.split('-')[1]);
        if (opts.driver) return opts.driver(iteration, prompt);
        const ids = [...prompt.matchAll(BATCH_IDS)].map((m) => m[1]);
        return {
          iteration, launched: true, teardown_ok: true,
          build_identity: opts.build ? opts.build(iteration) : 'v1.0',
          mutating_actions: [`created a record in iteration ${iteration}`],
          flows: ids.map((id) => ({ id, steps_taken: 's', observed: 'o', completed: true })),
        };
      }
      if (o.label && o.label.startsWith('analyst-')) {
        const a = analystFor(iteration);
        return a === null ? null : { iteration, ...a };
      }
      if (o.label && o.label.startsWith('confirm-')) {
        const run = Number(o.label.split('-')[1]);
        if (opts.confirmDies && opts.confirmDies(run)) return null;
        if (opts.confirmNoLaunch && opts.confirmNoLaunch(run)) {
          return { launched: false, reproduced: false, evidence: '', notes: 'port 8080 already in use', build_identity: 'n/a: did not start', teardown_ok: true, unbounded_start: opts.confirmUnboundedStart };
        }
        const leaves = !!(opts.confirmLeavesRunning && opts.confirmLeavesRunning(run));
        return {
          launched: true, reproduced: true, evidence: 'seen again',
          build_identity: opts.confirmBuild ? opts.confirmBuild(run) : '',
          teardown_ok: !leaves, ...(leaves ? { teardown_notes: 'worker pid 4242 still running' } : {}),
        };
      }
      if (o.label && o.label.startsWith('janitor-')) return opts.janitorDies ? null : { summary: 'stopped a stray process', still_running: !!opts.janitorLeavesRunning };
      if (o.label === 'synthesis' && opts.synthesisDies) return null;
      if (o.label === 'document') {
        return opts.document ? opts.document(prompt) : { report_markdown: '# report\n\n' + 'x'.repeat(4000) };
      }
      // The synthesis agent carries the loop's findings through into the report; the
      // document stage and its fallback are both fed from THIS, not from the analysts.
      return {
        verdict: 'rough', evidence_basis: 'monitoring-backed', headline: 'h',
        findings: /delete does not confirm/.test(prompt)
          ? [{
              title: 'delete does not confirm', severity: 'major', what_was_done: 'd',
              expected: 'e', expected_source: 'README.md', actual: 'a', repro: 'r',
              repro_confirmed: 'not-run',
            }]
          : [],
        questions: [], proposals: [], checked: [], not_checked: [],
        stop_reason: 's',
      };
    };
    const { ret: r } = await load({
      agent,
      args: { repoRoot: '/repo', referencesDir: '/s/references', guard: '/p/libexec/bounded-run.py', scratchDir: '/tmp/sc', ...over },
      log: () => {},
      phase: () => {},
    });
    return { ret: r, labels, prompts };
  };

  const finding = () => ({
    findings: [{
      title: 'delete does not confirm', what_was_done: 'd', expected: 'e',
      expected_source: 'README.md', actual: 'a', severity: 'major', repro: 'r',
    }],
    questions: [], leads: [],
  });

  const full = await runTest({ level: 'medium' }, { analyst: finding });
  eq('orchestration: the run completes and reports', 'rough', full.ret && full.ret.report && full.ret.report.verdict);
  eq('orchestration: it does not abort', undefined, full.ret && full.ret.aborted);
  eq('orchestration: a productive run uses the whole ceiling',
    DIALS.medium.ceiling, full.labels.filter((l) => l.startsWith('driver-')).length);
  eq('orchestration: the stop reason is the ceiling', 'ceiling', full.ret && full.ret.stop_reason);
  eq('orchestration: no repro-confirm below ultra', 0, full.labels.filter((l) => l.startsWith('confirm-')).length);
  // The regression that motivates driving the loop: these reach the prompt that launches
  // the user's application and writes captured evidence.
  truthy('orchestration: the repo root reaches the driver prompt',
    full.prompts.some((p, i) => full.labels[i] === 'driver-1' && p.includes('/repo')));
  truthy('orchestration: the scratch dir reaches the driver prompt',
    full.prompts.some((p, i) => full.labels[i] === 'driver-1' && p.includes('/tmp/sc')));
  truthy('orchestration: break-it.md reaches the driver at an aggressive level',
    full.prompts.some((p, i) => full.labels[i] === 'driver-1' && p.includes('/s/references/break-it.md')));
  truthy('orchestration: at medium the driver may interrupt, and leaves out volume',
    full.prompts.some((p, i) => full.labels[i] === 'driver-1' && /out-of-order steps, interruption/.test(p) && /Leave out its "Volume and scale" section/.test(p)));
  truthy('orchestration: the driver is told not to judge',
    full.prompts.some((p, i) => full.labels[i] === 'driver-1' && /No verdicts/i.test(p)));
  truthy('orchestration: the analyst is told the code is not a yardstick',
    full.prompts.some((p, i) => full.labels[i] === 'analyst-1' && /NOT A YARDSTICK/i.test(p)));

  const low = await runTest({ level: 'low' }, { analyst: finding });
  truthy('orchestration: at low the driver is not sent break-it.md',
    !low.prompts.some((p, i) => low.labels[i] === 'driver-1' && p.includes('break-it.md')));

  const oneFinding = (i) => (i === 1 ? finding() : { findings: [], questions: [], leads: [] });
  const launchedDriver = (i, prompt) => ({
    iteration: i, launched: true, teardown_ok: true,
    flows: [...prompt.matchAll(BATCH_IDS)].map((m) => ({ id: m[1], steps_taken: 's', observed: 'o', completed: true })),
  });
  const deep = await runTest({ level: 'ultra' }, { analyst: oneFinding });
  eq('orchestration: ultra re-runs each finding in isolation',
    1, deep.labels.filter((l) => l.startsWith('confirm-')).length);
  eq('orchestration: a reproduced finding is marked confirmed',
    'yes', deep.ret && deep.ret.raw && deep.ret.raw.findings[0].repro_confirmed);

  // The confirm pass replays each finding's repro against the real data: the report names
  // each confirm run with its finding, as re-run or, where its agent died, as unknown.
  const twoFindings = (i) => (i === 1 ? {
    findings: ['alpha', 'beta'].map((title) => ({
      title, what_was_done: 'd', expected: 'e', expected_source: 'README.md', actual: 'a', severity: 'minor', repro: 'r',
    })),
    questions: [], leads: [],
  } : { findings: [], questions: [], leads: [] });
  const docOf = (run) => (run.ret && run.ret.report && run.ret.report.report_markdown) || '';
  const mixedConfirm = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: (n) => n === 2, document: () => null, driver: launchedDriver,
  });
  truthy('orchestration: the fallback names a confirm run that returned as re-run, with its finding',
    /- confirm run 1 \("alpha"\): re-ran this repro/.test(docOf(mixedConfirm)));
  truthy('orchestration: the fallback names a confirm run whose agent died as mutations unknown, with its finding',
    /- confirm run 2 \("beta"\): mutations unknown \(confirmation agent died\)/.test(docOf(mixedConfirm))
      && !/confirm run 2 \("beta"\): re-ran/.test(docOf(mixedConfirm)) && !/none reported/.test(docOf(mixedConfirm)));
  eq('orchestration: the result lists each confirm run with its finding and whether it died',
    '[{"run":1,"title":"alpha","died":false,"not_launched":false,"skipped":false,"build_identity":""},{"run":2,"title":"beta","died":true,"not_launched":false,"skipped":false,"build_identity":""}]',
    JSON.stringify(mixedConfirm.ret && mixedConfirm.ret.raw && mixedConfirm.ret.raw.confirm_runs));
  // A dead confirm agent can leave the application running, so the janitor runs before the
  // next confirm run starts on top of it.
  const firstConfirmDies = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: (n) => n === 1, driver: launchedDriver,
  });
  const janitorAt = firstConfirmDies.labels.indexOf('janitor-confirm-1');
  truthy('orchestration: a janitor runs after a dead confirm agent, before the next confirm run',
    janitorAt > firstConfirmDies.labels.indexOf('confirm-1') && janitorAt < firstConfirmDies.labels.indexOf('confirm-2'),
    `labels: ${firstConfirmDies.labels.join(', ')}`);
  eq('orchestration: no janitor runs after a confirm agent that returned',
    ['janitor-confirm-1'], firstConfirmDies.labels.filter((l) => l && l.startsWith('janitor-')));

  const confirmLeftRunning = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmLeavesRunning: (n) => n === 1, driver: launchedDriver,
  });
  truthy('orchestration: a janitor runs after a confirm agent that reports an incomplete teardown, before the next confirm run',
    confirmLeftRunning.labels.indexOf('janitor-confirm-1') > confirmLeftRunning.labels.indexOf('confirm-1')
      && confirmLeftRunning.labels.indexOf('janitor-confirm-1') < confirmLeftRunning.labels.indexOf('confirm-2'),
    `labels: ${confirmLeftRunning.labels.join(', ')}`);
  truthy('orchestration: the janitor is told what the confirm agent reported left running',
    /worker pid 4242 still running/.test(confirmLeftRunning.prompts[confirmLeftRunning.labels.indexOf('janitor-confirm-1')] || ''));

  // A confirm run that cannot launch (the port is still held by an earlier run) saw nothing:
  // it must not demote the finding to "not reproduced".
  const confirmNoLaunch = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmNoLaunch: (n) => n === 1, driver: launchedDriver,
  });
  const noLaunchRaw = (confirmNoLaunch.ret && confirmNoLaunch.ret.raw) || {};
  eq('orchestration: a confirm run that could not launch leaves its finding not-run',
    ['not-run', 'yes'], (noLaunchRaw.findings || []).map((f) => f.repro_confirmed));
  truthy('orchestration: a confirm run that could not launch is named in not_checked',
    (noLaunchRaw.not_checked || [])
      .includes('repro-confirmation of "alpha" — its confirmation agent could not launch the application, so it was not re-checked'));
  truthy('orchestration: a janitor runs after a confirm run that could not launch, before the next confirm run',
    confirmNoLaunch.labels.indexOf('janitor-confirm-1') > confirmNoLaunch.labels.indexOf('confirm-1')
      && confirmNoLaunch.labels.indexOf('janitor-confirm-1') < confirmNoLaunch.labels.indexOf('confirm-2'),
    `labels: ${confirmNoLaunch.labels.join(', ')}`);
  eq('orchestration: a confirm run that could not launch adds no build to the drift', null,
    confirmNoLaunch.ret && confirmNoLaunch.ret.build_drift);
  const noLaunchDoc = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmNoLaunch: (n) => n === 1, document: () => null, driver: launchedDriver,
  });
  truthy('orchestration: the fallback says a confirm run that could not launch did not replay its repro',
    /- confirm run 1 \("alpha"\): could not launch the application, so the repro did not run again/.test(docOf(noLaunchDoc)));
  const allNoLaunch = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmNoLaunch: () => true, driver: launchedDriver,
  });
  truthy('orchestration: where no confirm run launched, synthesis is told no finding was re-checked',
    /repro-confirm=attempted, but no confirmation run re-checked its finding/.test((allNoLaunch.prompts[allNoLaunch.labels.indexOf('synthesis')] || ''))
      && /none was re-checked in isolation: "alpha" \(its confirmation agent could not launch the application\), "beta"/.test((allNoLaunch.prompts[allNoLaunch.labels.indexOf('synthesis')] || '')));
  truthy('orchestration: the confirm agent is told a start failure that is the finding counts as reproduced',
    /Where the start failure IS the finding's `actual` behaviour, it reproduced/.test(confirmNoLaunch.prompts[confirmNoLaunch.labels.indexOf('confirm-1')] || ''));
  truthy('orchestration: synthesis names a finding whose confirm run could not launch as not re-checked',
    /except these, which were not re-checked: "alpha" \(its confirmation agent could not launch the application\)/
      .test(confirmNoLaunch.prompts[confirmNoLaunch.labels.indexOf('synthesis')] || ''));

  // The confirm agent runs the version check, so a confirm run on another build is drift.
  const confirmOtherBuild = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, build: () => 'v1.0', confirmBuild: (n) => (n === 2 ? 'v0.9' : 'v1.0'),
  });
  truthy('orchestration: the confirm agent is given the version check',
    /version: taskmgr --version/.test(confirmOtherBuild.prompts[confirmOtherBuild.labels.indexOf('confirm-1')] || ''));
  const driverLeftRunning = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i, prompt) => ({
      ...launchedDriver(i, prompt), teardown_ok: i !== 1, ...(i === 1 ? { teardown_notes: 'dev server on port 3000' } : {}),
    }),
  });
  truthy('orchestration: the janitor is told what the driver reported left running',
    /dev server on port 3000/.test(driverLeftRunning.prompts[driverLeftRunning.labels.indexOf('janitor-1')] || ''));

  // A documented isolation override keeps the test off the user's real data: every agent that
  // starts or stops the application must get it, or it acts on the user's own instance.
  const isolatedRecon = healthyRecon();
  isolatedRecon.launch_contract.isolation = 'APP_HOME=/tmp/scratch';
  const isolated = await runTest({ level: 'ultra' }, {
    recon: isolatedRecon, analyst: twoFindings,
    driver: (i, prompt) => ({ ...launchedDriver(i, prompt), teardown_ok: i !== 1 }),
    confirmLeavesRunning: (n) => n === 1,
  });
  truthy('orchestration: the driver is given the isolation and told to apply it',
    /isolation: APP_HOME=\/tmp\/scratch   ← apply it to every command that runs the application or reads or writes its data; where it leaves a location to choose, choose one under \S+\/iter-1\n/
      .test(isolated.prompts[isolated.labels.indexOf('driver-1')] || ''));
  const isolatedConfirm = isolated.prompts[isolated.labels.indexOf('confirm-1')] || '';
  truthy('orchestration: the confirm agent is given the isolation and told to apply it to the repro',
    /isolation: APP_HOME=\/tmp\/scratch   ← apply it to every command that runs the application or reads or writes its data; where it leaves a location to choose, choose one under \S+\/confirm-1\n/.test(isolatedConfirm)
      && /follow the repro exactly as written, under the isolation above even where the repro leaves it out/.test(isolatedConfirm), isolatedConfirm);
  const scoped = /stop only the test's processes\. Where the documented teardown stops only those, run it under the same isolation; otherwise stop the test's own processes directly/;
  truthy('orchestration: the driver and the confirm agent tear down only the test\'s processes',
    scoped.test(isolated.prompts[isolated.labels.indexOf('driver-1')] || '') && scoped.test(isolatedConfirm));
  const guardRun = (label) => `python3 "/p/libexec/bounded-run.py" run --log "/tmp/sc/runs.jsonl" --label ${label} --time 1800 --memory 25% -- <start command>`;
  const limitMeaning = (recordIn, limitNoteIn) => (p) =>
    p.includes(`verdict=oom means the application went over the memory limit under the load you drove: the limit_mb in that line is the limit of this test, not of the application. It is evidence of a leak only where memory grew while you repeated the same action. verdict=timeout on a start command that is meant to end by itself is evidence of a hang. Record either line verbatim in ${recordIn}. `
      + `verdict=timeout on an application that runs until it is stopped means only that your run outlasted the 1800 s limit: that is a limit of this test, and it goes in ${limitNoteIn} alone.`);
  const driverLimit = limitMeaning('the observed field of the flow you were in, and in anomalies_noted', 'launch_notes');
  const confirmLimit = limitMeaning('evidence', 'notes');
  const foreground = /the guarded command must stay in the foreground for as long as the application runs\. Where the documented start command returns while the application runs on, use the foreground form the project documents; where it documents none, set launched=false and say that the start command detaches\./;
  const unbounded = /hands the application to another service manager \(a container runtime, a system service\), the application runs outside the guard with no limit: name that service manager in unbounded_start\./;
  const isolatedDriver = isolated.prompts[isolated.labels.indexOf('driver-1')] || '';
  truthy('orchestration: the driver starts the application through the guard and reports a limit verdict as an observation',
    isolatedDriver.includes(guardRun('iter-1')) && driverLimit(isolatedDriver)
      && /Launch the application per the contract, through the resource guard/.test(isolatedDriver), isolatedDriver);
  truthy('orchestration: the confirm agent starts the application through the guard',
    isolatedConfirm.includes(guardRun('confirm-1')) && confirmLimit(isolatedConfirm), isolatedConfirm);
  truthy('orchestration: the driver and the confirm agent keep the guarded start command in the foreground',
    foreground.test(isolatedDriver) && foreground.test(isolatedConfirm));
  truthy('orchestration: the driver and the confirm agent report a start that another service manager runs',
    unbounded.test(isolatedDriver) && unbounded.test(isolatedConfirm));
  truthy('orchestration: the isolation goes inside the guarded command, so the guard still reaches systemd',
    [isolatedDriver, isolatedConfirm].every((p) => p.includes('inside the guarded command: -- env NAME=value <start command>')));
  truthy('orchestration: the analyst knows that a verdict line and a time limit are of the test, not of the application',
    /comes from the guard this test runs the application under, not from the application\. verdict=timeout on an application that runs until it is stopped is the time limit of this test, and no finding/.test(isolated.prompts[isolated.labels.indexOf('analyst-1')] || ''));
  truthy('orchestration: an application that still runs is not read as a start that failed',
    [isolatedDriver, isolatedConfirm].every((p) => /Where the guard command has ended and printed no verdict line, it started nothing/.test(p)));
  truthy('orchestration: recon takes the foreground form of the start command',
    /take the foreground form: every process the start command leaves behind is ended with it/.test(isolated.prompts[isolated.labels.indexOf('recon')] || ''));
  const outsideGuard = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i, prompt) => ({ ...launchedDriver(i, prompt), ...(i === 1 ? { unbounded_start: 'docker compose up -d' } : {}) }),
  });
  eq('orchestration: an application another service manager started is in not_checked, once per run that reported it',
    ['the memory limit and the time limit of iteration 1 — the application ran outside the resource guard, so nothing bounded it: docker compose up -d'],
    ((outsideGuard.ret && outsideGuard.ret.report && outsideGuard.ret.report.not_checked) || []).filter((c) => /resource guard/.test(c)));
  const outsideGuardNoLaunch = await runTest({ level: 'ultra' }, {
    analyst: finding,
    driver: (i, prompt) => (i === 2
      ? { iteration: 2, launched: false, launch_notes: 'not ready', flows: [], teardown_ok: true, unbounded_start: 'docker compose up -d' }
      : launchedDriver(i, prompt)),
    confirmNoLaunch: (run) => run === 1, confirmUnboundedStart: 'systemctl start app',
  });
  eq('orchestration: a start outside the guard is in not_checked where the application then failed to launch',
    ['the memory limit and the time limit of iteration 2 — the application ran outside the resource guard, so nothing bounded it: docker compose up -d',
      'the memory limit and the time limit of confirm run 1 — the application ran outside the resource guard, so nothing bounded it: systemctl start app'],
    ((outsideGuardNoLaunch.ret && outsideGuardNoLaunch.ret.report && outsideGuardNoLaunch.ret.report.not_checked) || []).filter((c) => /resource guard/.test(c)));
  truthy('orchestration: the janitor ends the guarded runs of this test',
    (isolated.prompts[isolated.labels.indexOf('janitor-1')] || '')
      .includes('python3 "/p/libexec/bounded-run.py" stop-all --log "/tmp/sc/runs.jsonl"'));
  truthy('orchestration: the driver is told that "for real" means under the isolation',
    /under the isolation above, which is what "for real" means here/.test(isolated.prompts[isolated.labels.indexOf('driver-1')] || ''));
  const isolatedJanitor = isolated.prompts[isolated.labels.indexOf('janitor-1')] || '';
  truthy('orchestration: the janitor is given the start command and the isolation, and told to stop only the test instance',
    /Started with: taskmgr list/.test(isolatedJanitor) && /Isolation: APP_HOME=\/tmp\/scratch/.test(isolatedJanitor)
      && /Stop everything this test left running/.test(isolatedJanitor) && scoped.test(isolatedJanitor)
      && /stop none of them, say so, and set still_running=true/.test(isolatedJanitor)
      && /anything the test's own commands started/.test(isolatedJanitor)
      && /Where the isolation leaves a location to choose, the test chose one under \S+: a process that uses a location there is the test's/.test(isolatedJanitor)
      && /Then check what is running: where nothing of the test's is, stop nothing more/.test(isolatedJanitor), isolatedJanitor);
  // A driver that died in iteration 1 says nothing about the launch command.
  const firstDriverDies = await runTest({ level: 'medium' }, {
    analyst: finding, driver: (i, prompt) => (i === 1 ? null : launchedDriver(i, prompt)),
  });
  truthy('orchestration: a driver that died in iteration 1 does not abort the run as a launch failure',
    firstDriverDies.labels.includes('driver-2') && !/^abort:/.test((firstDriverDies.ret && firstDriverDies.ret.stop_reason) || ''),
    `labels: ${firstDriverDies.labels.join(', ')}; stop: ${firstDriverDies.ret && firstDriverDies.ret.stop_reason}`);
  const deadThenNoLaunch = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i) => (i === 1 ? null : { iteration: i, launched: false, launch_notes: 'command not found', flows: [], teardown_ok: true }),
  });
  truthy('orchestration: two failed iterations in a row end the run without blaming the launch command',
    deadThenNoLaunch.labels.includes('driver-2') && !deadThenNoLaunch.labels.includes('driver-3')
      && /^abort:two iterations in a row did not complete/.test((deadThenNoLaunch.ret && deadThenNoLaunch.ret.stop_reason) || ''),
    `labels: ${deadThenNoLaunch.labels.join(', ')}; stop: ${deadThenNoLaunch.ret && deadThenNoLaunch.ret.stop_reason}`);
  const allDeadDrivers = await runTest({ level: 'high' }, { analyst: finding, driver: () => null });
  truthy('orchestration: drivers that keep dying stop after two iterations',
    allDeadDrivers.labels.includes('driver-2') && !allDeadDrivers.labels.includes('driver-3'),
    `labels: ${allDeadDrivers.labels.join(', ')}`);
  const coveredThenLeft = await runTest({ level: 'medium' }, {
    recon: healthyRecon(1), analyst: finding, janitorLeavesRunning: true,
    driver: (i, prompt) => ({ ...launchedDriver(i, prompt), teardown_ok: false }),
  });
  eq('orchestration: a run that covered its whole plan stops as exhausted, even after a cleanup failure',
    'exhausted', coveredThenLeft.ret && coveredThenLeft.ret.stop_reason);
  truthy('orchestration: the analyst reads persisting sources under the isolation',
    /under the isolation the driver ran with \(APP_HOME=\/tmp\/scratch; a location it chose is under \S+\/iter-1\)/.test(isolated.prompts[isolated.labels.indexOf('analyst-1')] || ''));
  truthy('orchestration: the janitor after a confirm run is given the isolation too',
    /Isolation: APP_HOME=\/tmp\/scratch/.test(isolated.prompts[isolated.labels.indexOf('janitor-confirm-1')] || ''),
    `labels: ${isolated.labels.join(', ')}`);
  truthy('orchestration: without an isolation override, neither prompt names one',
    !/isolation:/i.test(driverLeftRunning.prompts[driverLeftRunning.labels.indexOf('janitor-1')] || 'isolation:')
      && !/isolation: /.test(confirmNoLaunch.prompts[confirmNoLaunch.labels.indexOf('confirm-1')] || 'isolation: '));
  truthy('orchestration: a confirm run on another build than the drivers is reported as drift',
    /confirm run 2 \("beta"\) ran "v0\.9"/.test((confirmOtherBuild.ret && confirmOtherBuild.ret.build_drift) || ''),
    `got ${confirmOtherBuild.ret && confirmOtherBuild.ret.build_drift}`);

  // A janitor that dies never stopped the application: the report says so, in code.
  const janitorDies = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: (n) => n === 1, janitorDies: true, driver: launchedDriver,
  });
  truthy('orchestration: a dead janitor is named in not_checked as a cleanup that may have left the application running',
    ((janitorDies.ret && janitorDies.ret.raw && janitorDies.ret.raw.not_checked) || [])
      .some((s) => /after the confirmation agent of run 1 died mid-run — the cleanup agent died, so it may still be running/.test(s)),
    JSON.stringify(janitorDies.ret && janitorDies.ret.raw && janitorDies.ret.raw.not_checked));
  truthy('orchestration: the report keeps a not_checked entry that synthesis dropped',
    ((janitorDies.ret && janitorDies.ret.report && janitorDies.ret.report.not_checked) || [])
      .some((s) => /the cleanup agent died, so it may still be running/.test(s)),
    JSON.stringify(janitorDies.ret && janitorDies.ret.report && janitorDies.ret.report.not_checked));
  const janitorLeavesRunning = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: (n) => n === 1, janitorLeavesRunning: true, driver: launchedDriver,
  });
  truthy('orchestration: a janitor that could not stop the application is named in not_checked',
    ((janitorLeavesRunning.ret && janitorLeavesRunning.ret.raw && janitorLeavesRunning.ret.raw.not_checked) || [])
      .some((s) => /after the confirmation agent of run 1 died mid-run — the cleanup agent could not stop it, or could not tell it apart from the user's own instance, so it may still be running/.test(s)));

  // Once a cleanup agent leaves the test's application running, a later run would launch on
  // top of it: the remaining confirm runs and iterations do not start, and the report says why.
  const leftRaw = (janitorLeavesRunning.ret && janitorLeavesRunning.ret.raw) || {};
  truthy('orchestration: no confirm run starts after a cleanup agent left the application running',
    !janitorLeavesRunning.labels.includes('confirm-2'), `labels: ${janitorLeavesRunning.labels.join(', ')}`);
  eq('orchestration: the finding of a skipped confirm run stays not-run',
    ['not-run', 'not-run'], (leftRaw.findings || []).map((f) => f.repro_confirmed));
  truthy('orchestration: a skipped confirm run is named in not_checked',
    (leftRaw.not_checked || []).includes('repro-confirmation of "beta" — not started, because a cleanup agent could not confirm that the test\'s application stopped, so it was not re-checked'),
    JSON.stringify(leftRaw.not_checked));
  truthy('orchestration: synthesis names a skipped confirm run as not re-checked',
    /"beta" \(not started, because a cleanup agent could not confirm that the test's application stopped\)/
      .test(janitorLeavesRunning.prompts[janitorLeavesRunning.labels.indexOf('synthesis')] || ''));
  const leftDoc = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: (n) => n === 1, janitorLeavesRunning: true, document: () => null, driver: launchedDriver,
  });
  truthy('orchestration: the fallback says a skipped confirm run did not replay its repro',
    /- confirm run 2 \("beta"\): not started, because a cleanup agent could not confirm that the test's application stopped, so the repro did not run again/.test(docOf(leftDoc)));
  const driveLeftRunning = await runTest({ level: 'medium' }, {
    analyst: finding, janitorLeavesRunning: true,
    driver: (i, prompt) => ({ ...launchedDriver(i, prompt), teardown_ok: i !== 1 }),
  });
  truthy('orchestration: no iteration starts after a cleanup agent left the application running',
    driveLeftRunning.labels.includes('analyst-1') && !driveLeftRunning.labels.includes('driver-2'),
    `labels: ${driveLeftRunning.labels.join(', ')}`);
  eq('orchestration: the stop reason says a cleanup agent left the application running',
    "abort:a cleanup agent could not confirm that the test's application stopped, so a further run could launch on top of it",
    driveLeftRunning.ret && driveLeftRunning.ret.stop_reason);
  truthy('orchestration: synthesis is told a skipped confirm run started no build',
    /2 \("beta"\)="not started"/.test(janitorLeavesRunning.prompts[janitorLeavesRunning.labels.indexOf('synthesis')] || ''));
  const janitorDiesNext = janitorDies.labels;
  truthy('orchestration: no confirm run starts after a cleanup agent died', !janitorDiesNext.includes('confirm-2'),
    `labels: ${janitorDiesNext.join(', ')}`);
  const driveLeftUltra = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, janitorLeavesRunning: true,
    driver: (i, prompt) => ({ ...launchedDriver(i, prompt), teardown_ok: i !== 1 }),
  });
  truthy('orchestration: a cleanup failure in the drive loop skips the whole confirm pass',
    !driveLeftUltra.labels.some((l) => l && l.startsWith('confirm-'))
      && ((driveLeftUltra.ret && driveLeftUltra.ret.raw && driveLeftUltra.ret.raw.findings) || []).every((f) => f.repro_confirmed === 'not-run'),
    `labels: ${driveLeftUltra.labels.join(', ')}`);
  truthy('orchestration: synthesis is told the confirm pass did not run, and why',
    /repro-confirm=not run — a cleanup agent could not confirm that the test's application stopped before the confirm pass/
      .test(driveLeftUltra.prompts[driveLeftUltra.labels.indexOf('synthesis')] || ''));

  // Synthesis is told only what the confirm runs that returned support.
  const synthesisPrompt = (run) => run.prompts[run.labels.indexOf('synthesis')] || '';
  const allConfirmDie = await runTest({ level: 'ultra' }, {
    analyst: twoFindings, confirmDies: () => true, driver: launchedDriver,
  });
  const deadSynth = synthesisPrompt(allConfirmDie);
  truthy('orchestration: where every confirm agent died, synthesis is not told the findings were re-run',
    !/each already re-run/.test(deadSynth) && !/repro-confirm=ran/.test(deadSynth), deadSynth.slice(0, 600));
  truthy('orchestration: where every confirm agent died, synthesis is told which findings were not re-checked',
    /none was re-checked in isolation: "alpha" \(its confirmation agent died\), "beta" \(its confirmation agent died\)/.test(deadSynth));
  truthy('orchestration: not_checked names each finding whose confirm agent died',
    ['alpha', 'beta'].every((t) => ((allConfirmDie.ret && allConfirmDie.ret.raw && allConfirmDie.ret.raw.not_checked) || [])
      .includes(`repro-confirmation of "${t}" — its confirmation agent died, so it was not re-checked`)));
  truthy('orchestration: where some confirm agents died, synthesis names those as not re-checked',
    /except these, which were not re-checked: "alpha" \(its confirmation agent died\)/.test(synthesisPrompt(firstConfirmDies)));
  const ultraNoFindings = await runTest({ level: 'ultra' });
  truthy('orchestration: at ultra with no findings, synthesis is not told the confirm pass ran',
    /repro-confirm=not run — no findings to confirm/.test(synthesisPrompt(ultraNoFindings))
      && !/each already re-run/.test(synthesisPrompt(ultraNoFindings)));
  truthy('orchestration: where every confirm agent returned, synthesis is told each finding was re-run',
    /each already re-run in isolation/.test(synthesisPrompt(deep)) && /repro-confirm=ran\./.test(synthesisPrompt(deep)));

  const ultraAgentDoc = await runTest({ level: 'ultra' }, { analyst: oneFinding });
  truthy('orchestration: the document agent is given each confirm run to disclose',
    ultraAgentDoc.prompts.some((p, i) => ultraAgentDoc.labels[i] === 'document' && /CONFIRM RUNS/.test(p) && /confirm run 1/.test(p)));
  const mediumDoc = await runTest({ level: 'medium' }, { analyst: oneFinding, document: () => null });
  truthy('orchestration: below ultra the fallback has no confirm-run line',
    !/confirm run/.test(docOf(mediumDoc)));

  // A run that keeps finding things stops on the findings cap, not the ceiling. The danger
  // it guards is a report too long to act on in one pass; the danger IT introduces is a
  // short run reading as coverage, so the unreached flows must blame the cap by name.
  const manyFindings = (n) => () => ({
    findings: Array.from({ length: n }, (_, i) => ({
      title: `finding ${i + 1}`, what_was_done: 'd', expected: 'e',
      expected_source: 'README.md', actual: 'a', severity: 'minor', repro: 'r',
    })),
    questions: [], leads: [],
  });
  // A deep inventory, so flows are left over when the cap fires — with the default 12 the
  // loop exhausts the plan first and there is no unreached flow to attribute.
  const capped = await runTest({ level: 'high' }, { analyst: manyFindings(7), recon: healthyRecon(40) });
  eq('orchestration: the findings cap stops the run before the ceiling',
    'findings-cap', capped.ret && capped.ret.stop_reason);
  truthy('orchestration: the cap starts no further iteration',
    capped.labels.filter((l) => l.startsWith('driver-')).length < DIALS.high.ceiling,
    `used all ${DIALS.high.ceiling} iterations`);
  truthy('orchestration: the cap only fires once the findings are there',
    capped.ret.raw.findings.length >= FINDINGS_CAP,
    `stopped at ${capped.ret.raw.findings.length} findings`);
  // not_checked is assembled in code and handed to synthesis in its prompt, so that prompt
  // is where the phrasing is checkable.
  truthy('orchestration: the flows the cap skipped blame the cap, not the ceiling',
    capped.prompts.some((p, i) => capped.labels[i] === 'synthesis'
      && /never reached \(the run already had \d+ findings/.test(p)),
    'the not-checked list did not name the cap');

  // A dead synthesis agent leaves no report, and SKILL.md relays raw in its place: raw must
  // still say what the drivers did to the user's data.
  const unsynthesized = await runTest({ level: 'low' }, { analyst: finding, synthesisDies: true });
  truthy('orchestration: a dead synthesis agent returns an error and no report',
    unsynthesized.ret && unsynthesized.ret.error && !unsynthesized.ret.report);
  eq('orchestration: a dead synthesis agent keeps each mutating action in raw',
    unsynthesized.labels.filter((l) => l.startsWith('driver-')).length,
    unsynthesized.ret && unsynthesized.ret.raw && unsynthesized.ret.raw.mutations.length);

  // A run under the cap must still use its whole ceiling — the guard cannot fire early.
  const underCap = await runTest({ level: 'medium' }, { analyst: manyFindings(2) });
  eq('orchestration: a run under the cap uses the whole ceiling',
    DIALS.medium.ceiling, underCap.labels.filter((l) => l.startsWith('driver-')).length);
  eq('orchestration: a run under the cap stops on the ceiling',
    'ceiling', underCap.ret && underCap.ret.stop_reason);

  // Two consecutive quiet iterations end the run before the ceiling.
  const dry = await runTest({ level: 'high' });
  eq('orchestration: two dry iterations stop the run early',
    DRY_LIMIT, dry.labels.filter((l) => l.startsWith('driver-')).length);
  eq('orchestration: the early exit is reported as dry', 'dry', dry.ret && dry.ret.stop_reason);

  // A lead raised in iteration 1 must become an ASSIGNED flow in iteration 2 — that is the
  // whole difference between a loop and a for-each over a fixed plan.
  const withLead = await runTest({ level: 'medium' }, {
    analyst: (i) => (i === 1
      ? { findings: [], questions: [], leads: [{ area: 'purge', exercise: 'run purge on an empty store', why: 'log warned' }] }
      : finding()),
  });
  truthy('orchestration: an analyst lead becomes an assigned flow next iteration',
    withLead.prompts.some((p, i) => withLead.labels[i] === 'driver-2' && p.includes('run purge on an empty store')),
    'the lead never reached a driver');
  truthy('orchestration: the lead carries why it was raised',
    withLead.prompts.some((p, i) => withLead.labels[i] === 'driver-2' && p.includes('log warned')));

  // Abort gates must produce a remediation report through the real pipeline, not crash.
  const unlaunchable = await runTest({}, {
    recon: { ...healthyRecon(), launch_contract: { complete: false, missing: 'nothing documented' } },
  });
  eq('orchestration: an undocumented launch aborts with a remediation report',
    true, unlaunchable.ret && unlaunchable.ret.aborted);
  eq('orchestration: an aborted run launches nothing',
    0, unlaunchable.labels.filter((l) => l.startsWith('driver-')).length);
  truthy('orchestration: the abort still returns a report object', unlaunchable.ret && !!unlaunchable.ret.report);

  const mismatched = await runTest({ focus: 'billing' }, {
    recon: { ...healthyRecon(), focus_map: { in_scope_ids: [], unmatched_reason: 'no such area' } },
  });
  truthy('orchestration: an unmatched focus aborts before touching the application',
    mismatched.ret && mismatched.ret.aborted &&
    mismatched.labels.filter((l) => l.startsWith('driver-')).length === 0);

  // A driver that cannot launch will not launch on the next iteration either — the contract
  // is identical each time — so the run stops instead of burning the ceiling on it, and the
  // janitor runs in case a half-started process was left behind.
  const cannotLaunch = await runTest({ level: 'high' }, {
    driver: () => ({ iteration: 1, launched: false, launch_notes: 'command not found', flows: [], teardown_ok: true }),
  });
  eq('orchestration: a launch failure on the first iteration stops the run',
    1, cannotLaunch.labels.filter((l) => l.startsWith('driver-')).length);
  truthy('orchestration: the janitor runs after a failed launch',
    cannotLaunch.labels.some((l) => l.startsWith('janitor-')));
  truthy('orchestration: the launch failure is reported as the stop reason',
    cannotLaunch.ret && /abort:/.test(cannotLaunch.ret.stop_reason || ''),
    `got ${cannotLaunch.ret && cannotLaunch.ret.stop_reason}`);

  // A driver that dies may already have changed the user's data: the document must not
  // read as if nothing was touched.
  const deadDriver = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i, prompt) => (i === 2 ? null : launchedDriver(i, prompt)),
    document: () => null,
  });
  const deadDoc = (deadDriver.ret && deadDriver.ret.report && deadDriver.ret.report.report_markdown) || '';
  truthy('orchestration: the fallback names the iteration whose driver died as mutations unknown',
    /- iteration 2: mutations unknown \(driver died\)/.test(deadDoc) && !/none reported/.test(deadDoc));
  truthy('orchestration: the result names the iteration whose mutations are unknown',
    JSON.stringify((deadDriver.ret && deadDriver.ret.raw && deadDriver.ret.raw.mutations_unknown_iterations) || []) === '[2]',
    `got ${JSON.stringify(deadDriver.ret && deadDriver.ret.raw && deadDriver.ret.raw.mutations_unknown_iterations)}`);

  const unlaunchedMutation = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i, prompt) => (i === 2
      ? { iteration: 2, launched: false, launch_notes: 'port taken', flows: [], teardown_ok: true,
          mutating_actions: ['migrated the database schema'] }
      : launchedDriver(i, prompt)),
    document: () => null,
  });
  truthy('orchestration: the fallback lists a mutation reported by a driver that did not launch',
    /- iteration 2: migrated the database schema/.test(
      (unlaunchedMutation.ret && unlaunchedMutation.ret.report && unlaunchedMutation.ret.report.report_markdown) || ''));

  // The surface-only caveat is enforced in code, not left to the synthesis agent.
  const blind = await runTest({}, {
    recon: { ...healthyRecon(), monitoring_contract: { available: false, why_absent: 'no monitoring docs' } },
    analyst: finding,
  });
  eq('orchestration: a run without monitoring is marked surface-only',
    'surface-only', blind.ret && blind.ret.evidence_basis);
  truthy('orchestration: the surface-only caveat is forced into the headline',
    blind.ret && /surface-only/.test(blind.ret.report.headline),
    `got ${blind.ret && blind.ret.report && blind.ret.report.headline}`);

  // ── the document stage (orchestration) ───────────────────────────────────────
  truthy('orchestration: a separate agent writes the document',
    full.labels.includes('document'), `labels: ${full.labels.join(', ')}`);
  truthy('orchestration: the document is attached to the report SKILL.md saves',
    full.ret && /^# report/.test(full.ret.report.report_markdown || ''));
  truthy('orchestration: the document agent is given the mutating actions to disclose',
    full.prompts.some((p, i) => full.labels[i] === 'document' && /created a record in iteration/.test(p)));
  truthy('orchestration: the document agent is told not to re-judge the analysis',
    full.prompts.some((p, i) => full.labels[i] === 'document' && /do not re-judge/i.test(p)));

  // The regression guard end-to-end: an agent that punts must not produce an empty file.
  const punted = await runTest({ level: 'medium' }, {
    analyst: finding,
    document: () => ({ report_markdown: '« see below »' }),
  });
  truthy('orchestration: a punted document falls back to a real assembled one',
    punted.ret && (punted.ret.report.report_markdown || '').length > 300,
    `got ${(punted.ret && punted.ret.report.report_markdown || '').length} chars`);
  truthy('orchestration: the fallback still carries the findings',
    punted.ret && /delete does not confirm/.test(punted.ret.report.report_markdown || ''));
  // A dead document agent is the same failure as a punt, and must be handled the same way.
  const noDoc = await runTest({ level: 'medium' }, { analyst: finding, document: () => null });
  truthy('orchestration: a dead document agent still yields a report file',
    noDoc.ret && (noDoc.ret.report.report_markdown || '').length > 300);

  // ── build drift (orchestration) ──────────────────────────────────────────────
  const mixed = await runTest({ level: 'medium' }, {
    analyst: finding,
    build: (i) => (i <= 2 ? 'v0.6.2' : 'v0.6.2-4-gde49095'),
  });
  truthy('orchestration: iterations on different builds are reported as drift',
    mixed.ret && /did not all exercise the same build/.test(mixed.ret.build_drift || ''),
    `got ${mixed.ret && mixed.ret.build_drift}`);
  truthy('orchestration: the drift lands in not_checked',
    mixed.ret && mixed.ret.raw.not_checked.some((s) => /single consistent build/.test(s)));
  truthy('orchestration: the drift is handed to the synthesis agent',
    mixed.prompts.some((p, i) => mixed.labels[i] === 'synthesis' && /BUILD DRIFT/.test(p)));
  eq('orchestration: one consistent build reports no drift', null, full.ret && full.ret.build_drift);
  const unversionedRecon = healthyRecon();
  delete unversionedRecon.launch_contract.version_check;
  const worded = await runTest({ level: 'medium' }, {
    recon: unversionedRecon, analyst: finding, build: (i) => `commit 2d44344, wording ${i}`,
  });
  eq('orchestration: without a version command the wording of a build is no drift', null, worded.ret && worded.ret.build_drift);
  truthy('orchestration: without a version command the report says that the builds were not compared',
    worded.ret && worded.ret.raw.not_checked.some((s) => /builds were not compared/.test(s)));

  // ── the blocked-flow livelock (orchestration) ────────────────────────────────
  // THE bug this guards: keying the planner on COMPLETION means a flow the driver cannot
  // finish is the highest-priority unexercised item forever. The driver is explicitly told
  // to report that state rather than substitute another interface, so a GUI app would get
  // the same impossible batch every iteration until the ceiling, produce nothing, and have
  // it reported as "never reached".
  const blockedRun = await runTest({ level: 'medium' }, {
    analyst: finding,
    driver: (i, prompt) => ({
      iteration: i, launched: true, teardown_ok: true, build_identity: 'v1.0',
      flows: [...prompt.matchAll(BATCH_IDS)].map((m) => ({
        id: m[1], steps_taken: 's', observed: 'o',
        completed: false, blocked_reason: 'no way to drive this interface from a shell',
      })),
    }),
  });
  const firstBatch = [...blockedRun.prompts[blockedRun.labels.indexOf('driver-1')].matchAll(BATCH_IDS)].map((m) => m[1]);
  const secondBatch = [...blockedRun.prompts[blockedRun.labels.indexOf('driver-2')].matchAll(BATCH_IDS)].map((m) => m[1]);
  eq('livelock: a blocked flow is not re-assigned to the next iteration',
    [], secondBatch.filter((id) => firstBatch.includes(id)));
  truthy('livelock: the run still advances through the plan', secondBatch.length > 0);
  truthy('livelock: a blocked flow is reported as attempted, not as never reached',
    blockedRun.ret && blockedRun.ret.raw.not_checked.some((s) => /attempted but could not be exercised/.test(s)));
  eq('livelock: a blocked flow is not counted as coverage', [], blockedRun.ret.raw.exercised);
  truthy('livelock: it IS counted as attempted, so the planner moves on',
    blockedRun.ret && blockedRun.ret.raw.attempted.length === firstBatch.length * 4);

  // An id the driver invented would otherwise enter the coverage claim and quietly remove a
  // flow from not_checked that nobody ran.
  const hallucinated = await runTest({ level: 'low' }, {
    driver: (i, prompt) => ({
      iteration: i, launched: true, teardown_ok: true,
      flows: [...prompt.matchAll(BATCH_IDS)].map((m) => ({ id: m[1], steps_taken: 's', observed: 'o', completed: true }))
        .concat([{ id: 'flow-999', steps_taken: 's', observed: 'o', completed: true }]),
    }),
  });
  truthy('coverage: an id outside the assigned batch is not counted',
    hallucinated.ret && !hallucinated.ret.raw.exercised.includes('flow-999'),
    `exercised: ${hallucinated.ret && hallucinated.ret.raw.exercised}`);

  // ── the dry streak survives nothing (orchestration) ──────────────────────────
  // An iteration that produced no evidence is not evidence of quiet. Letting it sit inside
  // the streak ends the run early and reports it as "the application went quiet".
  const interrupted = await runTest({ level: 'high' }, {
    recon: healthyRecon(40),
    analyst: (i) => (i === 2 ? null : { findings: [], questions: [], leads: [] }),
  });
  eq('dry streak: a failed iteration breaks the streak instead of advancing it',
    4, interrupted.labels.filter((l) => l.startsWith('driver-')).length);
  eq('dry streak: two genuinely consecutive dry iterations still stop the run',
    'dry', interrupted.ret && interrupted.ret.stop_reason);

  // ── triage contract: libexec/triage-plan.py links proposals to findings by id ────────
  {
    const s = helpers.REPORT_SCHEMA.properties;
    eq('report schema: finding requires id', true, s.findings.items.required.includes('id'));
    eq('report schema: finding requires subject', true, s.findings.items.required.includes('subject'));
    eq('report schema: question requires id', true, s.questions.items.required.includes('id'));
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
