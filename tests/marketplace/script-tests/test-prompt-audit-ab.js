'use strict';
// test-prompt-audit-ab.js — the pure helpers and the flow of .claude/workflows/prompt-audit-ab.js.
//
// The workflow is a Workflow-tool script (`export const meta`, top-level await and return),
// so it runs here inside an async-function wrapper, the shape the Workflow runtime uses,
// with stubs for agent(), pipeline(), parallel(), phase() and log(). No session starts.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT = path.resolve(__dirname, '../../../.claude/workflows/prompt-audit-ab.js');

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
function eq(label, expected, actual) {
  const e = JSON.stringify(expected);
  const a = JSON.stringify(actual);
  if (e === a) { console.log(`PASS: ${label}`); pass += 1; } else { console.log(`FAIL: ${label} — expected ${e}, got ${a}`); fail += 1; }
}

const check = (id, oldGood, newGood, answered = 3) => ({ id, question: `${id}?`, oldGood, oldAnswered: answered, newGood, newAnswered: answered });
const tally = (...checks) => ({ failed: [], checks });
const auto = { owner: 'auto' };

function stubRuntime(answers, runArgs) {
  const calls = [];
  return {
    calls,
    globals: {
      args: runArgs,
      phase: () => {},
      log: () => {},
      parallel: (thunks) => Promise.all(thunks.map((t) => t())),
      pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => {
        let value = item;
        for (const stage of stages) value = await stage(value, item, i);
        return value;
      })),
      agent: async (prompt, opts) => {
        calls.push(opts.label);
        const kind = opts.label.split(':')[0];
        const answer = answers[opts.label] !== undefined ? answers[opts.label] : answers[kind];
        return typeof answer === 'function' ? answer(prompt) : answer;
      },
    },
  };
}

(async () => {
  const { exports: h } = await load();

  // normalizeArgs
  eq('a JSON string is parsed', ['plugins/a'], h.normalizeArgs('{"paths":["plugins/a"]}').paths);
  eq('defaults', { runs: 3, jobs: 2, model: 'claude-opus-5-5' }, (({ runs, jobs, model }) => ({ runs, jobs, model }))(h.normalizeArgs({ paths: ['p'] })));
  eq('no paths and no reports is an error', true, Boolean(h.normalizeArgs({}).error));
  eq('reports alone is enough', null, h.normalizeArgs({ reports: '/r' }).error || null);
  eq('a path with .. is refused', true, Boolean(h.normalizeArgs({ paths: ['plugins/../x'] }).error));
  eq('an absolute path is refused', true, Boolean(h.normalizeArgs({ paths: ['/etc'] }).error));
  eq('runs 0 is refused', true, Boolean(h.normalizeArgs({ paths: ['p'], runs: 0 }).error));
  eq('runs as a string number is taken', 5, h.normalizeArgs({ paths: ['p'], runs: '5' }).runs);
  eq('not JSON is an error', true, Boolean(h.normalizeArgs('{').error));
  eq('a model id with a space is refused', true, Boolean(h.normalizeArgs({ paths: ['p'], model: 'claude-opus-5-5 --foo' }).error));
  eq('a model id with brackets is taken', 'claude-opus-5-5[1m]', h.normalizeArgs({ paths: ['p'], model: 'claude-opus-5-5[1m]' }).model);
  eq('an out path with a shell character is refused', true, Boolean(h.normalizeArgs({ paths: ['p'], out: '/tmp/x;rm' }).error));
  eq('a reports path with a space is refused', true, Boolean(h.normalizeArgs({ reports: '/tmp/a b' }).error));

  // decide
  const d = (verify, t) => h.decide({ verify, tally: t, runs: 3 }).outcome;
  eq('better on a check: applied', 'applied', d(auto, tally(check('a', 0, 3), check('b', 3, 3))));
  eq('no change: applied', 'applied', d(auto, tally(check('a', 2, 2))));
  eq('worse by two runs on a check: dropped', 'dropped', d(auto, tally(check('a', 3, 1), check('b', 1, 1))));
  eq('a difference of one run is no change', ['applied', 'no change in behaviour seen'],
    (({ outcome, reason }) => [outcome, reason])(h.decide({ verify: auto, tally: tally(check('a', 3, 2), check('b', 1, 2)), runs: 3 })));
  eq('runs below the margin are refused', true, Boolean(h.normalizeArgs({ paths: ['p'], runs: 1 }).error));
  eq('better and worse: needs you', 'needs-you', d(auto, tally(check('a', 0, 3), check('b', 3, 1))));
  eq('owner user: needs you even when better', 'needs-you', d({ owner: 'user', ownerReason: 'decision 0003' }, tally(check('a', 0, 3))));
  eq('a failed run: needs you', 'needs-you', d(auto, { failed: ['new-2'], checks: [check('a', 0, 3)] }));
  eq('an unanswered run: needs you', 'needs-you', d(auto, tally(check('a', 0, 2, 2))));
  eq('no tally: needs you', 'needs-you', d(auto, null));
  eq('a grade with an error: needs you', 'needs-you', d(auto, { error: 'missing answers', failed: [], checks: [] }));
  eq('a grade with no checks: needs you', 'needs-you', d(auto, { failed: [], checks: [] }));
  eq('a grade with fewer checks than the case: needs you', 'needs-you',
    h.decide({ verify: auto, tally: tally(check('a', 0, 3)), runs: 3, checks: 2 }).outcome);
  eq('the score line', 'a: old 0/3, new 3/3', h.scoreLine(tally(check('a', 0, 3))));

  // limiter
  const limit = h.limiter(2);
  let active = 0;
  let most = 0;
  await Promise.all([1, 2, 3, 4, 5].map(() => limit(async () => {
    active += 1; most = Math.max(most, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
  })));
  eq('the limiter runs at most n at a time', 2, most);
  const one = h.limiter(1);
  const thrown = await one(() => { throw new Error('sync'); }).then(() => 'resolved', (e) => e.message);
  const after = await Promise.race([one(async () => 'ran'), new Promise((r) => setTimeout(() => r('hung'), 200))]);
  eq('a task that throws at once rejects and frees its slot', ['sync', 'ran'], [thrown, after]);

  // the flow
  const finding = (location) => ({ location, evidence: 'e', pattern: '1a', why: 'w', confidence: 'High', action: 'remove', change: '-x' });
  const rt = stubRuntime({
    prepare: { repoRoot: '/repo', head: 'abc', out: '/out', base: '/out/base', isWorktree: false, reportFiles: [] },
    audit: { historyUsed: true, findings: [finding('a.md:1'), finding('a.md:2'), finding('a.md:3')] },
    'verify:F1-1': { real: true, reason: 'r', kind: 'removal', testable: true, owner: 'auto' },
    'verify:F1-2': { real: false, reason: 'the line is needed', kind: 'removal', testable: true, owner: 'auto' },
    'verify:F1-3': { real: true, reason: 'r', kind: 'change', testable: true, owner: 'auto' },
    edit: { ok: true, tree: '/out/F/tree', diff: '/out/F/edit.diff', summary: 'drop x' },
    design: { ok: true, caseDir: '/out/F/case', checks: [{ id: 'a', question: 'a?', good: 'no' }] },
    run: { done: true, status: 0, logTail: '' },
    'grade:F1-1': { runsPerArm: 3, failed: [], checks: [check('a', 1, 3)], evidence: 'e' },
    'grade:F1-3': { runsPerArm: 3, failed: [], checks: [check('a', 3, 0)], evidence: 'e' },
    report: (prompt) => ({ report: '/out/report.md', patch: '/out/applied.patch', conflicts: prompt.includes('"F1-1"') ? [] : ['?'] }),
  }, { paths: ['plugins/a'], runs: 3 });
  const { ret } = await load(rt.globals);
  eq('the flow counts each outcome', { applied: 1, dropped: 1, needsYou: 0, notReal: 1 }, ret.counts);
  eq('the flow returns the report and the patch', ['/out/report.md', '/out/applied.patch'], [ret.report, ret.patch]);
  eq('a finding that is not real is not edited or run', false, rt.calls.includes('edit:F1-2') || rt.calls.includes('run:F1-2'));
  eq('one run per finding that holds', ['run:F1-1', 'run:F1-3'], rt.calls.filter((c) => c.startsWith('run:')).sort());

  const conflictRt = stubRuntime({
    prepare: { repoRoot: '/repo', head: 'abc', out: '/out', base: '/out/base', isWorktree: false, reportFiles: [] },
    audit: { historyUsed: true, findings: [finding('a.md:1')] },
    verify: { real: true, reason: 'r', kind: 'removal', testable: true, owner: 'auto' },
    edit: { ok: true, tree: '/t', diff: '/d', summary: 's' },
    design: { ok: true, caseDir: '/c', checks: [] },
    run: { done: true, status: 0, logTail: '' },
    grade: { runsPerArm: 3, failed: [], checks: [check('a', 1, 3)], evidence: 'e' },
    report: { report: '/r', patch: '/p', conflicts: ['F1-1'] },
  }, { paths: ['plugins/a'] });
  eq('a conflict counts under needs you', { applied: 0, dropped: 0, needsYou: 1, notReal: 0 }, (await load(conflictRt.globals)).ret.counts);

  const base = {
    prepare: { repoRoot: '/repo', head: 'abc', out: '/out', base: '/out/base', isWorktree: false, reportFiles: [] },
    verify: { real: true, reason: 'r', testable: true, owner: 'auto' },
    edit: { ok: true, tree: '/t', diff: '/d', summary: 's' },
    design: { ok: true, caseDir: '/c', checks: [{ id: 'a', question: 'a?', good: 'no' }] },
    run: { done: true, status: 0, logTail: '' },
    report: { report: '/r', patch: '/p', conflicts: [] },
  };
  const throwRt = stubRuntime({
    ...base,
    audit: { historyUsed: true, findings: [finding('a.md:1'), finding('a.md:2')] },
    'grade:F1-1': () => { throw new Error('over budget'); },
    'grade:F1-2': { runsPerArm: 3, failed: [], checks: [check('a', 1, 3)], evidence: 'e' },
  }, { paths: ['plugins/a'] });
  eq('a step that throws makes its finding needs-you, and the report still comes', { applied: 1, dropped: 0, needsYou: 1, notReal: 0 },
    (await load(throwRt.globals)).ret.counts);

  const failedRunRt = stubRuntime({
    ...base,
    audit: { historyUsed: true, findings: [finding('a.md:1')] },
    run: { done: true, status: 1, logTail: 'FAILED: new-1 turn 1, exit 1' },
  }, { paths: ['plugins/a'] });
  const failedRun = await load(failedRunRt.globals);
  eq('a run that ended with status 1 is not graded and needs you', [{ applied: 0, dropped: 0, needsYou: 1, notReal: 0 }, false],
    [failedRun.ret.counts, failedRunRt.calls.some((c) => c.startsWith('grade:'))]);

  const reportsRt = stubRuntime({
    ...base,
    prepare: { ...base.prepare, reportFiles: [{ file: '/r/a.md', target: 'plugins/a' }, { file: '/r/b.md', target: 'plugins/b' }] },
    'audit:plugins/a': { error: 'the file is empty', historyUsed: false, findings: [] },
    'audit:plugins/b': { historyUsed: true, findings: [] },
  }, { reports: '/r' });
  eq('an empty report counts as needs you, a clean one as nothing', { applied: 0, dropped: 0, needsYou: 1, notReal: 0 },
    (await load(reportsRt.globals)).ret.counts);

  const badRt = stubRuntime({}, { runs: 2 });
  const bad = await load(badRt.globals);
  eq('bad args return an error and start no agent', [true, 0], [Boolean(bad.ret.error), badRt.calls.length]);

  console.log(`\nResults: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.log(`FAIL: ${err.stack}`); process.exit(1); });
