'use strict';
// test-review-codebase.js — unit tests for the pure helpers in
// plugins/project-review/skills/project-review-codebase/workflows/review-codebase.js.
//
// review-codebase.js is a Workflow-tool script: it begins with `export const meta` (ESM
// syntax) and uses top-level `await`/`return`, so stock require()/import() cannot load it.
// We strip the lone `export ` keyword and run the body inside an async-function wrapper —
// the same shape the Workflow runtime uses. The script assigns module.exports before its
// orchestration block, so:
//   - load({ agent, ... })  → `agent` present → orchestration runs, its return captured,
//                             and the helpers are on .exports either way
//   - load()                → no `agent` global → the script throws (the loud-fail guard)
//
// Coverage:
//   - normalizeArgs parses a JSON-*string* args payload (the silent-wrong-repo regression)
//   - a missing repoRoot is rejected here rather than reaching the dimension prompts
//   - the level vocabulary shared with project-review-docs and test-tests
//   - dimensionSchema keeps one required core across all three dimensions
//   - the vocabulary file appears in the architecture procedure only when supplied
//   - missingDimensions detects a dimension agent that never came back
//   - the report schema carries the rules dimension and its optional verdict
//   - the bad-args bailout returns the diagnostic error object without spawning agents
//   - a broken runtime (no agent hook) fails loudly instead of no-op

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SCRIPT = path.resolve(
  __dirname,
  '../../../plugins/project-review/skills/project-review-codebase/workflows/review-codebase.js'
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

async function main() {
  // One load serves both the helper tests and the bailout assertions: `agent` is present
  // so the runtime guard passes, but args carry no repoRoot, so the orchestration bails
  // out before spawning anything.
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

  const { normalizeArgs, dimensionSchema, buildDimensions, dimensionPrompt, missingDimensions, scopeLine } = helpers;

  const required = { normalizeArgs, dimensionSchema, buildDimensions, dimensionPrompt, missingDimensions, scopeLine };
  const missingExport = Object.keys(required).filter((k) => typeof required[k] !== 'function');
  if (missingExport.length) {
    bad('review-codebase.js exposes its pure helpers', `missing or not a function: ${missingExport.join(', ')}`);
    console.log(`\nResults: ${pass} passed, ${fail} failed`);
    process.exit(1);
  }
  ok('review-codebase.js exposes its pure helpers');

  // ── normalizeArgs ────────────────────────────────────────────────────────────
  eq('normalizeArgs: parsed object passes through',
    {
      repoRoot: '/r', scope: 'the api layer', vocabFile: '/v.md', vocabFileRejected: '', rulesFile: '', rulesFileRejected: '', level: 'medium', ultra: false,
      reviewModel: 'opus', reviewEffort: 'medium', receivedKeys: ['repoRoot', 'scope', 'vocabFile'], error: null,
    },
    normalizeArgs({ repoRoot: '/r', scope: 'the api layer', vocabFile: '/v.md' }));

  // The depth vocabulary is shared with project-review-docs, and it used to be shared in
  // name only: low/medium/high ran identically here, so `low` cost the same as `high` and
  // the skill had to warn users about its own argument. `low` now means what it means
  // there — the reviewing agents drop to sonnet.
  const modelFor = (level) => normalizeArgs({ repoRoot: '/r', level }).reviewModel;
  eq('level: low reviews on sonnet, the cheap rung users expect', 'sonnet', modelFor('low'));
  for (const lvl of ['medium', 'high', 'ultra']) {
    eq(`level: ${lvl} reviews on opus`, 'opus', modelFor(lvl));
  }

  // The regression the seam exists for: args arriving as a JSON STRING must be parsed.
  // A naive `.repoRoot` read would be undefined, and the dimension prompts would ship the
  // literal "undefined" as the repo root — three agents reviewing the wrong tree.
  eq('normalizeArgs: JSON-string payload is parsed (wrong-repo regression guard)',
    '/parsed/root', normalizeArgs('{"repoRoot":"/parsed/root"}').repoRoot);

  eq('normalizeArgs: JSON-string payload carries the level',
    'ultra', normalizeArgs('{"repoRoot":"/r","level":"ultra"}').level);

  truthy('normalizeArgs: non-JSON string is rejected, not interpolated',
    normalizeArgs('not json at all').error);
  truthy('normalizeArgs: undefined is rejected', normalizeArgs(undefined).error);
  truthy('normalizeArgs: null is rejected', normalizeArgs(null).error);
  truthy('normalizeArgs: empty object is rejected', normalizeArgs({}).error);
  truthy('normalizeArgs: missing repoRoot names the missing arg',
    /repoRoot/.test(normalizeArgs({ scope: 'x' }).error || ''));
  eq('normalizeArgs: a valid config carries no error', null, normalizeArgs({ repoRoot: '/r' }).error);

  // An unsubstituted "<…>" placeholder from the SKILL.md args template is a non-empty
  // string, so a truthiness check passes it through and three opus agents review whatever
  // tree they land in — exactly what this validation exists to stop.
  truthy('normalizeArgs: an unsubstituted placeholder repoRoot is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: '<repo root, or the step-1 path>' }).error || ''));
  truthy('normalizeArgs: a relative repoRoot is rejected',
    /absolute path/.test(normalizeArgs({ repoRoot: 'some/dir' }).error || ''));

  // The old boolean contract must fail loudly rather than silently running at medium.
  truthy('normalizeArgs: the retired boolean `ultra` argument is rejected, not ignored',
    /level/.test(normalizeArgs({ repoRoot: '/r', ultra: true }).error || ''));
  truthy('normalizeArgs: even ultra:false is rejected rather than silently accepted',
    normalizeArgs({ repoRoot: '/r', ultra: false }).error);

  // A caller who misspells a key needs to see what actually arrived; an error naming only
  // the expected keys cannot show that.
  eq('normalizeArgs: the received keys are echoed for diagnosis',
    ['repoRoot', 'scopr'], normalizeArgs({ repoRoot: '<x>', scopr: 'typo' }).receivedKeys);

  // ── the shared level vocabulary ──────────────────────────────────────────────
  eq('level: defaults to medium', 'medium', normalizeArgs({ repoRoot: '/r' }).level);
  eq('level: an unknown token falls back to medium', 'medium',
    normalizeArgs({ repoRoot: '/r', level: 'turbo' }).level);
  eq('level: is case-insensitive', 'ultra', normalizeArgs({ repoRoot: '/r', level: 'ULTRA' }).level);
  for (const lvl of ['low', 'medium', 'high', 'ultra']) {
    eq(`level: ${lvl} is accepted`, lvl, normalizeArgs({ repoRoot: '/r', level: lvl }).level);
  }
  // Only ultra changes what this workflow does — the other rungs share one code path.
  eq('level: only ultra sets the refutation flag',
    [false, false, false, true],
    ['low', 'medium', 'high', 'ultra'].map((l) => normalizeArgs({ repoRoot: '/r', level: l }).ultra));

  // ── dimensionSchema ──────────────────────────────────────────────────────────
  const base = dimensionSchema();
  eq('dimensionSchema: core required fields', ['dimension', 'verdict', 'findings'], base.required);
  truthy('dimensionSchema: findings carry evidence and why_it_matters',
    base.properties.findings.items.required.includes('evidence') &&
    base.properties.findings.items.required.includes('why_it_matters'));
  const withTree = dimensionSchema({ tree_mermaid: { type: 'string' } });
  truthy('dimensionSchema: an extra property is merged in', !!withTree.properties.tree_mermaid);
  eq('dimensionSchema: an extra property does not change the required core',
    base.required, withTree.required);

  // vocabFile carries the identical trap: architectureProcedure branches on truthiness, so
  // a placeholder would reach the agent as a read instruction pointing at nothing.
  eq('normalizeArgs: a placeholder vocabFile is dropped',
    '', normalizeArgs({ repoRoot: '/r', vocabFile: '<SKILL_DIR>/references/design-vocabulary.md' }).vocabFile);
  eq('normalizeArgs: the dropped vocabFile is reported back',
    '<SKILL_DIR>/references/design-vocabulary.md',
    normalizeArgs({ repoRoot: '/r', vocabFile: '<SKILL_DIR>/references/design-vocabulary.md' }).vocabFileRejected);
  truthy('buildDimensions: a dropped vocabFile leaves no dangling read instruction',
    !/design vocabulary at/.test(
      buildDimensions(normalizeArgs({ repoRoot: '/r', vocabFile: '<SKILL_DIR>/v.md' }).vocabFile)
        .find((d) => d.key === 'architecture').procedure));

  // A rulesFile that is not absolute is an unsubstituted "<SKILL_DIR>/…" placeholder. It
  // must drop the dimension, not build one whose prompt points an agent at nothing, and it
  // must be distinguishable from an absent argument so the run can say what it dropped.
  eq('normalizeArgs: an absolute rulesFile is kept',
    '/rules.md', normalizeArgs({ repoRoot: '/r', rulesFile: '/rules.md' }).rulesFile);
  eq('normalizeArgs: a placeholder rulesFile is dropped',
    '', normalizeArgs({ repoRoot: '/r', rulesFile: '<SKILL_DIR>/../../references/rules-conformance.md' }).rulesFile);
  eq('normalizeArgs: the dropped value is reported back',
    '<SKILL_DIR>/../../references/rules-conformance.md',
    normalizeArgs({ repoRoot: '/r', rulesFile: '<SKILL_DIR>/../../references/rules-conformance.md' }).rulesFileRejected);
  eq('normalizeArgs: an absent rulesFile is not reported as rejected',
    '', normalizeArgs({ repoRoot: '/r' }).rulesFileRejected);

  // ── buildDimensions / dimensionPrompt ────────────────────────────────────────
  const dims = buildDimensions('');
  eq('buildDimensions: three dimensions without a rules procedure file',
    ['consistency', 'structure', 'architecture'], dims.map((d) => d.key));

  // The rules procedure is the ONE dimension whose text lives outside this workflow —
  // references/rules-conformance.md is shared verbatim with project-review-change. Without
  // the path there is no procedure at all, so the dimension must drop rather than run on a
  // prompt that tells an agent to read "undefined".
  eq('buildDimensions: rulesFile appends the rules dimension last',
    ['consistency', 'structure', 'architecture', 'rules'],
    buildDimensions('', '/rules.md').map((d) => d.key));

  const rules = buildDimensions('', '/rules.md').find((d) => d.key === 'rules').procedure;
  truthy('buildDimensions: the rules procedure cites the shared file',
    rules.includes('/rules.md'));
  // Both adjustments exist because the shared procedure is written for a CHANGE. Lose
  // either one and the dimension silently reviews the tree as though it were a diff.
  truthy('buildDimensions: unfinished duties are re-scoped to standing ones',
    /UNFINISHED DUTIES BECOME STANDING ONES/.test(rules));
  truthy('buildDimensions: the routed one-line items are dropped tree-wide',
    /REPORT VIOLATIONS ONLY/.test(rules));
  // The rules agent returns no settled-or-open tag, and the stage that tags never reads the
  // shared procedure: the mark is how "a subject against a record is the user's call" gets there.
  truthy('buildDimensions: over the tree every decision record bears, and a finding against one is marked',
    /EVERY DECISION RECORD BEARS/.test(rules) && rules.includes('"AGAINST A DECISION RECORD"'));

  const arch = (v) => buildDimensions(v).find((d) => d.key === 'architecture').procedure;
  truthy('buildDimensions: the vocabulary file is cited when supplied',
    arch('/design-vocabulary.md').includes('/design-vocabulary.md'));
  truthy('buildDimensions: no dangling vocabulary sentence when it is absent',
    !/design vocabulary at/.test(arch('')));

  // The churn weighting is a prompt invariant. Without it the architecture agent walks the
  // tree evenly and proposes deepenings in code nobody edits; without the blank-line filter
  // its ranking is topped by git log's empty separator lines. The findings exemption is this
  // repo's departure from the upstream YAGNI filter and has to survive an edit to the block.
  truthy('buildDimensions: architecture weights its walk by churn',
    /WEIGHT YOUR ATTENTION BY CHURN/.test(arch('')));
  truthy('buildDimensions: the churn ranking drops the blank separator lines',
    arch('').includes("grep -v '^$'"));
  truthy('buildDimensions: findings stay exempt from the churn weighting',
    /FINDINGS are exempt/.test(arch('')));

  const cfg = { repoRoot: '/repo', scope: '' };
  const structurePrompt = dimensionPrompt(dims.find((d) => d.key === 'structure'), cfg);
  truthy('dimensionPrompt: carries the repo root', structurePrompt.includes('Repo root: /repo'));
  truthy('dimensionPrompt: structure is asked for tree_mermaid',
    structurePrompt.includes('Also return tree_mermaid'));
  truthy('dimensionPrompt: consistency is not asked for tree_mermaid',
    !dimensionPrompt(dims[0], cfg).includes('Also return tree_mermaid'));
  truthy('dimensionPrompt: architecture is asked for candidates',
    dimensionPrompt(dims[2], cfg).includes('Also return candidates'));

  // The procedures mark each diagram node with these names, and the report's Layout
  // legend describes the structure marks. A rename must reach both.
  const marks = ['misplaced', 'dead', 'god', 'leak', 'deep'];
  const allProcedures = dims.map((d) => d.procedure).join('\n');
  const missingMarks = marks.filter((m) => !allProcedures.includes(`classDef ${m} `));
  eq('dimension procedures: the Mermaid mark vocabulary is intact', [], missingMarks);

  // ── scopeLine ────────────────────────────────────────────────────────────────
  truthy('scopeLine: an empty scope means the whole tree',
    scopeLine('').includes('the whole codebase'));
  truthy('scopeLine: a supplied scope is quoted back and confines the findings',
    scopeLine('the api layer').includes('the api layer') && scopeLine('the api layer').includes('Confine'));

  // ── missingDimensions ────────────────────────────────────────────────────────
  const keys = ['consistency', 'structure', 'architecture'];
  eq('missingDimensions: none missing when all three returned', [],
    missingDimensions([{ dimension: 'consistency' }, { dimension: 'structure' }, { dimension: 'architecture' }], keys));
  eq('missingDimensions: names the dimension that died', ['structure'],
    missingDimensions([{ dimension: 'consistency' }, { dimension: 'architecture' }], keys));
  eq('missingDimensions: a null result counts as missing', keys, missingDimensions([null], keys));
  eq('missingDimensions: no reviews at all means all missing', keys, missingDimensions([], keys));

  // ── bad-args bailout (orchestration) ─────────────────────────────────────────
  truthy('bailout: bad args return the diagnostic error object',
    ret && typeof ret.error === 'string' && /repoRoot/.test(ret.error),
    `got ${JSON.stringify(ret)}`);
  eq('bailout: the error object echoes the received args type', 'string', ret && ret.got && ret.got.type);
  if (!agentCalled) ok('bailout: no agent spawned on the bad-args path');
  else bad('bailout: no agent spawned on the bad-args path');

  // ── orchestration ────────────────────────────────────────────────────────────
  // Drive the FULL review → (ultra) refute → synthesis pipeline through stubbed hooks.
  // The helper assertions above all reach their functions directly, so without this the
  // orchestration block — the code the seam was added for — would never execute: a
  // variable dropped from its destructure throws a ReferenceError only on the first
  // agent call, and every assertion above would still pass.
  const runReview = async (level, over = {}) => {
    const labels = [];
    const reviewEfforts = [];
    const prompts = [];
    const synthesis = {};
    const agent = async (prompt, opts = {}) => {
      labels.push(opts.label);
      if (opts.label.startsWith('review:')) reviewEfforts.push(opts.effort);
      prompts.push(prompt);
      if (opts.label === 'synthesis') Object.assign(synthesis, { prompt, schema: opts.schema });
      if (opts.label.startsWith('review:')) {
        return {
          dimension: opts.label.split(':')[1],
          verdict: 'minor issues',
          findings: over.findings || [{
            severity: 'major', location: 'a.js:1', observation: 'o',
            evidence: 'e', why_it_matters: 'w', recommended_action: 'r',
          }],
        };
      }
      if (opts.label.startsWith('verify:')) {
        return over.verify ? over.verify(prompt) : { refuted: false, reason: '' };
      }
      return {
        verdict: 'minor issues', headline: 'h', findings: [],
        recommended_actions: [], report_markdown: '# report',
      };
    };
    const { ret } = await load({
      agent,
      args: {
        repoRoot: '/repo', scope: 'the api layer', vocabFile: '/v.md', level,
        ...(over.rulesFile ? { rulesFile: over.rulesFile } : {}),
      },
      log: () => {},
      phase: () => {},
      parallel: async (thunks) => Promise.all(thunks.map((t) => t())),
      pipeline: async (items, ...stages) => Promise.all(items.map(async (item, i) => {
        let v = item;
        for (const s of stages) v = await s(v, item, i);
        return v;
      })),
    });
    return { ret, labels, reviewEfforts, prompts, synthesis };
  };

  const deep = await runReview('ultra');
  eq('orchestration: one review agent per dimension',
    ['review:consistency', 'review:structure', 'review:architecture'],
    deep.labels.filter((l) => l.startsWith('review:')));
  eq('orchestration: ultra refutes every finding', 3, deep.labels.filter((l) => l.startsWith('verify:')).length);
  eq('orchestration: the report is returned', '# report', deep.ret && deep.ret.report && deep.ret.report.report_markdown);
  eq('orchestration: the raw dimension results are carried out', 3, deep.ret && deep.ret.raw.dimensions.length);
  eq('orchestration: the level is echoed back', 'ultra', deep.ret && deep.ret.level);
  // The regression that motivates driving the pipeline at all: repoRoot and scope reach
  // the dimension prompts. A ReferenceError here is invisible to every helper assertion.
  truthy('orchestration: the repo root reaches the dimension prompts',
    deep.prompts.some((p) => p.includes('Repo root: /repo')));
  truthy('orchestration: the scope reaches the dimension prompts',
    deep.prompts.some((p) => p.includes('the api layer')));

  // medium and high review on the same model; the effort is all that tells them apart.
  const mediumRun = await runReview('medium');
  const highRun = await runReview('high');
  eq('orchestration: medium dimension agents run at medium effort',
    ['medium', 'medium', 'medium'], mediumRun.reviewEfforts);
  eq('orchestration: high dimension agents run at high effort',
    ['high', 'high', 'high'], highRun.reviewEfforts);

  const badRules = await runReview('medium', { rulesFile: '<SKILL_DIR>/rules.md' });
  eq('orchestration: a placeholder rulesFile spawns no rules agent',
    ['review:consistency', 'review:structure', 'review:architecture'],
    badRules.labels.filter((l) => l.startsWith('review:')));

  const withRules = await runReview('medium', { rulesFile: '/rules.md' });
  eq('orchestration: rulesFile adds a fourth review agent',
    ['review:consistency', 'review:structure', 'review:architecture', 'review:rules'],
    withRules.labels.filter((l) => l.startsWith('review:')));
  truthy('orchestration: the rules agent is pointed at the shared procedure file',
    withRules.prompts.some((p) => p.includes('Dimension: RULES') && p.includes('/rules.md')));

  // The report schema must be able to carry what the rules dimension found. Without the
  // enum value the synthesis agent files each rules finding under another dimension, and
  // without the property the rules verdict has no field. The property stays optional,
  // because a run without a rulesFile has no rules dimension to give a verdict to.
  const reportSchema = (withRules.synthesis.schema || { properties: {} }).properties;
  const verdicts = reportSchema.dimension_verdicts || { properties: {}, required: [] };
  truthy('report schema: a finding can carry the rules dimension',
    reportSchema.findings.items.properties.dimension.enum.includes('rules'));
  eq('report schema: the rules verdict takes the same labels as the other dimensions',
    verdicts.properties.consistency, verdicts.properties.rules);
  eq('report schema: the rules verdict is optional',
    ['consistency', 'structure', 'architecture'], verdicts.required);
  truthy('synthesis: a run with the rules dimension is told to set its verdict',
    /dimension_verdicts\.rules/.test(withRules.synthesis.prompt || ''));
  truthy('synthesis: a run without the rules dimension is not asked for its verdict',
    deep.synthesis.prompt && !/dimension_verdicts\.rules/.test(deep.synthesis.prompt));
  // The session behind the enum value had no finding tagged rules. The dedupe step owns
  // the tag, so the rule sits there, where it cannot contradict the tag of a merged finding.
  truthy('synthesis: a finding that one dimension reported keeps that dimension',
    /only one dimension reported keeps that dimension/.test(withRules.synthesis.prompt || ''));
  truthy('synthesis: an action on a finding against a decision record is open',
    /OPEN acts on a finding marked "AGAINST A DECISION RECORD"/.test(withRules.synthesis.prompt || ''));

  // ── the ultra refutation filter ──────────────────────────────────────────────
  // The kept list IS the ultra rung's product: users pay for the extra pass to get findings
  // that survived an attempt to disprove them. A mutation audit inverted the filter — keep
  // what was refuted, drop what survived — and this suite stayed green, because it counted
  // verify: labels and dimension totals and never once looked at which findings came back.
  // The stub also had every verdict come back refuted:false, so the two lists could not be
  // told apart even in principle.
  const mixed = await runReview('ultra', {
    findings: [
      { severity: 'major', location: 'a.js:1', observation: 'survives-refutation',
        evidence: 'e', why_it_matters: 'w', recommended_action: 'r' },
      { severity: 'minor', location: 'b.js:2', observation: 'is-refuted',
        evidence: 'e', why_it_matters: 'w', recommended_action: 'r' },
    ],
    // The verifier prompt carries `Claim: <observation>`, so the stub can refute one and
    // clear the other — which is what makes the two lists distinguishable.
    verify: (prompt) => (/is-refuted/.test(prompt)
      ? { refuted: true, reason: 'the cited evidence does not hold up' }
      : { refuted: false, reason: '' }),
  });
  const dim = (mixed.ret && mixed.ret.raw && mixed.ret.raw.dimensions[0]) || {};
  eq('ultra: only the findings that survived refutation are reported',
    ['survives-refutation'], (dim.findings || []).map((f) => f.observation));
  // Both halves must be asserted. Checking only the kept list still passes when the filter
  // is inverted AND the refuted list happens to be empty; checking only the refuted list
  // says nothing about what reached the report.
  eq('ultra: a refuted finding moves to the refuted list rather than vanishing',
    ['is-refuted'], (dim.refuted || []).map((r) => r.observation));
  eq('ultra: the refuted entry carries the verifier reason',
    'the cited evidence does not hold up', ((dim.refuted || [])[0] || {}).reason);

  const noVerdict = await runReview('ultra', {
    findings: ['verifier-null', 'verifier-throws', 'verifier-clears'].map((observation) => ({
      severity: 'major', location: 'a.js:1', observation, evidence: 'e', why_it_matters: 'w', recommended_action: 'r' })),
    verify: (prompt) => {
      if (/verifier-null/.test(prompt)) return null;
      if (/verifier-throws/.test(prompt)) throw new Error('verifier died');
      return { refuted: false, reason: '' };
    },
  });
  eq('ultra: a finding whose verifier gave no verdict stays, marked unverified',
    [['verifier-null', true], ['verifier-throws', true], ['verifier-clears', undefined]],
    noVerdict.ret.raw.dimensions[0].findings.map((f) => [f.observation, f.unverified]));

  const shallow = await runReview('high');
  eq('orchestration: below ultra nothing is refuted', 0, shallow.labels.filter((l) => l.startsWith('verify:')).length);
  eq('orchestration: below ultra the review still reports', '# report',
    shallow.ret && shallow.ret.report && shallow.ret.report.report_markdown);

  // Every dimension agent dying is distinct from a bad-args failure and must say so.
  const { ret: allDead } = await load({
    agent: async () => null,
    args: { repoRoot: '/repo' },
    log: () => {},
    phase: () => {},
    parallel: async (thunks) => Promise.all(thunks.map((t) => t())),
    pipeline: async (items, ...stages) => Promise.all(items.map(async (item, i) => {
      let v = item;
      for (const s of stages) v = await s(v, item, i);
      return v;
    })),
  });
  truthy('orchestration: no dimension completing returns its own error',
    allDead && /no dimension review completed/.test(allDead.error || ''), `got ${JSON.stringify(allDead)}`);

  // ── broken-runtime guard ─────────────────────────────────────────────────────
  // No `agent` hook → the script must throw, not silently return undefined (which the
  // harness would record as a successful no-op).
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
