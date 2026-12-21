'use strict';
// test-prove-change.js — the pure helpers and the flow of writing-prove-change's workflow
// (plugins/instruction-writing/skills/writing-prove-change/workflows/prove-change.js).
//
// The workflow is a Workflow-tool script (`export const meta`, top-level await and return),
// so it runs here inside an async-function wrapper, the shape the Workflow runtime uses,
// with stubs for agent(), pipeline(), parallel(), phase() and log(). No session starts.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT = path.resolve(__dirname, '../../../plugins/instruction-writing/skills/writing-prove-change/workflows/prove-change.js');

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
const graded = (task, ...checks) => ({ task, tally: { failed: [], checks } });
const ARGS = { repo: '/repo', scriptsDir: '/s', out: '/out', runRoot: '/runs' };

function stubRuntime(answers, runArgs) {
  const calls = [];
  const prompts = {};
  return {
    calls,
    prompts,
    globals: {
      args: runArgs,
      phase: () => {},
      log: () => {},
      parallel: (thunks) => Promise.all(thunks.map((t) => t().catch(() => null))),
      pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => {
        let value = item;
        for (const stage of stages) value = await stage(value, item, i);
        return value;
      })),
      agent: async (prompt, opts) => {
        calls.push(opts.label);
        prompts[opts.label] = prompt;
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
  eq('defaults', { tasks: 3, runs: 3, jobs: 2, budget: 3, timeout: 900, model: 'claude-opus-5-6' },
    (({ tasks, runs, jobs, budget, timeout, model }) => ({ tasks, runs, jobs, budget, timeout, model }))(h.normalizeArgs(ARGS)));
  eq('a JSON string is parsed', '/repo', h.normalizeArgs(JSON.stringify(ARGS)).repo);
  eq('a missing repo is refused', true, Boolean(h.normalizeArgs({ scriptsDir: '/s', out: '/o', runRoot: '/r' }).error));
  eq('a missing runRoot is refused', true, Boolean(h.normalizeArgs({ repo: '/a', scriptsDir: '/s', out: '/o' }).error));
  eq('a relative out is refused', true, Boolean(h.normalizeArgs({ ...ARGS, out: 'o' }).error));
  eq('a repo with a space is refused', true, Boolean(h.normalizeArgs({ ...ARGS, repo: '/a b' }).error));
  eq('a path with .. is refused', true, Boolean(h.normalizeArgs({ ...ARGS, paths: ['docs/../x'] }).error));
  eq('an audit path with a shell character is refused', true, Boolean(h.normalizeArgs({ ...ARGS, audit: ['a;b'] }).error));
  eq('an empty audit list is refused', true, Boolean(h.normalizeArgs({ ...ARGS, audit: [] }).error));
  eq('an audit that is no list is refused', true, Boolean(h.normalizeArgs({ ...ARGS, audit: '.' }).error));
  eq('the audit path . is taken', ['.'], h.normalizeArgs({ ...ARGS, audit: ['.'] }).audit);
  eq('runs below the margin are refused', true, Boolean(h.normalizeArgs({ ...ARGS, runs: 1 }).error));
  eq('budget 0 is refused', true, Boolean(h.normalizeArgs({ ...ARGS, budget: 0 }).error));
  eq('budget 1.5 is taken', 1.5, h.normalizeArgs({ ...ARGS, budget: '1.5' }).budget);
  eq('a model id with a space is refused', true, Boolean(h.normalizeArgs({ ...ARGS, model: 'm --x' }).error));

  // decide
  const counted = (tallies) => tallies.reduce((n, t) => n + (t.tally && t.tally.checks ? t.tally.checks.length : 0), 0);
  const d = (tallies, extra = {}) => h.decide({ owner: 'auto', tallies, runs: 3, checks: counted(tallies), ...extra }).outcome;
  eq('better on a check: keep', 'keep', d([graded('T1', check('a', 0, 3)), graded('T2', check('a', 2, 2))]));
  eq('worse by two runs on a check of one task: drop', 'drop', d([graded('T1', check('a', 2, 2)), graded('T2', check('a', 3, 1))]));
  eq('a difference of one run is no change', ['keep', 'no change in behaviour seen'],
    (({ outcome, reason }) => [outcome, reason])(h.decide({ owner: 'auto', tallies: [graded('T1', check('a', 3, 2))], runs: 3, checks: 1 })));
  eq('better on one task, worse on another: needs you', 'needs-you', d([graded('T1', check('a', 0, 3)), graded('T2', check('a', 3, 0))]));
  eq('owner user: needs you even when better', 'needs-you', d([graded('T1', check('a', 0, 3))], { owner: 'user', ownerReason: 'a decision' }));
  eq('no task: needs you', 'needs-you', d([]));
  eq('tasks with no checks: needs you, not keep', 'needs-you', d([graded('T1')], { checks: 0 }));
  eq('a task with no tally: needs you', 'needs-you', d([graded('T1', check('a', 0, 3)), { task: 'T2', tally: null }]));
  eq('a failed run: needs you', 'needs-you', d([{ task: 'T1', tally: { failed: ['new-1'], checks: [check('a', 0, 3)] } }]));
  eq('an unanswered run: needs you', 'needs-you', d([graded('T1', check('a', 0, 2, 2))]));
  eq('fewer checks than the tasks have: needs you', 'needs-you', d([graded('T1', check('a', 0, 3))], { checks: 2 }));
  eq('the check ids carry their task', ['T2.a'], h.decide({ owner: 'auto', tallies: [graded('T2', check('a', 3, 0))], runs: 3, checks: 1 }).worse.map((c) => c.id));
  eq('the score line', 'T1.a: old 0/3, new 3/3', h.scoreLine([graded('T1', check('a', 0, 3))]));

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

  eq('the task guide carries the limits and the head', [true, true],
    [h.taskGuide({ budget: 2, timeout: 600, head: 'abc' }).includes('2 USD or 600 seconds'), h.taskGuide({ budget: 2, timeout: 600, head: 'abc' }).includes('task, abc.')]);

  // the flow, without audit: one change, two tasks
  const task = (id, commit = 'abcdef1') => ({ id, dir: `/out/C1/tasks/${id}`, source: 'past', session: 's', commit, summary: id, checks: [{ id: 'a', question: 'a?', good: 'yes' }] });
  const base = {
    prepare: { head: 'abcdef1', patch: '/out/change.patch', files: ['AGENTS.md'], summary: 'drop a line' },
    run: { done: true, status: 0, logTail: '' },
    report: { report: 'Keep 1, drop 0.', patch: '/out/keep.patch', conflicts: [] },
  };
  const rt = stubRuntime({
    ...base,
    tasks: { candidates: 5, tasks: [task('T1'), task('T2')] },
    'grade:C1/T1': { failed: [], checks: [check('a', 0, 3)], evidence: 'e' },
    'grade:C1/T2': { failed: [], checks: [check('a', 2, 2)], evidence: 'e' },
  }, { ...ARGS, paths: ['AGENTS.md'] });
  const { ret } = await load(rt.globals);
  eq('the uncommitted change is kept', { keep: 1, drop: 0, needsYou: 0 }, ret.counts);
  eq('one run per task', ['run:C1/T1', 'run:C1/T2'], rt.calls.filter((c) => c.startsWith('run:')).sort());
  eq('the patch is confined to the paths', true, rt.prompts.prepare.includes('-- AGENTS.md'));
  eq('the run command goes into a file', true, rt.prompts['run:C1/T1'].includes('/out/C1/tasks/T1/run.sh') && rt.prompts['run:C1/T1'].includes('--commit abcdef1'));
  eq('the runs go under runRoot, the answers into the task directory', [true, true],
    [rt.prompts['run:C1/T1'].includes('--out /runs/C1/T1'), rt.prompts['grade:C1/T1'].includes('/out/C1/tasks/T1/answers.json')]);
  const badId = stubRuntime({ ...base, tasks: { tasks: [{ ...task('T1'), id: 'T1;rm' }] } }, ARGS);
  await load(badId.globals);
  eq('a task id that is no plain word is not run', false, badId.calls.some((c) => c.startsWith('run:')));

  const badTask = stubRuntime({ ...base, tasks: { tasks: [task('T1', 'HEAD; rm -rf /')] } }, ARGS);
  const bad = await load(badTask.globals);
  eq('a task commit that is no hash is not run', [{ keep: 0, drop: 0, needsYou: 1 }, false],
    [bad.ret.counts, badTask.calls.some((c) => c.startsWith('run:'))]);

  const noTasks = stubRuntime({ ...base, tasks: { reason: 'no session met the file', tasks: [] } }, ARGS);
  eq('no task: needs you', { keep: 0, drop: 0, needsYou: 1 }, (await load(noTasks.globals)).ret.counts);

  const refused = stubRuntime({ ...base, tasks: { tasks: [task('T1')] }, run: { done: true, status: 2, logTail: 'bad' } }, ARGS);
  const refusedRet = await load(refused.globals);
  eq('a runner that refused its input: needs you, no grade', [1, false],
    [refusedRet.ret.counts.needsYou, refused.calls.some((c) => c.startsWith('grade:'))]);

  const noChange = stubRuntime({ prepare: { error: 'there is no uncommitted change to test', head: 'a', patch: '', files: [], summary: '' } }, ARGS);
  eq('no uncommitted change: an error, and nothing more runs', ['there is no uncommitted change to test', 1],
    [(await load(noChange.globals)).ret.error, noChange.calls.length]);

  // audit: the findings come back with their patches, and no test session starts
  const finding = (location) => ({ location, evidence: 'e', pattern: '1a', why: 'w', confidence: 'High', action: 'remove', change: '-x' });
  const auditRt = stubRuntime({
    prepare: { head: 'abcdef1', patch: '', files: [], summary: 'audit' },
    audit: { findings: [1, 2, 3, 4, 5, 6].map((n) => finding(`a.md:${n}`)) },
    'verify:F1-1': { real: true, reason: 'r', owner: 'auto' },
    'edit:F1-1': { ok: true, patch: '/out/F/change.patch', files: ['a.md'], summary: 'drop x', kind: 'reading' },
    'verify:F1-2': { real: false, reason: 'needed', owner: 'auto' },
    'verify:F1-3': { real: true, reason: 'r', owner: 'user', ownerReason: 'a command name' },
    'verify:F1-4': null,
    'verify:F1-5': { real: true, reason: 'r', owner: 'auto' },
    'verify:F1-6': { real: true, reason: 'r', owner: 'auto' },
    'edit:F1-6': { ok: true, patch: '/a b', files: ['a.md'], summary: 's' },
    edit: { ok: true, patch: '/out/F/change.patch', files: ['a.md'], summary: 'drop x', kind: 'behaviour' },
    'edit:F1-5': { ok: false, reason: 'no diff', patch: '', files: [], summary: '' },
  }, { ...ARGS, audit: ['.'] });
  const audited = (await load(auditRt.globals)).ret;
  eq('the audit returns the findings that hold, with kind and owner', [['F1-1', 'reading', 'auto'], ['F1-3', 'behaviour', 'user']],
    audited.findings.map((f) => [f.id, f.kind, f.owner]));
  eq('the audit names what is not real and what failed', [['F1-2'], ['F1-4', 'F1-5', 'F1-6']], [audited.notReal.map((f) => f.id), audited.failed.map((f) => f.id).sort()]);
  eq('the audit starts no task, run, grade or report', false, auditRt.calls.some((c) => /^(tasks|run|grade|report)/.test(c)));
  eq('a finding that is not real is not edited', false, auditRt.calls.includes('edit:F1-2'));
  const noAudit = stubRuntime({ prepare: { head: 'abcdef1', patch: '', files: [], summary: 'audit' }, audit: null }, { ...ARGS, audit: ['.'] });
  eq('an audit with no result is named as failed', ['A1'], (await load(noAudit.globals)).ret.failed.map((f) => f.id));

  // the picked findings, as the audit returned them
  const picked = { ...ARGS, head: audited.head, changes: audited.findings };
  const pickRt = stubRuntime({
    ...base,
    tasks: { tasks: [task('T1')] },
    grade: { failed: [], checks: [check('a', 1, 3)], evidence: 'e' },
  }, picked);
  eq('each picked finding is tested and sorted', { keep: 1, drop: 0, needsYou: 1 }, (await load(pickRt.globals)).ret.counts);
  eq('a test of picked findings audits and prepares nothing', false, pickRt.calls.some((c) => /^(prepare|audit|verify|edit)/.test(c)));
  eq('a picked finding gets one task', [true, 1], [pickRt.prompts['tasks:F1-1'].includes('Choose 1 task and'), h.normalizeArgs(picked).tasks]);
  const refuse = (extra) => Boolean(h.normalizeArgs({ ...picked, ...extra }).error);
  eq('an empty list of changes is refused', true, refuse({ changes: [] }));
  eq('audit and changes together are refused', true, refuse({ audit: ['.'] }));
  eq('changes without the audited commit are refused', true, refuse({ head: undefined }));
  eq('a change with another id is refused', true, refuse({ changes: [{ ...audited.findings[0], id: 'F1;rm' }] }));
  eq('a change with an unsafe patch path is refused', true, refuse({ changes: [{ ...audited.findings[0], patch: '/a b' }] }));
  eq('a finding given twice is refused', true, refuse({ changes: [audited.findings[0], audited.findings[0]] }));

  const badArgs = stubRuntime({}, { repo: 'x' });
  const badRet = await load(badArgs.globals);
  eq('bad args return an error and start no agent', [true, 0], [Boolean(badRet.ret.error), badArgs.calls.length]);

  console.log(`\nResults: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.log(`FAIL: ${err.stack}`); process.exit(1); });
