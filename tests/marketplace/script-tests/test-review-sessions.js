'use strict';
// test-review-sessions.js — tests for .claude/workflows/review-sessions.js.
//
// Coverage:
//   - args as a JSON string, and args that must stop the run before the first agent
//   - a list of picked sessions that the pick agent cut short stops the run
//   - which findings survive the verifier, which stand, and the outcome each one gets
//   - a run from the pick to the tracker, and one whose record was not pushed

const { eq, truthy, runSuite, workflow } = require('../../lib/workflow-harness');

const { run, runWithBadArgs } = workflow('.claude/workflows/review-sessions.js');

const LEGEND = {
  buckets: { pushback: 'p', errors: 'e', output_tokens: 'o', changed: 'c', random: 'r' },
  signals: 's',
  skill_versions: { 'x.y.z': 'a', 'dev@<name>': 'b', 'dev@main': 'c', unknown: 'd' },
  label_source: 'l',
};

const session = (id) => ({
  session_id: id, transcript: `/store/runs/r1/transcripts/${id}.jsonl`, bucket: 'random', skill_versions: { 'demo:skill': ['1.0.0'] },
  subagents: 0, pushback: 0, errors: 0, output_tokens: 1, context_files: ['AGENTS.md'],
});

const picksOf = (sessions, picked = sessions.length) => ({
  run_dir: '/store/runs/r1', picked, candidates: 5, already_reviewed: 0, large_transcripts: [], release: null, sessions, legend: LEGEND,
});

const finding = (artifact) => ({ artifact, version: '1.0.0', problem: 'p', quote: 'private words', fix: 'f' });
const judgment = { artifact: 'AGENTS.md', needed: 'yes', used: 'u', unused: '', missing: '', quote: 'q' };

async function errorOf(work) {
  try {
    await work();
  } catch (err) {
    return err.message;
  }
  return 'no error';
}

async function main() {
  const NO_SESSIONS = { pick: picksOf([]), record: { pushed: true, report: '' } };
  const empty = await run({ args: undefined, answers: NO_SESSIONS });
  const { judged, standingFindings, filedOutcomes } = empty.exports;

  // ── args ─────────────────────────────────────────────────────────────────────
  const pickPrompt = async (args) => (await run({ args, answers: NO_SESSIONS })).calls[0].prompt;
  const command = 'pick --per-bucket 3 --since-days 2 --host other';
  truthy('args: an object reaches the pick command', (await pickPrompt({ perBucket: 3, sinceDays: 2, host: 'other' })).includes(command));
  truthy('args: a JSON string reaches the pick command', (await pickPrompt('{"perBucket":3,"sinceDays":2,"host":"other"}')).includes(command));
  truthy('args: absent args take the defaults, on this machine', empty.calls[0].prompt.includes('pick --per-bucket 1 --since-days 7`'));
  eq('args: a string that is not JSON stops the run', 'args is not valid JSON: host=other', await errorOf(() => runWithBadArgs('host=other')));
  eq('args: the host of a JSON string is checked before it reaches a shell command', 'not an ssh host name: "a; b"',
    await errorOf(() => runWithBadArgs('{"host":"a; b"}')));

  // ── the relayed pick ─────────────────────────────────────────────────────────
  eq('pick: a list the agent cut short stops the run',
    'the pick printed 2 sessions and its agent returned 1: /store/runs/r1/picks.json holds the full list',
    await errorOf(() => run({ answers: { pick: picksOf([session('a')], 2) } })));
  eq('pick: a failed pick reports what the command printed', 'the pick failed: no review store',
    await errorOf(() => run({ answers: { pick: { ...picksOf([]), run_dir: '', error: 'no review store' } } })));

  // ── the decision functions ───────────────────────────────────────────────────
  eq('judged: a verdict belongs to the item of its number, and an item with no verdict counts as refuted',
    [{ id: 'a', refuted: true, reason: 'no quote' }, { id: 'b', refuted: false, reason: 'holds' }, { id: 'c', refuted: true, reason: 'the verifier gave no verdict' }],
    judged([{ id: 'a' }, { id: 'b' }, { id: 'c' }], [{ number: 2, refuted: false, reason: 'holds' }, { number: 1, refuted: true, reason: 'no quote' }]));

  eq('standingFindings: the findings not refuted, with their session and without the quote; an unfinished review has none',
    [{ session_id: 's1', artifact: 'b', version: '1.0.0', problem: 'p', fix: 'f' }],
    standingFindings([
      { session_id: 's1', findings: [{ ...finding('a'), refuted: true }, { ...finding('b'), refuted: false }] },
      { session_id: 's2', findings: null },
    ]));

  const standing = ['a', 'b', 'c'].map((artifact) => ({ session_id: 's1', artifact, version: '1.0.0', problem: 'p', fix: 'f' }));
  const answered = [{ number: 3, outcome: 'covered', issue: 'x-1', reason: 'same' }, { number: 1, outcome: 'invented', issue: 'x-2', reason: 'r' }];
  const outcomes = (answer) => filedOutcomes(standing, answer).map(({ artifact, outcome, issue, reason }) => [artifact, outcome, issue, reason]);
  eq('filedOutcomes: a finding with no known outcome is not filed',
    [['a', 'not filed', '', 'the filing agent gave no outcome'], ['b', 'not filed', '', 'the filing agent gave no outcome'], ['c', 'covered', 'x-1', 'same']],
    outcomes({ filed: answered }));
  eq('filedOutcomes: a finding with no outcome carries the error that stopped the filing',
    [['a', 'not filed', '', 'no taskmgr'], ['b', 'not filed', '', 'no taskmgr'], ['c', 'covered', 'x-1', 'same']],
    outcomes({ filed: answered, error: 'no taskmgr' }));

  // ── a whole run ──────────────────────────────────────────────────────────────
  const reviewAnswers = {
    pick: picksOf([session('s1'), session('s2')]),
    review: (prompt) => (prompt.includes('/s1.jsonl') ? { findings: [finding('a'), finding('b')], context: [judgment] } : { findings: [], context: [judgment] }),
    verify: (prompt) => (prompt.includes('/s1.jsonl') ? { verdicts: [{ number: 2, refuted: false, reason: 'holds' }], context_verdicts: [{ number: 1, refuted: false, reason: 'holds' }] } : null),
    file: { filed: [{ number: 1, outcome: 'filed', issue: 'x-3', reason: 'new' }] },
  };
  const done = await run({ answers: { ...reviewAnswers, record: { pushed: true, report: '' } } });
  eq('run: the finding the verifier confirmed is filed, the one with no verdict is not',
    [{ session_id: 's1', artifact: 'b', version: '1.0.0', outcome: 'filed', issue: 'x-3', reason: 'new' }], done.ret.filed);
  eq('run: a session whose verifier died has no findings list, so a later run reviews it again',
    [['s1', 2, 1], ['s2', null, 0]], done.ret.sessions.map((s) => [s.session_id, s.findings && s.findings.length, s.context.length]));
  truthy('run: the filing agent does not get the quote', !done.calls.find((c) => c.label === 'file').prompt.includes('private words'));

  const unpushed = await run({ answers: { ...reviewAnswers, record: { pushed: false, report: 'rejected' } } });
  eq('run: where the record was not pushed, no agent files, and the finding is reported as not filed',
    [false, [{ session_id: 's1', artifact: 'b', version: '1.0.0', outcome: 'not filed', issue: '', reason: 'the record of the run failed' }]],
    [unpushed.calls.some((c) => c.label === 'file'), unpushed.ret.filed]);
}

runSuite(main);
