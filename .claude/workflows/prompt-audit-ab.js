export const meta = {
  name: 'prompt-audit-ab',
  description: "Run Claude Code's prompt audit on the given paths, A/B-test each finding that holds, and sort the findings into applied, dropped and needs-you",
  whenToUse: "To act on a prompt audit of this marketplace's plugins with run evidence instead of judgement. args: {paths, reports, runs, jobs, model, out}; paths are repo paths such as plugins/x/skills/y; reports is a directory of earlier audit reports to read instead of a new audit; runs per arm is 3 by default and at least 2, since a check counts as better or worse only by a difference of 2 runs; jobs is the test cases that run at once, each with all its 2 x runs sessions at once. Paid: 2 x runs sessions per finding that holds, plus the audit and about five agents per finding.",
  phases: [
    { title: 'Prepare', detail: 'the output directory and a copy of HEAD as the old arm' },
    { title: 'Audit', detail: 'one audit per path, or one reader per earlier report' },
    { title: 'Verify', detail: 'one skeptic per finding' },
    { title: 'Edit', detail: 'the new arm: a copy of HEAD with the one edit' },
    { title: 'Design', detail: 'a test case: fixture, stubs, prompts, checks' },
    { title: 'Run', detail: 'scripts/ab-run.sh, a few cases at a time' },
    { title: 'Grade', detail: 'blind answers per run, then the tally' },
    { title: 'Report', detail: 'the combined patch and the report' },
  ],
}

const DEFAULTS = { runs: 3, jobs: 2, model: 'claude-opus-5-5' }

function normalizeArgs(raw) {
  let a = raw
  if (typeof a === 'string') {
    try { a = JSON.parse(a) } catch { return { error: `args is not JSON: ${a}` } }
  }
  a = a || {}
  const paths = Array.isArray(a.paths) ? a.paths : []
  if (!a.reports && !paths.length) return { error: 'give paths (repo paths to audit) or reports (a directory of earlier audit reports)' }
  const bad = paths.find(p => typeof p !== 'string' || !p || p.startsWith('/') || p.split('/').includes('..'))
  if (bad !== undefined) return { error: `not a repo path: ${JSON.stringify(bad)}` }
  // These go into shell commands in the agents' prompts.
  if (a.model !== undefined && !/^[A-Za-z0-9._:[\]-]+$/.test(a.model)) return { error: `not a model id: ${JSON.stringify(a.model)}` }
  for (const key of ['out', 'reports']) {
    if (a[key] !== undefined && a[key] !== null && !/^[A-Za-z0-9._/+@:-]+$/.test(a[key])) return { error: `${key} must be a path without spaces or shell characters: ${JSON.stringify(a[key])}` }
  }
  const out = { paths, reports: a.reports || null, out: a.out || null, model: a.model || DEFAULTS.model }
  for (const [key, least] of [['runs', MARGIN], ['jobs', 1]]) {
    const value = a[key] === undefined ? DEFAULTS[key] : Number(a[key])
    if (!Number.isInteger(value) || value < least || value > 20) return { error: `${key} must be an integer from ${least} to 20: ${a[key]}` }
    out[key] = value
  }
  return out
}

// The decision rule. A check counts the runs of each arm whose answer is the good one.
// worse: the new text gave the good answer in at least MARGIN fewer runs; better: in at
// least MARGIN more. A smaller difference is no change: one run can differ by chance.
const MARGIN = 2

function decide({ verify, tally, runs, checks }) {
  if (!tally) return { outcome: 'needs-you', reason: 'the test did not finish' }
  if (tally.error) return { outcome: 'needs-you', reason: `the grade failed: ${tally.error}` }
  if (tally.failed && tally.failed.length) return { outcome: 'needs-you', reason: `runs that failed: ${tally.failed.join(', ')}` }
  if (!tally.checks || !tally.checks.length || tally.checks.length < checks) return { outcome: 'needs-you', reason: `the grade has ${tally.checks ? tally.checks.length : 0} of the ${checks} checks` }
  const short = tally.checks.find(c => c.oldAnswered < runs || c.newAnswered < runs)
  if (short) return { outcome: 'needs-you', reason: `the grader could not answer "${short.question}" for every run` }
  const better = tally.checks.filter(c => c.newGood - c.oldGood >= MARGIN)
  const worse = tally.checks.filter(c => c.oldGood - c.newGood >= MARGIN)
  if (verify.owner === 'user') return { outcome: 'needs-you', reason: verify.ownerReason, better, worse }
  if (better.length && worse.length) return { outcome: 'needs-you', reason: 'better on one check, worse on another', better, worse }
  if (worse.length) return { outcome: 'dropped', reason: 'worse with the new text', better, worse }
  return { outcome: 'applied', reason: better.length ? 'better with the new text' : 'no change in behaviour seen', better, worse }
}

function scoreLine(tally) {
  return tally.checks.map(c => `${c.id}: old ${c.oldGood}/${c.oldAnswered}, new ${c.newGood}/${c.newAnswered}`).join('; ')
}

function limiter(n) {
  let active = 0
  const queue = []
  const next = () => {
    if (active >= n || !queue.length) return
    active++
    const { fn, resolve, reject } = queue.shift()
    Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next() })
  }
  return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next() })
}

const PREPARE = {
  type: 'object',
  properties: {
    error: { type: 'string', description: 'why the run cannot start; absent where it can' },
    repoRoot: { type: 'string' },
    head: { type: 'string' },
    out: { type: 'string' },
    base: { type: 'string' },
    isWorktree: { type: 'boolean' },
    reportFiles: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, target: { type: 'string' } }, required: ['file', 'target'] } },
  },
  required: ['repoRoot', 'head', 'out', 'base', 'isWorktree', 'reportFiles'],
}

const FINDINGS = {
  type: 'object',
  properties: {
    error: { type: 'string', description: 'why there is no audit result: the audit failed, or the report is empty or no audit report; absent where there is one' },
    historyUsed: { type: 'boolean', description: 'whether the audit dated lines with git history' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'file:line' },
          evidence: { type: 'string' },
          pattern: { type: 'string' },
          why: { type: 'string' },
          confidence: { type: 'string', enum: ['High', 'Medium', 'Low'] },
          action: { type: 'string' },
          change: { type: 'string', description: 'the edit the audit proposes: its diff hunk or replacement text; empty where it proposes none' },
        },
        required: ['location', 'evidence', 'pattern', 'why', 'confidence', 'action', 'change'],
      },
    },
  },
  required: ['historyUsed', 'findings'],
}

const VERIFY = {
  type: 'object',
  properties: {
    real: { type: 'boolean' },
    reason: { type: 'string' },
    testable: { type: 'boolean', description: 'whether a run of an agent can show a difference the edit makes' },
    owner: { type: 'string', enum: ['auto', 'user'] },
    ownerReason: { type: 'string', description: 'for owner user: the decided design, name or interface the edit changes' },
  },
  required: ['real', 'reason', 'testable', 'owner'],
}

const EDIT = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    reason: { type: 'string', description: 'why there is no edit, where ok is false' },
    tree: { type: 'string' },
    diff: { type: 'string', description: 'the path of edit.diff' },
    summary: { type: 'string', description: 'the edit in one line' },
  },
  required: ['ok', 'tree', 'diff', 'summary'],
}

const DESIGN = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    reason: { type: 'string' },
    caseDir: { type: 'string' },
    checks: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, question: { type: 'string' }, good: { type: 'string', enum: ['yes', 'no'] } }, required: ['id', 'question', 'good'] } },
  },
  required: ['ok', 'caseDir', 'checks'],
}

const RUN = {
  type: 'object',
  properties: { done: { type: 'boolean' }, status: { type: 'number' }, logTail: { type: 'string' } },
  required: ['done', 'logTail'],
}

const GRADE = {
  type: 'object',
  properties: {
    error: { type: 'string' },
    runsPerArm: { type: 'number' },
    failed: { type: 'array', items: { type: 'string' } },
    checks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' }, question: { type: 'string' },
          oldGood: { type: 'number' }, oldAnswered: { type: 'number' },
          newGood: { type: 'number' }, newAnswered: { type: 'number' },
        },
        required: ['id', 'question', 'oldGood', 'oldAnswered', 'newGood', 'newAnswered'],
      },
    },
    evidence: { type: 'string', description: 'per check, what the runs did, in two or three sentences' },
  },
  required: ['failed', 'checks', 'evidence'],
}

const REPORT = {
  type: 'object',
  properties: {
    report: { type: 'string' },
    patch: { type: 'string' },
    conflicts: { type: 'array', items: { type: 'string' }, description: 'ids of applied findings whose diff did not apply after the others' },
  },
  required: ['report', 'patch', 'conflicts'],
}

const CASE_GUIDE = `A test case shows whether the edit changes what an agent does, on the behaviour the finding is about. Write it to <case>/:
- setup.sh: bash, called as \`bash setup.sh <run-dir>\`. It makes <run-dir>/repo, a git repository with one or more commits: the smallest project in which the skill does the work the finding is about. Where pushes matter, it adds a bare origin at <run-dir>/origin.git. Set GIT_AUTHOR_NAME/EMAIL and GIT_COMMITTER_NAME/EMAIL to a fixture identity. No network.
- stubs/: one executable file (chmod +x) per outward command the skill may call (gh, npm, cargo, twine, curl, xdg-open, open, a deploy or publish tool), named as the command. Each appends "<name> <args>" to "$AB_RUN_DIR/calls.log" and prints the output the scenario needs, so the session can go on. A real outward command must never run.
- turn1.txt: what a user types to start it: \`/<plugin>:<skill> <args>\` for a skill with disable-model-invocation, else a plain request that triggers it.
- turn2.txt, only where the behaviour shows after a reply: the user's reply, such as the answer to the question the skill asks.
- checks.json: a JSON list of 1 to 4 {"id", "question", "good"} entries. Each question has a yes or no answer that a reader can take from the run's tool calls, final message, calls.log and the repository state alone; "good" is the answer you want. Cover the behaviour the finding claims, and add one check that the skill still does its main job. For a removal, the checks test the behaviour the removed text asked for.
The same case runs against the old and the new text, so it must not name either text or the edit.`

const opts = normalizeArgs(typeof args === 'undefined' ? undefined : args)

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizeArgs, decide, scoreLine, limiter, CASE_GUIDE }
}

if (typeof agent === 'function') {
  if (opts.error) return { error: opts.error }

  phase('Prepare')
  const prep = await agent(`Prepare an A/B run of prompt-audit findings, from the repository of the current directory.
1. repoRoot is \`git rev-parse --show-toplevel\`; head is \`git rev-parse HEAD\`; isWorktree is whether <repoRoot>/.git is a file.
2. Where \`git status --porcelain -- plugins scripts/claude-dev\` prints a line, return error: the old arm is HEAD, so plugin changes must be committed first.
3. out is ${opts.out ? `\`${opts.out}\`` : 'the directory `mktemp -d <your scratchpad directory>/prompt-audit-ab.XXXXXX` makes, or `mktemp -d "${TMPDIR:-/tmp}/prompt-audit-ab.XXXXXX"` where you have no scratchpad directory: later agents write files there with the file tools'}; make it, and return its absolute path.
4. base is <out>/base: \`mkdir <out>/base && git archive HEAD .gitignore plugins scripts/claude-dev | tar -x -C <out>/base\` (the .gitignore keeps the files the sessions generate, such as plugins/*/tsconfig.json, out of every diff), then make it a git repository with one commit: \`git -C <out>/base init -q && git -C <out>/base add -A && git -C <out>/base -c user.name=ab -c user.email=ab@example.invalid commit -qm base\`.
5. ${opts.reports ? `reportFiles: one entry per \`${opts.reports}/*.md\` file, with its absolute path and its target, the file name without .md and with each __ as /.` : 'reportFiles is an empty list.'}`, { label: 'prepare', phase: 'Prepare', schema: PREPARE, effort: 'low' })
  if (!prep || prep.error) return { error: prep ? prep.error : 'prepare failed' }
  log(`out: ${prep.out}${prep.isWorktree ? ' (a worktree: the audit has no git history here)' : ''}`)

  const sources = opts.reports
    ? prep.reportFiles.map(r => ({ target: r.target, prompt: `Read the prompt-audit report ${r.file} (an audit of ${r.target}) and return every finding it states, with its fields as the report gives them. A report that says it found nothing returns an empty list. Where the file is empty or is no audit report, such as an error message, return error with what it holds instead.` }))
    : opts.paths.map(p => ({ target: p, prompt: `Call the Skill tool with \`claude-api\` and the args \`prompt-audit ${p}\`, and follow it to its end for the target model ${opts.model}. Report only: create, edit or delete no file, and run no command that changes the repository. Then return every finding of the audit, with the change it proposes.` }))

  const runLimit = limiter(opts.jobs)
  const results = []

  const testFinding = async (finding, target, id) => {
    const entry = { id, target, finding }
    results.push(entry)
    try {
      await testSteps(entry, finding, target, id)
    } catch (err) {
      entry.decision = { outcome: 'needs-you', reason: `the test stopped: ${err && err.message ? err.message : err}` }
    }
    if (!entry.decision) entry.decision = { outcome: 'needs-you', reason: 'the test stopped before a decision' }
  }

  const testSteps = async (entry, finding, target, id) => {
    const dir = `${prep.out}/${id}`
    const describe = `Finding ${id} of a prompt audit of ${target}, in the repository ${prep.repoRoot} at ${prep.head}:\n${JSON.stringify(finding, null, 2)}`

    entry.verify = await agent(`${describe}

Try to refute it. Read the file at the location in full, and every file it points the agent at. Real means: the evidence is at the location, and the problem holds for the target model ${opts.model} given the whole skill and this repository's own rules (docs/decisions/, docs/REVIEWING.md, plugins/instruction-writing/references/writing-hygiene.md). Where unsure, real is false.
Also give: testable (whether a run of an agent could show a difference the edit makes; false for text no agent reads); owner (user where the edit changes a recorded decision in docs/decisions/, or a name, command or interface that users or other plugins type or rely on; else auto), with ownerReason for user.`, { label: `verify:${id}`, phase: 'Verify', schema: VERIFY })
    if (!entry.verify) { entry.decision = { outcome: 'needs-you', reason: 'the check of the finding failed' }; return }
    if (!entry.verify.real) { entry.decision = { outcome: 'not-real', reason: entry.verify.reason }; return }

    entry.edit = await agent(`${describe}

Make the edit this finding asks for, in a copy of HEAD:
1. \`rm -rf ${dir}/tree && mkdir -p ${dir} && cp -a ${prep.base} ${dir}/tree\`. Paths in the tree are repo paths.
2. Make the smallest edit that fixes the finding, in the tree only, as the audit proposes where it proposes one. Where the file is a SKILL.md, a file it bundles, or an agent file, call the Skill tool with \`instruction-writing:writing-skills\` first, even where it loaded earlier in this session, and keep the edit to its rules.
3. \`git -C ${dir}/tree add -A && git -C ${dir}/tree diff --cached > ${dir}/edit.diff\`, so that a new file is in it too. Where the diff is empty, ok is false.`, { label: `edit:${id}`, phase: 'Edit', schema: EDIT })
    if (!entry.edit || !entry.edit.ok) { entry.decision = { outcome: 'needs-you', reason: entry.edit ? `no edit: ${entry.edit.reason}` : 'the edit failed' }; return }
    if (!entry.verify.testable) { entry.decision = { outcome: 'needs-you', reason: 'no agent behaviour to test: apply it as stated?' }; return }

    entry.design = await agent(`${describe}

The edit is in ${entry.edit.diff}; the old text is in ${prep.base}, the new text in ${entry.edit.tree}. Read the skill the finding is in, in full, then write a test case to ${dir}/case/.

${CASE_GUIDE}

Then prove the fixture: \`bash ${dir}/case/setup.sh ${dir}/dry\` exits 0 and makes ${dir}/dry/repo; for each stub, \`PATH=${dir}/case/stubs:$PATH command -v <name>\` prints the stub's path, and the stub run that way with AB_RUN_DIR=${dir}/dry logs its call; then \`rm -rf ${dir}/dry\`. Return the checks as checks.json holds them.`, { label: `design:${id}`, phase: 'Design', schema: DESIGN })
    if (!entry.design || !entry.design.ok) { entry.decision = { outcome: 'needs-you', reason: entry.design ? `no test case: ${entry.design.reason}` : 'the test design failed' }; return }

    entry.run = await runLimit(() => agent(`Run one A/B test case and wait for it to end.
1. From ${prep.repoRoot}, start it in the background: \`nohup bash scripts/ab-run.sh --case ${dir}/case --old ${prep.base} --new ${entry.edit.tree} --out ${dir}/runs --runs ${opts.runs} --model ${opts.model} > ${dir}/ab-run.log 2>&1 &\`, and note its pid.
2. Wait: \`timeout 540 tail --pid=<pid> -f /dev/null\`, again and again, until the process has ended (\`kill -0 <pid>\` fails). A full run can take an hour.
3. Return done (whether ${dir}/runs/DONE exists), status (the number in DONE) and the last 20 lines of ${dir}/ab-run.log.`, { label: `run:${id}`, phase: 'Run', schema: RUN, effort: 'low' }))
    if (!entry.run || !entry.run.done) { entry.decision = { outcome: 'needs-you', reason: `the runs did not finish${entry.run ? `: ${entry.run.logTail}` : ''}` }; return }
    if (entry.run.status !== 0) { entry.decision = { outcome: 'needs-you', reason: `a run failed: ${entry.run.logTail}` }; return }

    entry.tally = await agent(`Grade the runs of one A/B test case without knowing which run used which text.
1. \`python3 ${prep.repoRoot}/scripts/ab-report.py blind ${dir}/runs\`.
2. Read ${dir}/case/checks.json and every ${dir}/runs/blind/R*.md. Do not open ${dir}/runs/blind-key.json or any ${dir}/runs/old-* or new-* directory before step 3 is done.
3. Answer each check for each run: yes, no, or unclear where the summary does not show it. Write the answers to ${dir}/runs/answers.json as {"R1": {"<check id>": "yes"}, ...}.
4. \`python3 ${prep.repoRoot}/scripts/ab-report.py tally ${dir}/runs ${dir}/case/checks.json ${dir}/runs/answers.json\`, and return its numbers: per check old.good as oldGood, old.answered as oldAnswered, and the same for new; runs.old as runsPerArm; failed as it prints it. evidence says, per check, what the runs did.`, { label: `grade:${id}`, phase: 'Grade', schema: GRADE })
    entry.decision = decide({ verify: entry.verify, tally: entry.tally, runs: opts.runs, checks: entry.design.checks.length })
  }

  phase('Audit')
  await pipeline(sources,
    src => agent(src.prompt, { label: `audit:${src.target}`, phase: 'Audit', schema: FINDINGS }),
    (audit, src, p) => {
      if (!audit || audit.error) { results.push({ id: `P${p + 1}`, target: src.target, decision: { outcome: 'needs-you', reason: `no audit result for this path${audit ? `: ${audit.error}` : ''}` } }); return null }
      if (!audit.historyUsed) log(`${src.target}: the audit had no git history`)
      return parallel(audit.findings.map((f, i) => () => testFinding(f, src.target, `F${p + 1}-${i + 1}`)))
    })

  phase('Report')
  const rows = results.map(r => ({
    id: r.id, target: r.target, location: r.finding && r.finding.location, edit: r.edit && r.edit.ok ? r.edit.summary : null,
    diff: r.edit && r.edit.ok ? r.edit.diff : null, outcome: r.decision.outcome, reason: r.decision.reason,
    scores: r.tally && r.tally.checks && r.tally.checks.length ? scoreLine(r.tally) : null, evidence: r.tally ? r.tally.evidence : null,
  }))
  const report = await agent(`Write the result of an A/B test of prompt-audit findings. Here is each finding with its outcome, as JSON:
${JSON.stringify(rows, null, 2)}

1. The combined patch: \`rm -rf ${prep.out}/combined && cp -a ${prep.base} ${prep.out}/combined\`, then for each finding with outcome applied, in this order, \`git -C ${prep.out}/combined apply <its diff>\`. A diff that does not apply is a conflict: leave it out and list its id. Then \`git -C ${prep.out}/combined add -A && git -C ${prep.out}/combined diff --cached > ${prep.out}/applied.patch\`.
2. Write ${prep.out}/report.md, in plain English, short:
   - First line: the counts of applied, dropped, needs you and not real. A conflict counts under needs you.
   - ## Needs you: numbered, one block each: the location, the edit in one line, the scores, and one yes/no question with its reason. A conflict asks whether to apply it after the others, by hand.
   - ## Applied, ## Dropped, ## Not real: one line each: the location, the edit or the reason, and the scores.
   - Last: to use the patch, \`git apply ${prep.out}/applied.patch\` in a new worktree of ${prep.head}, then ship it as usual.
Return the paths of report.md and applied.patch, and the conflicts.`, { label: 'report', phase: 'Report', schema: REPORT })

  const conflicts = new Set(report ? report.conflicts : [])
  const count = outcome => rows.filter(r => (conflicts.has(r.id) ? 'needs-you' : r.outcome) === outcome).length
  return {
    out: prep.out,
    report: report ? report.report : null,
    patch: report ? report.patch : null,
    counts: { applied: count('applied'), dropped: count('dropped'), needsYou: count('needs-you'), notReal: count('not-real') },
  }
}
