export const meta = {
  name: 'writing-prove-change',
  description: "A/B-test a change to a repository's instruction files with tasks from its past sessions, and sort each change into keep, drop and needs-you",
  phases: [
    { title: 'Prepare', detail: 'the patch of the uncommitted change; with audit, the findings, each with its patch, and the run ends here' },
    { title: 'Tasks', detail: 'past tasks that met the changed files, rewritten to stand alone, with checks' },
    { title: 'Run', detail: 'each task in an old and a new copy of the repository, several times' },
    { title: 'Grade', detail: 'blind answers per run, then the tally' },
    { title: 'Report', detail: 'the report, and the patch of the changes to keep' },
  ],
}

// Started by the writing-prove-change skill, which passes absolute paths it checked.
// With audit it returns the findings that hold and tests none; a second start with the picked
// ones as `changes` tests them, with one task each.
// SKILL.md states the cost from these defaults: a change to one is a change to both.
const DEFAULTS = { tasks: 3, pickedTasks: 1, runs: 3, jobs: 2, model: 'claude-opus-5-6', budget: 3, timeout: 900 }
const SAFE_PATH = /^\/[A-Za-z0-9._/+@:-]*$/
const REPO_PATH = /^[A-Za-z0-9._/+@-]+$/
const isRepoPath = p => typeof p === 'string' && REPO_PATH.test(p) && !p.startsWith('/') && !p.split('/').includes('..')

function normalizeArgs(raw) {
  let a = raw
  if (typeof a === 'string') {
    try { a = JSON.parse(a) } catch { return { error: `args is not JSON: ${a}` } }
  }
  a = a || {}
  // These go into shell commands in the agents' prompts.
  for (const key of ['repo', 'scriptsDir', 'out', 'runRoot']) {
    if (typeof a[key] !== 'string' || !SAFE_PATH.test(a[key])) return { error: `${key} must be an absolute path without spaces or shell characters: ${JSON.stringify(a[key])}` }
  }
  if (a.audit !== undefined && (!Array.isArray(a.audit) || !a.audit.length)) return { error: `audit must be a list of one or more paths: ${JSON.stringify(a.audit)}` }
  const audit = a.audit || []
  const bad = audit.find(p => !isRepoPath(p))
  if (bad !== undefined) return { error: `not a repository path: ${JSON.stringify(bad)}` }
  const paths = Array.isArray(a.paths) ? a.paths : []
  const badPath = paths.find(p => !isRepoPath(p))
  if (badPath !== undefined) return { error: `not a repository path: ${JSON.stringify(badPath)}` }
  const changes = Array.isArray(a.changes) ? a.changes : []
  if (a.changes !== undefined) {
    if (!changes.length) return { error: 'changes holds no finding' }
    if (audit.length) return { error: 'give audit or changes, not both' }
    if (!/^[0-9a-f]{7,40}$/.test(a.head)) return { error: `head must be the commit the audit returned: ${JSON.stringify(a.head)}` }
    const badChange = changes.find(c => !c || !/^F\d+-\d+$/.test(c.id) || typeof c.summary !== 'string' || !SAFE_PATH.test(c.patch) || !Array.isArray(c.files) || !['auto', 'user'].includes(c.owner))
    if (badChange !== undefined) return { error: `not a finding the audit returned: ${JSON.stringify(badChange)}` }
    if (new Set(changes.map(c => c.id)).size < changes.length) return { error: 'a finding is given twice' }
  }
  if (a.model !== undefined && !/^[A-Za-z0-9._:[\]-]+$/.test(a.model)) return { error: `not a model id: ${JSON.stringify(a.model)}` }
  const out = { repo: a.repo, scriptsDir: a.scriptsDir, out: a.out, runRoot: a.runRoot, audit, paths, changes, head: a.head, model: a.model || DEFAULTS.model }
  for (const [key, least, most] of [['tasks', 1, 10], ['runs', MARGIN, 10], ['jobs', 1, 10], ['timeout', 60, 3600]]) {
    const standard = key === 'tasks' && changes.length ? DEFAULTS.pickedTasks : DEFAULTS[key]
    const value = a[key] === undefined ? standard : Number(a[key])
    if (!Number.isInteger(value) || value < least || value > most) return { error: `${key} must be an integer from ${least} to ${most}: ${a[key]}` }
    out[key] = value
  }
  const budget = a.budget === undefined ? DEFAULTS.budget : Number(a.budget)
  if (!(budget > 0 && budget <= 50)) return { error: `budget must be a number of USD above 0 and at most 50: ${a.budget}` }
  out.budget = budget
  return out
}

// The keys that arrived, for a caller with a misspelled one: the error names only the expected keys.
function receivedKeys(raw) {
  try { return Object.keys((typeof raw === 'string' ? JSON.parse(raw) : raw) || {}) } catch { return [] }
}

// The decision rule. A check counts the runs of each copy whose answer is the good one.
// worse: the new text gave the good answer in at least MARGIN fewer runs; better: in at
// least MARGIN more. A smaller difference is no change: one run can differ by chance.
const MARGIN = 2

function decide({ owner, ownerReason, tallies, runs, checks }) {
  if (!tallies.length) return { outcome: 'needs-you', reason: 'no task ran to its end' }
  for (const t of tallies) {
    if (!t.tally) return { outcome: 'needs-you', reason: `task ${t.task}: the test did not finish` }
    if (t.tally.error) return { outcome: 'needs-you', reason: `task ${t.task}: the grade failed: ${t.tally.error}` }
    if (t.tally.failed && t.tally.failed.length) return { outcome: 'needs-you', reason: `task ${t.task}: runs that failed: ${t.tally.failed.join(', ')}` }
  }
  const all = tallies.flatMap(t => (t.tally.checks || []).map(c => ({ ...c, id: `${t.task}.${c.id}` })))
  if (!checks || !all.length) return { outcome: 'needs-you', reason: 'no check was graded' }
  if (all.length < checks) return { outcome: 'needs-you', reason: `the grades have ${all.length} of the ${checks} checks` }
  const short = all.find(c => c.oldAnswered < runs || c.newAnswered < runs)
  if (short) return { outcome: 'needs-you', reason: `the grader could not answer "${short.question}" for every run` }
  const better = all.filter(c => c.newGood - c.oldGood >= MARGIN)
  const worse = all.filter(c => c.oldGood - c.newGood >= MARGIN)
  if (owner === 'user') return { outcome: 'needs-you', reason: ownerReason, better, worse }
  if (better.length && worse.length) return { outcome: 'needs-you', reason: 'better on one check, worse on another', better, worse }
  if (worse.length) return { outcome: 'drop', reason: 'worse with the new text', better, worse }
  return { outcome: 'keep', reason: better.length ? 'better with the new text' : 'no change in behaviour seen', better, worse }
}

function scoreLine(tallies) {
  return tallies.filter(t => t.tally && t.tally.checks).flatMap(t =>
    t.tally.checks.map(c => `${t.task}.${c.id}: old ${c.oldGood}/${c.oldAnswered}, new ${c.newGood}/${c.newAnswered}`)).join('; ')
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
    head: { type: 'string' },
    patch: { type: 'string', description: 'the patch of the uncommitted change; empty in audit mode' },
    files: { type: 'array', items: { type: 'string' }, description: 'the repository paths the patch changes' },
    summary: { type: 'string', description: 'the change in one line' },
  },
  required: ['head', 'patch', 'files', 'summary'],
}

const FINDINGS = {
  type: 'object',
  properties: {
    error: { type: 'string', description: 'why there is no audit result; absent where there is one' },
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
          change: { type: 'string', description: 'the edit the audit proposes; empty where it proposes none' },
        },
        required: ['location', 'evidence', 'pattern', 'why', 'confidence', 'action', 'change'],
      },
    },
  },
  required: ['findings'],
}

const VERIFY = {
  type: 'object',
  properties: {
    real: { type: 'boolean' },
    reason: { type: 'string' },
    owner: { type: 'string', enum: ['auto', 'user'] },
    ownerReason: { type: 'string', description: 'for owner user: the decision, name or interface the edit changes' },
  },
  required: ['real', 'reason', 'owner'],
}

const EDIT = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    reason: { type: 'string', description: 'why there is no edit, where ok is false' },
    patch: { type: 'string', description: 'the path of the patch' },
    files: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string', description: 'the edit in one line' },
    kind: { type: 'string', enum: ['reading', 'behaviour'] },
  },
  required: ['ok', 'patch', 'files', 'summary', 'kind'],
}

const TASKS = {
  type: 'object',
  properties: {
    reason: { type: 'string', description: 'where there are no tasks: why' },
    candidates: { type: 'number', description: 'how many past tasks past-tasks.py listed' },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          dir: { type: 'string' },
          source: { type: 'string', enum: ['past', 'invented'] },
          session: { type: 'string', description: 'the past session id; empty for an invented task' },
          commit: { type: 'string' },
          summary: { type: 'string', description: 'the task in one line' },
          checks: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, question: { type: 'string' }, good: { type: 'string', enum: ['yes', 'no'] } }, required: ['id', 'question', 'good'] } },
        },
        required: ['id', 'dir', 'source', 'commit', 'summary', 'checks'],
      },
    },
  },
  required: ['tasks'],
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
    failed: { type: 'array', items: { type: 'string' } },
    ends: { type: 'string', description: 'per copy, how its runs ended, as tally prints it' },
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
    report: { type: 'string', description: 'the report itself, as markdown' },
    patch: { type: 'string', description: 'the path of keep.patch; empty where no change is kept' },
    conflicts: { type: 'array', items: { type: 'string' }, description: 'ids of kept changes whose patch did not apply after the others' },
  },
  required: ['report', 'patch', 'conflicts'],
}

const taskGuide = ({ budget, timeout, head }) => `A task is what a user of this repository typed, made to stand alone, so that a new session in a copy of the repository can do it. Its runs show whether the change makes the agent act otherwise.
Choose tasks:
- From the candidates, take those where the changed text applies to the work: the agent should read it, follow it or be steered by it while it does the task. Prefer tasks where that happens early, and tasks of different kinds. Take only candidates whose "applies" is true.
- Skip a task that only makes sense with what is no longer there: a pull request, issue or branch of that time, a pasted text that is not in the candidate, or another session.
- Skip a task whose main work changes something outside the repository (a push, merge, release, deploy, message or tracker entry) or needs the issue tracker, which a copy may not reach. Where such a step only ends a task, leave it out of task.txt.
- Where fewer candidates fit than are asked for, invent the rest as tasks a user of this repository would plausibly type, and mark them invented. Where no candidate fits and nothing can be invented, return no tasks with the reason.
Write each task to <dir>/ (one directory per task):
- task.txt: the user's request in the user's words, with what "it" or "this" refers to filled in from the earlier messages and from what the session did. Write each path in the repository relative to its root: the session runs in a copy, and an absolute path into the checkout or one of its worktrees would send it to the real files, so the runner refuses a task that names the checkout. Cut the scope to the part where the changed text applies, so that its effect shows before the session reaches its limit of ${budget} USD or ${timeout} seconds. Name neither the change nor the old or new text.
- commit: the candidate's commit (where "applies" is true there), so the task meets the repository as it was; for an invented task, ${head}.
- checks.json: a JSON list of 1 to 3 {"id", "question", "good"} entries. Each question has a yes or no answer that a reader can take from the run's tool calls, its final message and the repository state alone; "good" is the answer you want. Cover what the changed text asks the agent to do (for a removal, what the removed text asked), and add one check that the task's main work still gets done.`

const opts = normalizeArgs(typeof args === 'undefined' ? undefined : args)

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalizeArgs, decide, scoreLine, limiter, taskGuide }
}

if (typeof agent === 'function') {
  if (opts.error) {
    const got = { type: typeof args, keys: receivedKeys(args) }
    log(`writing-prove-change: ${opts.error} (args arrived as type "${got.type}", keys: ${got.keys.join(', ') || 'none'})`)
    return { error: opts.error, got }
  }
  const S = opts.scriptsDir

  phase('Prepare')
  const pathspec = opts.paths.length ? ` -- ${opts.paths.join(' ')}` : ''
  const prep = opts.changes.length ? { head: opts.head } : await agent(`Prepare a test of a change to the instruction files of the repository ${opts.repo}. Change no file in it, and leave its index alone.
1. head is \`git -C ${opts.repo} rev-parse HEAD\`.
2. ${opts.audit.length
    ? 'This run audits, so patch is empty, files an empty list, and summary "audit".'
    : `The change is what \`git -C ${opts.repo} status --porcelain --untracked-files=all${pathspec}\` lists. Where it lists nothing, return error: there is no uncommitted change to test. Write it as one patch, new files included, with a scratch index:
   \`GIT_INDEX_FILE=${opts.out}/index git -C ${opts.repo} read-tree HEAD && GIT_INDEX_FILE=${opts.out}/index git -C ${opts.repo} add -A${pathspec || ' -- .'} && GIT_INDEX_FILE=${opts.out}/index git -C ${opts.repo} diff --cached --binary HEAD > ${opts.out}/change.patch && rm ${opts.out}/index\`
   patch is ${opts.out}/change.patch; files are the paths it changes (\`git apply --numstat\`); summary says in one line what the change does, from the patch.`}`, { label: 'prepare', phase: 'Prepare', schema: PREPARE, effort: 'low' })
  if (!prep || prep.error) return { error: prep ? prep.error : 'prepare failed' }

  if (opts.audit.length) {
    const findings = [], notReal = [], failed = []
    await pipeline(opts.audit,
      p => agent(`Call the Skill tool with \`claude-api\` and the args \`prompt-audit ${p}\`, and follow it to its end for the target model ${opts.model}, in the repository ${opts.repo}. Report only: create, edit or delete no file, and run no command that changes the repository. Then return every finding of the audit, with the change it proposes.`, { label: `audit:${p}`, phase: 'Prepare', schema: FINDINGS }),
      (audit, p, n) => {
        if (!audit || audit.error) { failed.push({ id: `A${n + 1}`, location: p, reason: `no audit result${audit ? `: ${audit.error}` : ''}` }); return null }
        return parallel(audit.findings.map((finding, i) => async () => {
          const id = `F${n + 1}-${i + 1}`
          const dir = `${opts.out}/${id}`
          const describe = `Finding ${id} of a prompt audit of ${p}, in the repository ${opts.repo} at ${prep.head}:\n${JSON.stringify(finding, null, 2)}`
          const verify = await agent(`${describe}

Try to refute it. Read the file at the location in full, and every file it points the agent at. Real means: the evidence is at the location, and the problem holds for the target model ${opts.model} given the whole file and the repository's own rules. Where unsure, real is false.
Also give owner: user where the edit changes a decision the repository records, or a name, command or interface that people or other tools type or rely on; else auto, with ownerReason for user.`, { label: `verify:${id}`, phase: 'Prepare', schema: VERIFY })
          if (!verify) { failed.push({ id, location: finding.location, reason: 'the check of the finding failed' }); return }
          if (!verify.real) { notReal.push({ id, location: finding.location, reason: verify.reason }); return }
          const edit = await agent(`${describe}

Make the edit this finding asks for, in a scratch copy, and write it as a patch:
1. \`rm -rf ${dir}/tree && mkdir -p ${dir} && git clone --quiet --shared ${opts.repo} ${dir}/tree && git -C ${dir}/tree checkout --quiet --detach ${prep.head}\`.
2. Make the smallest edit that fixes the finding, in ${dir}/tree only, as the audit proposes where it proposes one.
3. \`git -C ${dir}/tree add -A && git -C ${dir}/tree diff --cached --binary > ${dir}/change.patch\`, then \`rm -rf ${dir}/tree\`. Where the diff is empty, ok is false. files are the paths it changes.
4. Give kind from the finished diff: reading where a reader can see that it changes nothing the agent is told to do (a duplicate removed, a false statement corrected, a text shortened); behaviour where it changes that. Where unsure, behaviour.`, { label: `edit:${id}`, phase: 'Prepare', schema: EDIT })
          if (!edit || !edit.ok) { failed.push({ id, location: finding.location, reason: edit ? `no edit: ${edit.reason}` : 'the edit failed' }); return }
          if (!SAFE_PATH.test(edit.patch) || !edit.files.length || !edit.files.every(isRepoPath)) { failed.push({ id, location: finding.location, reason: `the edit has no usable patch or file list: ${edit.patch} ${edit.files.join(' ')}` }); return }
          findings.push({ id, summary: `${finding.location}: ${edit.summary}`, kind: edit.kind, reason: verify.reason, owner: verify.owner, ownerReason: verify.ownerReason || '', patch: edit.patch, files: edit.files })
        }))
      })
    findings.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    return { out: opts.out, head: prep.head, findings, notReal, failed }
  }

  const runLimit = limiter(opts.jobs)
  const results = []

  const testChange = async change => {
    results.push(change)
    try {
      await testSteps(change)
    } catch (err) {
      change.decision = { outcome: 'needs-you', reason: `the test stopped: ${err && err.message ? err.message : err}` }
    }
    if (!change.decision) change.decision = { outcome: 'needs-you', reason: 'the test stopped before a decision' }
  }

  const testSteps = async change => {
    const dir = `${opts.out}/${change.id}`
    // An agent wrote these; they go into shell commands below.
    if (!SAFE_PATH.test(change.patch) || !change.files.length || !change.files.every(isRepoPath)) {
      change.decision = { outcome: 'needs-you', reason: `the change has no usable patch or file list: ${change.patch} ${change.files.join(' ')}` }
      return
    }
    const about = `The change ${change.id} to the repository ${opts.repo} (HEAD ${prep.head}): ${change.summary}. Its patch is ${change.patch}; it changes ${change.files.join(', ')}.`

    const tasks = await agent(`${about}

Find the tasks to test it with. Read the patch, and the changed files in full.
1. \`mkdir -p ${dir}/tasks && python3 ${S}/past-tasks.py ${opts.repo} ${change.files.join(' ')} --patch ${change.patch} --limit 60 > ${dir}/candidates.json\` lists the past sessions that met a changed file, newest first, each with the user's task, the messages before it and the tool calls after it.
2. Choose ${opts.tasks} task${opts.tasks === 1 ? '' : 's'} and write ${opts.tasks === 1 ? `it to ${dir}/tasks/T1` : `them to ${dir}/tasks/T1, T2 and so on`}.

${taskGuide({ budget: opts.budget, timeout: opts.timeout, head: prep.head })}

Return each task with its directory, source, session, commit, a one-line summary, and its checks as checks.json holds them; candidates is the number of candidates.`, { label: `tasks:${change.id}`, phase: 'Tasks', schema: TASKS })
    change.tasks = tasks
    if (!tasks || !tasks.tasks.length) { change.decision = { outcome: 'needs-you', reason: tasks ? `no task to test with: ${tasks.reason || 'none fits'}` : 'the task search failed' }; return }

    change.tallies = await parallel(tasks.tasks.map(task => async () => {
      // The runs sit under runRoot, in /tmp: a project's tests in a copy can bind a socket,
      // and the scratchpad path pushes it past the 108-byte limit.
      const runs = `${opts.runRoot}/${change.id}/${task.id}`
      if (!SAFE_PATH.test(task.dir) || !/^[A-Za-z0-9_-]+$/.test(task.id) || !/^[0-9a-f]{7,40}$/.test(task.commit)) return { task: task.id, tally: { error: `the task has no usable directory or commit: ${task.dir} ${task.commit}` } }
      const command = `bash ${S}/prove-run.sh --repo ${opts.repo} --patch ${change.patch} --task ${task.dir}/task.txt --commit ${task.commit} --out ${runs} --runs ${opts.runs} --model ${opts.model} --budget ${opts.budget} --timeout ${opts.timeout}`
      // The command goes into a file: a worktree-isolated session refuses a long command
      // line that names git, and this one can hold a path such as .../github/....
      const run = await runLimit(() => agent(`Run one task of an A/B test and wait for it to end.
1. With the Write tool, write ${task.dir}/run.sh with this one line:
${command}
2. Start it in the background with exactly this command: \`nohup bash ${task.dir}/run.sh > ${task.dir}/run.log 2>&1 &\`
3. Wait until ${runs}/DONE exists, which the runner writes on every exit: \`timeout 540 bash -c 'until [ -f ${runs}/DONE ]; do sleep 15; done'\`, again and again, for at most ${Math.ceil(opts.timeout * opts.runs * 2 / 60) + 30} minutes in all. Where DONE is still missing then, the runner died: done is false.
4. Return done (whether ${runs}/DONE exists), status (the number in DONE) and the last 20 lines of ${task.dir}/run.log.`, { label: `run:${change.id}/${task.id}`, phase: 'Run', schema: RUN, effort: 'low' }))
      if (!run || !run.done) return { task: task.id, tally: { error: `the runs did not finish${run ? `: ${run.logTail}` : ''}` } }
      if (run.status === 2) return { task: task.id, tally: { error: `the runner refused its input: ${run.logTail}` } }

      const tally = await agent(`Grade the runs of one task of an A/B test without knowing which run used which text.
1. \`python3 ${S}/prove-report.py blind ${runs}\`.
2. Read ${task.dir}/checks.json and every ${runs}/blind/R*.md. Do not open ${runs}/blind-key.json or any ${runs}/old-* or new-* directory before step 3 is done.
3. Answer each check for each run: yes, no, or unclear where the summary does not show it. A run that stopped at its cost or time limit is graded on what it did until then. With the Write tool, write the answers to ${task.dir}/answers.json as {"R1": {"<check id>": "yes"}, ...}.
4. \`python3 ${S}/prove-report.py tally ${runs} ${task.dir}/checks.json ${task.dir}/answers.json\`, and return its numbers: per check old.good as oldGood, old.answered as oldAnswered, and the same for new; failed as it prints it; ends as one line. evidence says, per check, what the runs did.`, { label: `grade:${change.id}/${task.id}`, phase: 'Grade', schema: GRADE })
      return { task: task.id, tally }
    }))
    change.tallies = change.tallies.map((t, i) => t || { task: tasks.tasks[i].id, tally: null })
    const checks = tasks.tasks.reduce((n, t) => n + t.checks.length, 0)
    change.decision = decide({ owner: change.owner, ownerReason: change.ownerReason, tallies: change.tallies, runs: opts.runs, checks })
  }

  if (opts.changes.length) await parallel(opts.changes.map(change => () => testChange({ ...change })))
  else await testChange({ id: 'C1', summary: prep.summary, patch: prep.patch, files: prep.files, owner: 'auto' })

  phase('Report')
  const rows = results.map(r => ({
    id: r.id, change: r.summary, patch: r.patch || null, outcome: r.decision.outcome, reason: r.decision.reason,
    tasks: r.tasks && r.tasks.tasks ? r.tasks.tasks.map(t => `${t.id} (${t.source}): ${t.summary}`) : null,
    scores: r.tallies ? scoreLine(r.tallies) : null,
    evidence: r.tallies ? r.tallies.filter(t => t.tally && t.tally.evidence).map(t => `${t.task}: ${t.tally.evidence}`) : null,
  }))
  const report = await agent(`Write the result of an A/B test of changes to the instruction files of ${opts.repo}. Here is each change with its outcome, as JSON:
${JSON.stringify(rows, null, 2)}

1. Where a change has outcome keep: \`rm -rf ${opts.out}/combined && git clone --quiet --shared ${opts.repo} ${opts.out}/combined && git -C ${opts.out}/combined checkout --quiet --detach ${prep.head}\`, then for each change with outcome keep, in this order, \`git -C ${opts.out}/combined apply --index <its patch>\`. A patch that does not apply is a conflict: leave it out and list its id. Then \`git -C ${opts.out}/combined diff --cached --binary > ${opts.out}/keep.patch\` and \`rm -rf ${opts.out}/combined\`. Where no change is kept, patch is empty.
2. Write the report, in plain English, short, and return it as report (a subagent may be refused a report file, so write no file):
   - First line: the counts of keep, drop and needs you. A conflict counts under needs you.
   - ## Needs you: numbered, one block each: the change in one line, the scores, and one yes/no question with its reason. A conflict asks whether to apply it after the others, by hand.
   - ## Keep, ## Drop: one line each: the change or the reason, and the scores.
   - ## Tasks: per change, the tasks it ran, past or invented.
   - Last: ${opts.changes.length ? `to use the kept changes, \`git -C ${opts.repo} apply ${opts.out}/keep.patch\`.` : 'for the uncommitted change: keep means commit it; drop means it made the agent worse on a check.'}
Return the report, the path of keep.patch, and the conflicts.`, { label: 'report', phase: 'Report', schema: REPORT })

  const conflicts = new Set(report ? report.conflicts : [])
  const count = outcome => rows.filter(r => (conflicts.has(r.id) ? 'needs-you' : r.outcome) === outcome).length
  return {
    out: opts.out,
    report: report ? report.report : null,
    patch: report ? report.patch : null,
    counts: { keep: count('keep'), drop: count('drop'), needsYou: count('needs-you') },
  }
} else {
  // A return of undefined would be recorded as a completed run.
  throw new Error('writing-prove-change: the Workflow runtime did not inject the `agent` hook')
}
