'use strict';
// test-triage.js — unit tests for plugins/project-auto-work/references/triage.js.
//
// Drives the orchestration against the fake Workflow runtime, so no agent is spawned.
//
// Coverage:
//   - normalizeArgs rejects relative paths, an unknown tool, and fixes for test-app
//   - each fix agent's prompt names its own item and worktree, the proving check and the
//     never-merge rule
//   - both proving runs go through the guard, and the fix prompt names no bare run
//   - a fix agent works in a detached worktree and pushes to origin, so no local branch is left
//   - a failed fix gets a body written with its reason; a PR gets none
//   - a dead fix agent is recorded as failed, not dropped
//   - the match agent runs before the bodies; a match to a known earlier item replaces the
//     item's body, and a dead match agent files every item
//   - a broken runtime (no agent hook) fails loudly

const { eq, truthy, runSuite, workflow } = require('../../lib/workflow-harness');

const { run, runWithBadArgs, assertMissingAgentHookThrows } = workflow(
  'plugins/project-auto-work/references/triage.js'
);

const GOOD = { repoRoot: '/repo', scratchDir: '/tmp/s', planDir: '/tmp/s/triage', guard: '/g/bounded-run.py', runLog: '/tmp/s/runs.jsonl', tool: 'test-tests', fixes: [1, 2, 3], bodies: [4] };

runSuite(async () => {
  const { exports: h } = await runWithBadArgs();
  eq('valid args', null, h.normalizeArgs(GOOD).error);
  eq('string args parsed', [1, 2, 3], h.normalizeArgs(JSON.stringify(GOOD)).fixes);
  truthy('relative planDir rejected', /planDir must be an absolute path/.test(h.normalizeArgs({ ...GOOD, planDir: '<plan>' }).error));
  truthy('missing guard rejected', /guard must be an absolute path/.test(h.normalizeArgs({ ...GOOD, guard: undefined }).error));
  truthy('placeholder run log rejected', /runLog must be an absolute path/.test(h.normalizeArgs({ ...GOOD, runLog: '<scratch>/runs.jsonl' }).error));
  truthy('unknown tool rejected', /tool must be/.test(h.normalizeArgs({ ...GOOD, tool: 'x' }).error));
  truthy('test-app fixes rejected', /never fixed unattended/.test(h.normalizeArgs({ ...GOOD, tool: 'test-app' }).error));
  eq('non-integer item numbers dropped', [2], h.normalizeArgs({ ...GOOD, fixes: [0, 'x', 2] }).fixes);

  const cfg = h.normalizeArgs(GOOD);
  const fix = h.fixPrompt(cfg, 2);
  truthy('fix prompt names its item', fix.includes('/tmp/s/triage/item-2.json'));
  truthy('fix prompt names its worktree', fix.includes('/tmp/s/fix-2'));
  truthy('fix prompt demands the mutant fail the suite', /it MUST fail/.test(fix));
  // A run of mutated code or of a new test can loop and take all memory of the machine.
  const guardedRun = (label) => `Run \`python3 "/g/bounded-run.py" run --log /tmp/s/runs.jsonl --label fix-2-${label} --time <s> --memory <n>M -- bash -c '<test_cmd>'\``;
  truthy('fix prompt runs the mutant through the guard', fix.includes(`${guardedRun('mutant')}: it MUST fail (verdict failed)`));
  truthy('fix prompt runs the clean tree through the guard', fix.includes(`${guardedRun('clean')}: it MUST pass (verdict ok)`));
  truthy('fix prompt names no bare run', !/Run test_cmd|timeout \d+/.test(fix) && (fix.match(/\bRun `/g) || []).length === 2);
  truthy('fix prompt sizes the limits from the measured run and its memory share',
    fix.includes('python3 "/g/bounded-run.py" limits --wall <context.wall_s> --peak-mb <context.peak_mb> --share-mb <context.share_mb>'));
  truthy('fixes that run side by side share the memory',
    h.fixPrompt(h.normalizeArgs({ ...GOOD, serial: false }), 2).includes('--peak-mb <context.peak_mb> --share-mb <context.share_mb divided by 3, rounded down>'));
  truthy('fix prompt fails the step where the guard ended a run or cannot set limits',
    /timeout and oom mean the guard ended the run at a limit, which fails this step/.test(fix) && /no verdict line and no end record started nothing, which fails this step/.test(fix));
  truthy('fix prompt reads a run the shell tool moved to the background from the run log',
    /wait for the end record of that label in \/tmp\/s\/runs\.jsonl/.test(fix) && /Each label runs once/.test(fix));
  truthy('fix prompt forbids merging', /Never merge the PR/.test(fix));
  truthy('fix prompt forbids skipping tests', /never skip, disable, quarantine/.test(fix));
  truthy('fix prompt counts a new file in the size limit', fix.includes('git diff --cached --numstat'));
  truthy('fix prompt applies a mutant that is not a patch by hand', /else make the same edit by hand/.test(fix));
  truthy('fix prompt commits only the test file', /Commit only your test file/.test(fix));
  eq('serial unless the args say otherwise', [true, false],
    [h.normalizeArgs(GOOD).serial, h.normalizeArgs({ ...GOOD, serial: false }).serial]);
  truthy('fix prompt writes the dedup line', fix.includes('dedup-key: <the item'));
  truthy('fix prompt makes no local branch',
    fix.includes('worktree add --detach /tmp/s/fix-2') && fix.includes('git push origin HEAD:refs/heads/<branch>') && !/ -b <branch>| -u origin/.test(fix));
  truthy('body prompt carries the failure', h.bodyPrompt(cfg, 3, 'mutant still survives').includes('mutant still survives'));
  const body = h.bodyPrompt(cfg, 3);
  truthy('body prompt asks for no dedup line', !body.includes('dedup-key'));
  truthy('body prompt keeps tool metadata out of the body', /body holds only the four headings, in prose a reader outside the audit understands.*Tool metadata stays out of it: no dedup key, no repro flag/.test(body));
  truthy('body prompt has no doc headings', !body.includes('## Options') && !body.includes('## Recommendation'));
  truthy('body prompt has a design task say where the decision is recorded', /tier-3 item.*where the decision is recorded/.test(body));
  truthy('body prompt sets an injected-fault failure against the unchanged code',
    /seen only under the injected fault at the named site, and what the unchanged code does, with the command for each/.test(body));
  truthy('body prompt has an injected-fault finding name the close reason that stops refiling',
    /closes with a reason that starts "Not a real failure"/.test(body));

  const { ret, calls } = await run({ args: GOOD, answers: {
    'fix:1': { status: 'pr', url: 'https://pr/1', branch: 'b' },
    'fix:2': { status: 'failed', reason: 'mutant still survives' },
    'fix:3': null,
    body: { title: 't' },
  } });
  const labels = calls.map((c) => c.label);
  eq('fix outcomes', [
    { n: 1, status: 'pr', url: 'https://pr/1', branch: 'b' },
    { n: 2, status: 'failed', reason: 'mutant still survives' },
    { n: 3, status: 'failed', reason: 'the fix agent returned nothing' },
  ], ret.fixes);
  eq('bodies for the item to file and each failed fix', [4, 2, 3], ret.bodies.map((b) => b.n));
  const { ret: noBody } = await run({ args: { ...GOOD, fixes: [1], filed: [1], bodies: [] },
    answers: { fix: { status: 'failed', reason: 'red' }, body: { title: 't' } } });
  eq('no body for a failed fix of an already filed item', [], noBody.bodies);
  truthy('serial fixes run in order', labels.filter((l) => l.startsWith('fix:')).join() === 'fix:1,fix:2,fix:3');
  truthy('no body for the fix that opened a PR', !labels.includes('body:1'));

  const matchArgs = { ...GOOD, fixes: [], bodies: [4, 5, 6], match: [4, 5, 6], design: [6], earlier: { 't-a': false, 't-d': true } };
  const mcfg = h.normalizeArgs(matchArgs);
  const mp = h.matchPrompt(mcfg);
  truthy('match prompt names each new item and the earlier list',
    ['/tmp/s/triage/item-4.json', '/tmp/s/triage/item-6.json', '/tmp/s/triage/earlier.json'].every((p) => mp.includes(p)));
  truthy('match prompt keeps a design item apart from its finding', /a design question and the fix of the finding it names are two items/.test(mp));
  truthy('match prompt prefers a copy to a wrong match', /not sure, it is not a match/.test(mp));
  eq('a pair needs the same design side', [{ n: 6, id: 't-d' }],
    h.acceptMatches(mcfg, { matches: [{ n: 4, id: 't-d' }, { n: 6, id: 't-d' }, { n: 5, id: 't-x' }] })
      .filter((m) => m.n !== 4));
  eq('an earlier id two items claim matches neither', [],
    h.acceptMatches(mcfg, { matches: [{ n: 4, id: 't-a' }, { n: 5, id: 't-a' }] }));
  eq('an item not sent to the agent is never paired', [],
    h.acceptMatches(mcfg, { matches: [{ n: 9, id: 't-a' }] }));
  const { ret: matched, calls: matchCalls } = await run({ args: matchArgs, answers: {
    match: { matches: [{ n: 4, id: 't-a' }, { n: 5, id: 't-unknown' }] },
    body: { title: 't' },
  } });
  eq('a match to a known earlier item replaces its body', [{ n: 4, id: 't-a' }], matched.matches);
  eq('bodies for the items not matched', [5, 6], matched.bodies.map((b) => b.n));
  truthy('the match runs before any body', matchCalls[0].label === 'match');
  const { ret: deadMatch } = await run({ args: matchArgs, answers: { match: null, body: { title: 't' } } });
  eq('a dead match agent files every item', [4, 5, 6], deadMatch.bodies.map((b) => b.n));
  const { ret: thrown } = await run({ args: matchArgs, answers: { match: new Error('budget spent'), body: { title: 't' } } });
  eq('a match agent that throws files every item', [4, 5, 6], thrown.bodies.map((b) => b.n));
  const { ret: none, calls: noMatchCalls } = await run({ args: { ...matchArgs, match: [], earlier: {} }, answers: { body: { title: 't' } } });
  truthy('no match agent where the plan sends no item', !noMatchCalls.some((c) => c.label === 'match') && none.bodies.length === 3);

  await assertMissingAgentHookThrows();
});
