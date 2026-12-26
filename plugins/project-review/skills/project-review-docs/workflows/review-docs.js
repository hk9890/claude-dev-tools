export const meta = {
  name: 'project-review-docs',
  description: 'Read-only documentation audit: manifest → batched read-review → history → synthesis',
  whenToUse: 'Launched by the /project-review-docs skill. Audits a project\'s docs for accuracy, boundary/belonging, form, and whether agents actually use them.',
  phases: [
    { title: 'Manifest', detail: 'deterministic facts: files, metrics, links, routes' },
    { title: 'Read-review', detail: 'docs packed into a few batches, the decision records as one set; each agent reads its files once, then judges' },
    { title: 'History', detail: 'did past sessions open the doc their route points at?' },
    { title: 'Synthesis', detail: 'dedupe + cross-file reconciliation + report' },
  ],
}

// args: { repoRoot, manifest, scriptsDir, standardFiles, level?, scratchDir? }

// ---------------------------------------------------------------------------
// Pure helpers — no runtime globals, so they are reachable without launching a
// multi-agent run. Unit-tested via tests/project-review/script-tests/test-review-docs.js.
// ---------------------------------------------------------------------------

// The depth vocabulary is shared with project-review-codebase: one
// argument name, one token set, so a token learned at one skill means the same thing
// at the next.
const LEVELS = ['low', 'medium', 'high', 'ultra']

// Use case -> the doc AGENTS.md routes it to, and the work an agent arrives wanting to do.
// Mirrors USE_CASE_DOCS in scripts/history.py, which owns the classifier's label
// vocabulary. Workflow scripts cannot import shared code, so the two copies are pinned
// against drift by tests/project-review/script-tests/test-history.sh.
const USE_CASES = {
  'searching': { doc: 'docs/OVERVIEW.md', work: 'find your way around the repository — locate code, understand the layout' },
  'coding': { doc: 'docs/CODING.md', work: 'create or edit a file in the source tree' },
  'documenting': { doc: 'docs/DOCUMENTING.md', work: 'create or edit a Markdown file in this repository' },
  'testing': { doc: 'docs/TESTING.md', work: 'run or write tests, or judge whether a change is verified' },
  'running': { doc: 'docs/RUNNING.md', work: 'launch the product by hand to reproduce a bug or verify a change' },
  'change-workflow': { doc: 'docs/CHANGE-WORKFLOW.md', work: 'commit, branch, push, or open a PR' },
  'reviewing': { doc: 'docs/REVIEWING.md', work: 'review a PR or a diff' },
  'releasing': { doc: 'docs/RELEASING.md', work: 'cut a release' },
  'monitoring': { doc: 'docs/MONITORING.md', work: 'read logs, traces, or usage data' },
}

// What each level buys. Every agent turn re-sends the agent's whole context, so an agent
// that gathers evidence one tool call at a time pays for that context once per call. The
// per-file design this replaced gave each of 39 opus agents an open-ended "verify every
// claim against the repo" brief; they averaged 59 turns, and read-review alone cost about
// $100 on a 45-doc repo whose whole doc set is ~120k tokens. Here every agent reads a fixed
// file list in one parallel batch and then judges, so its turn count does not grow with the
// repo. A level therefore buys model, effort, and history sample size, never more turns.
const LEVEL_CONFIG = {
  low: { reviewModel: 'sonnet', reviewEffort: 'medium', sessionLimit: 15, perUseCase: 1, historyFindings: false },
  medium: { reviewModel: 'opus', reviewEffort: 'medium', sessionLimit: 40, perUseCase: 3, historyFindings: true },
  high: { reviewModel: 'opus', reviewEffort: 'high', sessionLimit: 100, perUseCase: 5, historyFindings: true },
  ultra: { reviewModel: 'opus', reviewEffort: 'xhigh', sessionLimit: 100, perUseCase: 5, historyFindings: true },
}

// Doc bytes per read-review agent. ~120KB is ~30k tokens: a 45-doc repo packs into four or
// five agents, each paying the fixed agent overhead once instead of once per file, while
// one agent can still give every file in its batch real attention.
const BATCH_BYTES = 120000

// Record bytes every doc batch reads on top of its own docs. Records in the tree's shape
// are under 1KB each, so 100 of them fit; a set of long records in another format would
// multiply what every batch reads, and is left out of the batches instead.
const RECORDS_CONTEXT_BYTES = 60000

// How often a relay agent is asked to return a script's JSON before the stage gives up.
const RELAY_ATTEMPTS = 3

// A single miss is not a pattern. Below this many valid segments a use case reports
// coverage only — the floor that stops "no evidence" from being read as "bad doc".
const MIN_SEGMENTS_FOR_FINDING = 3

// Files a reader reaches first. Packed together, ahead of the use-case docs, so the router
// and the docs it routes to tend to share a batch and one agent sees both sides of a route.
const STEERING_FILES = ['AGENTS.md', 'README.md', 'CONTRIBUTING.md']

// Normalize the incoming `args` value into the audit's configuration, and reject an
// unusable one here rather than several stages later.
// Defensive: the runtime may hand `args` over as a JSON *string* rather than a parsed
// object (observed in practice). A string has no `.repoRoot`, so reading it directly
// would leave every field undefined and the run would die at the manifest with a
// confusing `python3 ""` instead of naming the real cause.
function normalizeArgs(rawArgs) {
  let parsed = rawArgs
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch { parsed = {} }
  }
  parsed = parsed || {}

  const repoRoot = String(parsed.repoRoot || '').replace(/\/$/, '')
  const manifest = String(parsed.manifest || '')
  const scriptsDir = String(parsed.scriptsDir || '')
  // The authoring standard lives in a different plugin, which names its own files: SKILL.md
  // loads that skill and passes the files its text names, as absolute paths.
  const standardFiles = Array.isArray(parsed.standardFiles) ? parsed.standardFiles.map(String) : []
  const raw = String(parsed.level || '').toLowerCase()
  const level = LEVELS.includes(raw) ? raw : 'medium'

  // SKILL.md mints this per run with mktemp; the history stage writes its extracts and
  // labels there. Require absolute: a relative value — an unsubstituted "<SCRATCH>"
  // placeholder is truthy and would slip past a bare falsy check — would put those files
  // inside the tree being reviewed.
  const scratchDir = String(parsed.scratchDir || '/tmp/docreview-scratch')

  let error = null
  if (parsed.cost !== undefined) {
    // `cost` was renamed to `level`. Accepting it silently would hand a caller who asked
    // for an ultra audit a medium one and report raw.level as 'medium' with nothing in the
    // run output saying their requested depth was dropped.
    error = 'the `cost` argument was renamed to `level` — pass "level" with the same value'
  } else if (!repoRoot) {
    error = 'repoRoot is required — it is the directory the manifest and every review agent read'
  } else if (!repoRoot.startsWith('/')) {
    // An unsubstituted "<…>" placeholder from the SKILL.md args template is a non-empty
    // string, so a truthiness check passes it straight to `python3 manifest.py "<…>"`.
    error = `repoRoot must be an absolute path (got ${JSON.stringify(repoRoot)}) — an unsubstituted "<…>" placeholder would otherwise reach the manifest`
  } else if (!manifest) {
    error = 'manifest is required — it is the path of manifest.py'
  } else if (!manifest.startsWith('/')) {
    error = `manifest must be an absolute path (got ${JSON.stringify(manifest)}) — it is interpolated into the manifest command`
  } else if (!scriptsDir) {
    error = 'scriptsDir is required — it locates history.py'
  } else if (!scriptsDir.startsWith('/')) {
    error = `scriptsDir must be an absolute path (got ${JSON.stringify(scriptsDir)}) — it is interpolated into the history commands`
  } else if (parsed.standardFiles !== undefined && !Array.isArray(parsed.standardFiles)) {
    error = `standardFiles must be an array of absolute paths (got ${JSON.stringify(parsed.standardFiles)})`
  } else if (!standardFiles.length) {
    error = 'standardFiles is required — a list of the files the instruction-writing:writing-project-docs skill names as its standard, which owns the authoring rules and the ownership contracts'
  } else if (!standardFiles.every(f => f.startsWith('/'))) {
    error = `standardFiles must hold absolute paths only (got ${JSON.stringify(standardFiles)}) — call the Skill tool with instruction-writing:writing-project-docs and resolve each file it names against the base directory it prints`
  } else if (!scratchDir.startsWith('/')) {
    error = `scratchDir must be an absolute path (got ${JSON.stringify(scratchDir)}) — the history stage writes there, outside the repo`
  }

  return {
    repoRoot,
    manifest,
    scriptsDir,
    // On every read-review agent's read list: a review agent is spawned with paths and never
    // loads the skill, so each file of the standard has to be passed explicitly.
    standardFiles,
    level,
    levelConfig: LEVEL_CONFIG[level],
    scratchDir,
    // Echoed on a bail-out: naming the keys that actually arrived is what lets a caller
    // spot a misspelling, which an error naming only the expected keys cannot.
    receivedKeys: Object.keys(parsed),
    error,
  }
}

// The manifest agent is asked for raw stdout, but models wrap JSON in prose or a fence
// often enough that trusting the request would abort otherwise-good runs. Strip a fence,
// then slice to the outermost braces.
function parseManifest(text) {
  let t = (text || '').trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start >= 0 && end > start) t = t.slice(start, end + 1)
  return JSON.parse(t)
}

// A relayed manifest that parses can still be cut short: a model that stops partway through
// `files` and closes the brackets drops the docs at the end of the list, and no stage would
// notice them missing. manifest.py counts every file it lists in summary.total_md.
function checkManifest(m) {
  if (!m || typeof m !== 'object') throw new Error(`the relay is ${JSON.stringify(m)}, not a manifest object`)
  if (!m.summary || !Array.isArray(m.files) || !Array.isArray(m.agents_routes) || !m.decisions) {
    throw new Error('the relay lacks summary, files, agents_routes or decisions')
  }
  if (m.files.length !== m.summary.total_md) {
    throw new Error(`the relay lists ${m.files.length} of the ${m.summary.total_md} files manifest.py counted`)
  }
  // The records agent reports these facts and counts nothing itself, so a fact the relay
  // dropped is a breach no stage sees. manifest.py counts them in the summary.
  const d = m.decisions
  const lists = [d.flagged, d.duplicate_numbers, d.not_records, d.replaced_still_present]
  if (!lists.every(Array.isArray) || !d.flagged.every(f => f && Array.isArray(f.flags))) {
    throw new Error('the relay holds a decisions block without its four lists')
  }
  const facts = d.flagged.reduce((n, f) => n + f.flags.length, 0) + d.duplicate_numbers.length + d.not_records.length + d.replaced_still_present.length
  if (facts !== m.summary.decision_record_facts) {
    throw new Error(`the relay lists ${facts} of the ${m.summary.decision_record_facts} decision-record facts manifest.py counted`)
  }
  // A file that lost its size block gets no size finding and no row in the size table.
  const over = m.files.filter(f => f && f.size && f.size.over).length
  if (over !== (m.summary.over_size_limit || 0)) {
    throw new Error(`the relay marks ${over} of the ${m.summary.over_size_limit || 0} files over their size limit that manifest.py counted`)
  }
  return m
}

// Names what a relay holds without pasting it: a relay of the wrong file can be hundreds of
// KB of transcript text, and the error reaches the log and the synthesis prompt.
const describe = (m) => (m && typeof m === 'object') ? `an object with keys ${Object.keys(m).join(', ') || 'none'}` : JSON.stringify(m)

// history.py ends each output with "complete": true, so a copy cut short anywhere lacks it.
// It also counts every session it batched in sessions_with_prompts.
function checkPromptIndex(m) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.batches) || m.complete !== true) {
    throw new Error(`the relay is ${describe(m)}, not a complete prompt index`)
  }
  const batched = m.batches.reduce((n, b) => n + ((b && b.sessions) || 0), 0)
  if (batched !== m.sessions_with_prompts) {
    throw new Error(`the relay batches ${batched} of the ${m.sessions_with_prompts} sessions history.py counted`)
  }
  return m
}

// history.py evidence emits coverage and an evidence file for every use case, then the
// superseded-route buckets, whose segments add up to each use case's historical_examined,
// then "complete": true.
function checkEvidence(m) {
  if (!m || typeof m !== 'object' || !m.coverage || !m.evidence_files || m.complete !== true) {
    throw new Error(`the relay is ${describe(m)}, not a complete evidence summary`)
  }
  const missing = Object.keys(USE_CASES).filter(u => !m.coverage[u] || !m.evidence_files[u])
  if (missing.length) throw new Error(`the relay lacks the use case(s) ${missing.join(', ')}`)
  const historical = m.historical || {}
  const short = Object.keys(USE_CASES).filter(u =>
    (historical[u] || []).reduce((n, b) => n + ((b && b.segments) || 0), 0) !== (m.coverage[u].historical_examined || 0))
  if (short.length) throw new Error(`the relay's superseded-route evidence is incomplete for ${short.join(', ')}`)
  return m
}

// Split the manifest's reviewable files into use cases and the rest.
//
// A use case is reviewed only when its doc exists: the standard makes every topic doc
// optional and reports none missing but REVIEWING.md and CHANGE-WORKFLOW.md (synthesis
// raises those), so an
// absent doc is a choice rather than a gap.
// Everything else is still reviewed, just not as a use case — README and CONTRIBUTING
// serve humans rather than working agents, AGENTS.md is the router rather than any
// route's destination, and a non-standard doc is judged for placement. The decision
// records are no target here: recordTargets hands them to one agent as a set.
function splitReviewTargets(manifestFiles) {
  const files = (manifestFiles || []).filter(f =>
    f && f.classification !== 'meta' &&
    f.classification !== 'decision' &&
    f.classification !== 'personal-local' &&
    f.classification !== 'personal-legacy' &&
    f.path !== 'CLAUDE.md') // mechanically checked in the manifest
  const byPath = new Map(files.map(f => [f.path, f]))
  const useCases = []
  for (const name of Object.keys(USE_CASES)) {
    const spec = USE_CASES[name]
    const file = byPath.get(spec.doc)
    if (file) useCases.push({ useCase: name, doc: spec.doc, work: spec.work, file })
  }
  const claimed = new Set(useCases.map(u => u.doc))
  return { useCases, residual: files.filter(f => !claimed.has(f.path)) }
}

// Every review target in batch order: the steering files, then the use-case docs, then the
// rest by path. Each target is { file, useCase } — useCase is null outside the use cases.
function orderTargets(manifestFiles) {
  const { useCases, residual } = splitReviewTargets(manifestFiles)
  const steering = STEERING_FILES.map(p => residual.find(f => f.path === p)).filter(Boolean)
  const rest = residual.filter(f => !STEERING_FILES.includes(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return [
    ...steering.map(file => ({ file, useCase: null })),
    ...useCases.map(uc => ({ file: uc.file, useCase: uc })),
    ...rest.map(file => ({ file, useCase: null })),
  ]
}

// The decision records, by path. One agent judges all of them and nothing else: two
// records in conflict, or a route that misses a path a record governs, shows only to a
// reader that holds the whole set, and among the other docs of a batch the records got
// one line of prompt and, in two audits of four, no finding at all.
function recordTargets(manifestFiles) {
  return (manifestFiles || []).filter(f => f && f.classification === 'decision')
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map(file => ({ file, useCase: null }))
}

// What the records agent reads, and the questions it answers. Every question is a clause of
// the standard's docs/decisions/ contract turned into something to check: asked
// only to "judge the record against the contract", an agent reports what it happens to see.
function recordsPrompt({ repoRoot, standardFiles, records, tree, hasAgents, privateLayout }) {
  const readList = [...standardFiles, ...(hasAgents ? [`${repoRoot}/AGENTS.md`] : []), ...records.map(t => `${repoRoot}/${t.file.path}`)]
  const facts = [
    ...(tree.flagged || []).flatMap(f => f.flags.map(flag => `${f.path}: ${flag}`)),
    ...(tree.duplicate_numbers || []).map(d => `number ${d.number} is on ${d.paths.join(' and ')}`),
    ...(tree.replaced_still_present || []).map(r => `${r.path} replaces ${r.replaces}, and ${r.still_present.join(', ')} is still in the tree`),
    ...records.flatMap(t => (t.file.unresolved_links || []).map(l => `${t.file.path}: line ${l.line}, the link ${l.ref} does not resolve (${l.reason})`)),
  ]
  return `Repo root: ${repoRoot}\n` +
    `You audit the ${records.length} decision record(s) of this repository as one set. A record is read as authority: an agent that finds one obeys it and does not check the code first, so a record that states the wrong rule misleads with confidence.\n\n` +
    (privateLayout
      ? `PRIVATE LAYOUT — this root is the private folder of a repository the user cannot commit to. Its records and its AGENTS.md are a delta to that repository's own docs, and the paths they name are paths of that repository.\n\n`
      : '') +
    `READ ONCE — your first action is ONE parallel batch of Read calls, one per file in this list. They are the only tool calls you make before you return: no Bash, no Grep, no Glob, no other Read. If a Read is refused for size, or shows only a part of the file, read the rest in parts with offset and limit. You do not open the code, so whether the project follows a record is outside this audit.\n` +
    readList.map(p => `  ${p}\n`).join('') +
    `\nTHE CONTRACT — the first ${standardFiles.length} file(s) are the doc standard. Its contract for \`docs/decisions/\` says what a record holds and leaves out, when one is replaced, how AGENTS.md routes to the tree, and where a record in another format goes. Hold every record against that contract, from the files rather than memory.\n\n` +
    `ANOTHER FORMAT — a record in another format (a MADR or Nygard ADR, with a status, a date and sections) is misplaced, not a record to cut down: the contract sends it to a folder outside docs/decisions/ that docs/DOCUMENTING.md registers. File one placement finding on it that recommends that move and the registration, take the manifest facts on it into that finding, and skip questions 1 to 7 for it.\n\n` +
    `FACTS FROM THE MANIFEST — a script checked each record's shape, its links and the tree. Report each line below as a finding on the file it names, and count no lines yourself:\n` +
    (facts.length ? facts.map(f => `  ${f}\n`).join('') : `  none\n`) +
    `\nEACH RECORD — answer all seven for every record:\n` +
    `  1. HEADING AND BODY — name the decision the body argues for. Does the heading state that same decision as a sentence? A heading that is wider, narrower or other than what the body supports is a finding: quote both. Where the heading is a wider or narrower form of the body's decision, the fix brings it in line with the body, which is a correction. Where the two state different decisions, recommend no winner: which one is in force is the user's call.\n` +
    `  2. ONE DECISION — does the record decide one thing? A rule in the body that the heading does not state is a second decision. The fix is a heading that names both, or a move of the rule into the existing record that owns it, never a new record.\n` +
    `  3. FORCE — does the body name the force or constraint that decides it? A body that only states the result has none. The fix takes the reason from the git history or old sessions, which the maintainer's agent searches after this audit; where they hold none, the question is whether the record can go. Propose no reason of your own.\n` +
    `  4. REJECTED — is the reason of each \`Rejected:\` line a force that holds today? A label ("it is simpler"), the decision said again, or an event told in the past tense is none. Is an option that would plainly be proposed again left without a line? A record with no \`Rejected:\` line is otherwise within the contract. The fix for a weak reason is a reason that the git history or old sessions hold, with the rejected option kept word for word. A fix that removes or replaces a rejected option, or makes the record decide more or less than its body does now, is a changed decision, not a correction: its finding says which record's decision it changes.\n` +
    `  5. EARNS A FILE — is the decision hard to reverse, surprising without context, and the result of a real trade-off, all three, or an explicit "no" that would be proposed again? The fix for one that is not deletes it, or moves the line worth keeping into an existing record.\n` +
    `  6. READS ON ITS OWN — does it use a term it does not define, or need another record to be understood?\n` +
    `  7. NOT INSIDE — does it hold a status or a date, what the code or config already states (names, values, lists), an open question or a proposal, history, or a decision about what the project documents?\n\n` +
    `THE SET — what no single record shows:\n` +
    `  8. CONFLICT — take the records in pairs. Does an agent that obeys one break the other? Does one record make the heading of another false? Quote both sides. File the finding on one record and name the other in routes_to. Which of the two holds the decision in force is the user's call: say what each side says, and recommend no winner.\n` +
    `  9. TWICE — do two records decide the same thing?\n\n` +
    `THE ROUTE — the contract's route: AGENTS.md sends an agent to the records before it edits the paths they govern, and has it call the Skill tool with instruction-writing:writing-project-docs before it creates or replaces a record.\n` +
    (hasAgents
      ? `  10. Find that route in AGENTS.md and list the paths it names. For each record, take the paths, files or kinds of file that its text names as what it governs. One that the route does not cover is a finding on AGENTS.md that names the record and the path to add. Judge from the text of the records: a record that names no path adds none. A route without the call of instruction-writing:writing-project-docs before a record is created or replaced is one major finding on AGENTS.md: without it a record is written without the record rules. No route to docs/decisions/ at all is one finding on AGENTS.md.\n`
      : `  10. This repository has no AGENTS.md, so nothing routes an agent to the records: report that once, on the first record.\n`) +
    `\nSEVERITY — assign every finding against this bar:\n` +
    `  major: the record misleads an agent that obeys it — a heading that states another decision than its body, two records in conflict, a record with no force, a record that does not earn a file, a route that misses a path a record governs.\n` +
    `  minor: a line to fix in a record that still states its decision correctly.\n` +
    `  blocker stays unused here: no record can be shown wrong from its text alone.\n\n` +
    `Return files_reviewed listing the repo-relative path of every record you read and judged, and findings, each naming its file. Quote the offending lines as evidence, and give each fix in the contract's own terms: a correction is an edit, a changed decision is a new record that replaces the old one. A clean record gets no findings — do not invent problems.`
}

// Each file the standard gives a size limit: its bytes now and at the growth base, its
// limit, and its bytes once every cut the findings propose is made. A cut is its agent's
// estimate, so the last two columns are estimates too. The read list gives agents absolute
// paths, so a finding can name its file by one.
function sizeTable(files, findings, repoRoot) {
  return (files || []).filter(f => f && f.size).map(f => {
    const bytes = (f.metrics && f.metrics.bytes) || 0
    const cut = (findings || [])
      .filter(x => x && (x.file === f.path || x.file === `${repoRoot}/${f.path}`) && Number.isFinite(x.cut_bytes) && x.cut_bytes > 0)
      .reduce((n, x) => n + x.cut_bytes, 0)
    const after = Math.max(0, bytes - cut)
    return {
      path: f.path, bytes, limit: f.size.limit,
      bytes_then: f.size.bytes_then == null ? null : f.size.bytes_then,
      cut_bytes: cut, bytes_after_cuts: after, over_after_cuts: after > f.size.limit,
    }
  })
}

// Pack targets, in order, into batches of at most maxBytes of doc text. A file larger
// than the budget gets a batch of its own rather than being split or dropped.
function packBatches(targets, maxBytes) {
  const batches = []
  let current = []
  let size = 0
  for (const t of targets) {
    const bytes = (t.file.metrics && t.file.metrics.bytes) || 0
    if (current.length && size + bytes > maxBytes) {
      batches.push(current)
      current = []
      size = 0
    }
    current.push(t)
    size += bytes
  }
  if (current.length) batches.push(current)
  return batches
}

// The files a batch was handed that no returned result lists as reviewed — the whole batch
// when its agent died. Reported by name, so a partial review never reads as a full one.
function unreviewedFiles(batches, results) {
  const missing = []
  batches.forEach((batch, i) => {
    const done = new Set((results[i] && results[i].files_reviewed) || [])
    for (const t of batch) if (!done.has(t.file.path)) missing.push(t.file.path)
  })
  return missing
}

// Whether a use case's history evidence can carry a finding at all. Below the floor it
// reports coverage only: one skipped read is an anecdote, and reporting it as a defect
// is how this stage would start crying wolf.
function historyFindingBar(entry, levelConfig) {
  const valid = (entry && entry.coverage && entry.coverage.valid) || 0
  if (!levelConfig || !levelConfig.historyFindings) {
    return { canFind: false, valid, reason: 'coverage-only at this level' }
  }
  if (valid < MIN_SEGMENTS_FOR_FINDING) {
    return { canFind: false, valid, reason: `${valid} valid segment(s); floor is ${MIN_SEGMENTS_FOR_FINDING}` }
  }
  return { canFind: true, valid, reason: `${valid} valid segments` }
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    files_reviewed: { type: 'array', items: { type: 'string' } },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          category: { type: 'string', enum: ['belonging', 'accuracy', 'form', 'hollow', 'placement', 'other'] },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          observation: { type: 'string' },
          evidence: { type: 'string' },
          recommended_action: { type: 'string' },
          routes_to: { type: 'string' },
          covered_by: { type: 'string' },
          cut_bytes: { type: 'integer' },
        },
        required: ['file', 'category', 'severity', 'observation', 'evidence', 'recommended_action', 'cut_bytes'],
      },
    },
  },
  required: ['files_reviewed', 'findings'],
}

const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['accurate', 'minor gaps', 'significant gaps', 'misleading'] },
    headline: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          category: { type: 'string' },
          observation: { type: 'string' },
          why_it_matters: { type: 'string' },
          recommended_action: { type: 'string' },
          // Settled or open — the vocabulary is defined once in references/decision-split.md
          // at the plugin root. Without the split, questions built from findings[] ask the
          // maintainer to approve fixing a doc that contradicts the code, spending attention
          // on a question that was never open. The three fields below make an open finding
          // answerable by someone who did not run the audit; JSON Schema cannot make them
          // conditionally required, so the synthesis prompt does.
          decision: { type: 'string', enum: ['settled', 'open'] },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          recommendation: { type: 'string' },
          cut_bytes: { type: 'integer' },
        },
        required: ['file', 'severity', 'observation', 'why_it_matters', 'recommended_action', 'decision', 'cut_bytes'],
      },
    },
    cross_file_notes: { type: 'string' },
    evidence_summary: { type: 'string' },
  },
  required: ['verdict', 'headline', 'findings'],
}

// The classifier writes its labels to a file rather than returning them: history.py
// reads them back, and a few thousand label rows do not belong on a command line. It
// still returns counts so an empty or failed classification is visible in the log
// instead of surfacing later as "no sessions had evidence".
const LABEL_WRITE_SCHEMA = {
  type: 'object',
  properties: {
    labels_file: { type: 'string' },
    sessions_labelled: { type: 'integer' },
    messages_labelled: { type: 'integer' },
    notes: { type: 'string' },
  },
  required: ['labels_file', 'sessions_labelled'],
}

const HISTORY_ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    use_case: { type: 'string' },
    doc: { type: 'string' },
    segments_judged: { type: 'integer' },
    routed: { type: 'integer' },
    late: { type: 'integer' },
    missed: { type: 'integer' },
    not_applicable: { type: 'integer' },
    route_wording: { type: 'string', enum: ['obligation', 'advisory', 'absent'] },
    attribution: { type: 'string', enum: ['doc', 'agent', 'insufficient-evidence', 'none'] },
    severity: { type: 'string', enum: ['none', 'minor', 'major', 'blocker'] },
    finding: { type: 'string' },
    evidence: { type: 'string' },
    // Evidence about a route that has since been reworded. Never a finding about the
    // current text, but it is what tells you whether a rewrite was warranted — and
    // dropping it is how the stage would quietly discard its most useful signal.
    historical_note: { type: 'string' },
  },
  required: ['use_case', 'doc', 'segments_judged', 'routed', 'late', 'missed',
             'route_wording', 'attribution', 'severity'],
}

const HISTORY_SCHEMA = {
  type: 'object',
  properties: { entries: { type: 'array', items: HISTORY_ENTRY_SCHEMA } },
  required: ['entries'],
}

// Expose the pure helpers to any module loader (the Node unit tests in
// tests/project-review/script-tests use this). Assigned before the orchestration below so
// it is reached whichever path that takes.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeArgs, parseManifest, checkManifest, checkPromptIndex, checkEvidence, splitReviewTargets, orderTargets, packBatches,
    recordTargets, recordsPrompt, unreviewedFiles, historyFindingBar, sizeTable,
    LEVELS, LEVEL_CONFIG, USE_CASES, BATCH_BYTES, RECORDS_CONTEXT_BYTES, MIN_SEGMENTS_FOR_FINDING, RELAY_ATTEMPTS,
  }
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
    log(`project-review-docs: ${cfg.error} (args arrived as type "${typeof args}", keys: ${cfg.receivedKeys.join(', ') || 'none'})`)
    return { error: cfg.error, got: { type: typeof args, keys: cfg.receivedKeys, repoRoot: cfg.repoRoot } }
  }

  const { repoRoot, manifest: manifestScript, scriptsDir, standardFiles, level, levelConfig, scratchDir } = cfg

  // ── Manifest (deterministic facts)

  // A script's JSON reaches this workflow only through an agent that retypes it, and a
  // retyped copy of 11KB has come back cut short. A copy that fails its check is asked for
  // again. A null return is a skipped or dead agent: the relay stops there rather than
  // start another.
  const relayJson = async (command, { label, phaseName, check }) => {
    const prompt =
      `Run this exact command and return ONLY its raw stdout — no prose, no markdown fences:\n\n${command}\n\n` +
      `Do not summarize, do not edit the output. Return the JSON exactly as printed.`
    let text, error
    for (let attempt = 1; attempt <= RELAY_ATTEMPTS; attempt++) {
      text = await agent(prompt, { label: attempt === 1 ? label : `${label}-${attempt}`, phase: phaseName, model: 'haiku', effort: 'low' })
      if (text === null) return { error: `agent returned nothing on attempt ${attempt}: it was skipped or died` }
      try {
        return { value: check(parseManifest(text)) }
      } catch (e) {
        error = String(e)
        log(`${label} attempt ${attempt}/${RELAY_ATTEMPTS} is unusable: ${error}`)
      }
    }
    return { error: `no usable copy after ${RELAY_ATTEMPTS} attempts: ${error}`, text }
  }

  phase('Manifest')
  // --brief: the agent's Bash tool returns only a preview of a large output, and the full
  // manifest of a 45-doc repo is 132KB. Relaying a preview is how two runs died here.
  const manifestRelay = await relayJson(
    `python3 "${manifestScript}" "${repoRoot}" --format=json --brief`,
    { label: 'manifest', phaseName: 'Manifest', check: checkManifest }
  )
  if (manifestRelay.error) {
    log(`FATAL: no complete manifest — aborting. ${manifestRelay.error}`)
    return { error: `manifest relay failed: ${manifestRelay.error}`, raw: (manifestRelay.text || '').slice(0, 400) }
  }
  const manifest = manifestRelay.value

  log(`Manifest: ${manifest.summary.total_md} docs, ${manifest.summary.canonical_missing} missing canonical, ` +
      `${manifest.summary.unresolved_links} dead links, ${manifest.summary.orphans} orphans, ${manifest.agents_routes.length} routes`)

  // The route's own wording, keyed by destination — the use-case section and the history
  // judge both ask whether that route delivers an agent to its doc.
  const routeText = {}
  for (const r of (manifest.agents_routes || [])) {
    if (r && r.target && !routeText[r.target]) routeText[r.target] = r.text || ''
  }
  const quotedRoute = (doc) => routeText[doc] ? JSON.stringify(routeText[doc]) : '(no route to this doc found in AGENTS.md)'

  // The project's own doc conventions, and the decisions it has already taken about what
  // it documents, what it leaves out, and which audit findings it declined. Most repos have no such file, and then no agent
  // is told any of those doc decisions.
  const hasDocumenting = (manifest.files || []).some(f => f && f.path === 'docs/DOCUMENTING.md')
  const hasReviewing = (manifest.files || []).some(f => f && f.path === 'docs/REVIEWING.md')
  const hasChangeWorkflow = (manifest.files || []).some(f => f && f.path === 'docs/CHANGE-WORKFLOW.md')
  const documentingFile = repoRoot + '/docs/DOCUMENTING.md'
  const reviewingFile = repoRoot + '/docs/REVIEWING.md'
  // A canonical slot is empty where no file fills it. manifest.missing_canonical names only
  // the required root files, so a placement verdict read from it saw every topic slot filled.
  const presentPaths = new Set((manifest.files || []).filter(Boolean).map(f => f.path))
  const emptySlots = [
    ...(manifest.missing_canonical || []),
    ...Object.values(USE_CASES).map(u => u.doc).filter(p => !presentPaths.has(p)),
  ]
  const reviewStepChecked = (batch) => !manifest.private && batch.some(t => t.file.path === 'docs/CHANGE-WORKFLOW.md')

  // ── Read-review: a few batch agents, each reading its fixed file list once

  phase('Read-review')

  const docBatches = packBatches(orderTargets(manifest.files), BATCH_BYTES)
  const records = recordTargets(manifest.files)
  const batches = records.length ? [...docBatches, records] : docBatches
  const recordBytes = records.reduce((n, t) => n + ((t.file.metrics && t.file.metrics.bytes) || 0), 0)
  const recordsAsContext = recordBytes <= RECORDS_CONTEXT_BYTES
  const recordFiles = recordsAsContext ? records.map(t => `${repoRoot}/${t.file.path}`) : []
  if (!recordsAsContext) {
    log(`Read-review: the ${records.length} decision records hold ${recordBytes} bytes, over the ${RECORDS_CONTEXT_BYTES} the doc batches read as context — no doc batch reads them, so a doc that states the opposite of a record is not checked this run`)
  }

  // Without the REVIEWING.md doc rule the rules review does not hold doc changes to the
  // standard, so a doc set that follows the standard without it is never checked again.
  const DOC_RULE_CHECK =
    `  C. DOC RULE: this project follows the standard, so this file must carry the rule the standard requires of it for a project that follows it, which holds the project's doc changes to the standard — the doc files it covers, and that the reviewer calls the Skill tool with instruction-writing:writing-project-docs and an argument that says the review only reads its standard, even where it loaded earlier in this session, reads docs/DOCUMENTING.md where the project has one, whose local rules and recorded decisions win, and applies the standard to the lines a change wrote and to the name and place of each doc it creates or moves. Its absence is a major finding: without it, the rules review does not hold doc changes to the standard.\n`

  // The doc rule acts only where a review runs, so a project that follows the standard
  // states a review step that every change takes, and names the exceptions in REVIEWING.md.
  const REVIEW_STEP_CHECK =
    `  C. REVIEW STEP: this project follows the standard, so this file must state a review step that applies the review rules before a change merges. The standard's default says which PRs need no review, and it holds unwritten: its absence here is no finding, and a copy of it is a form finding whose fix deletes the copy. ` +
    (hasReviewing
      ? `Where the project differs from that default, the skip list of docs/REVIEWING.md, which is on your read list, says so, not this file. A missing step, or a change kind this file exempts that neither the default nor the skip list names, is a major finding`
      : `This repo has no docs/REVIEWING.md, a gap the synthesis reports, so judge only whether the step is stated: a missing step, or one this file lets changes skip beyond the default, is a major finding`) +
    `: without the step the rules review holds doc changes to the standard only when someone starts one.\n`

  // The contract text stays in the standard, which every batch agent reads: carried in
  // the manifest it was half of what the manifest agent has to retype.
  const contractLines = (path) =>
    `  Ownership contract (the bar for "belongs here"): what the standard says \`${path}\` is for, holds and leaves out` +
    (/^docs\/[^/]+\.md$/.test(path) ? ', together with what it says every topic doc under docs/ leaves out' : '') + '.\n'

  // What is specific to one file: its facts, and the seat it is judged from. Everything
  // shared by every file is stated once in batchPrompt.
  const fileSection = (t, n) => {
    const f = t.file
    const m = f.metrics || {}
    const dead = (f.unresolved_links || []).map(l => `L${l.line} ${l.ref} (${l.reason})`).join('; ') || 'none'
    const growthDays = (manifest.growth_base && manifest.growth_base.days) || 60
    const size = f.size
      ? ` Size limit (the standard): ${f.size.limit} bytes${f.size.over ? `, OVER by ${m.bytes - f.size.limit}` : ''}; ` +
        (f.size.bytes_then == null ? `no size known from ${growthDays} days ago.` : `${f.size.bytes_then} bytes ${growthDays} days ago.`)
      : ''
    const head = `\n── FILE ${n}: ${f.path} — ${m.lines} lines, ${m.words} words, ${m.bytes} bytes.${size} Unresolved links (from the manifest): ${dead}.\n`
    if (t.useCase) {
      // It arrives wanting to do the work, not to audit a file: the doc has to carry it
      // through the task, and a doc that reads well but leaves the work undoable is the
      // defect this framing catches and a file audit does not.
      return head +
        `  Use case "${t.useCase.useCase}": judge this file as an agent that arrives wanting to ${t.useCase.work}, sent here by AGENTS.md. AGENTS.md is always in that agent's context, so treat its route as already read. The route's wording: ${quotedRoute(t.useCase.doc)}\n` +
        `  A. COULD YOU DO THE WORK? Walk the task through the doc. Name every point where you would have to guess, leave the doc with no pointer to follow, or already know something it never states. A pointer to a named file, script or command that holds the rest is an answer, not a gap: the standard tells a topic doc to point there. A gap that stops the work is a blocker; one that slows it is major.\n` +
        `  B. Does the route deliver you here at the right moment? A route that names a topic rather than a triggering action, or reads as optional, is a finding against AGENTS.md, because every route is an obligation — report it on this file with routes_to "AGENTS.md".\n` +
        (f.path === 'docs/REVIEWING.md' && !manifest.private ? DOC_RULE_CHECK : '') +
        (f.path === 'docs/CHANGE-WORKFLOW.md' && !manifest.private ? REVIEW_STEP_CHECK : '') +
        contractLines(f.path)
    }
    if (f.path === 'AGENTS.md') {
      // Naming an action is necessary but not sufficient. A route can satisfy every written
      // rule and still be unfollowable because the action it names has no first instant.
      // Reading the route is the only way to catch this — the history stage can confirm it,
      // but only where transcripts exist.
      return head +
        `  The routing layer. Judge it as a router: every route an obligation naming the triggering action, no procedure that belongs in a destination, and short enough to scan in the first seconds of a task.\n` +
        `  TRIGGER EDGE — apply this to EVERY route, separately from whether the route says MUST. Ask: is there a single, recognizable instant at which an agent knows it is about to do this?\n` +
        `  - Has an edge: "before creating or editing ANY file under \`src/\`" (the first Edit on that path), "before ANY git operation" (the first git command), "before searching this repository" (the first search), "before writing, changing or running a test", "before cutting a release".\n` +
        `  - Has NO edge: "before judging whether a change is verified", which an agent does continuously and never begins, or any trigger phrased as a symptom the agent must first diagnose ("when X will not connect"), which fires only after the work is underway.\n` +
        `  An edgeless trigger is a finding against AGENTS.md even when the route is a correctly worded MUST: a diligent agent cannot obey it. Severity major. The fix names an action with a detectable first instant — e.g. replace "before judging whether a change is verified" with "before running a test" — and replaces the existing trigger rather than being added beside it.\n` +
        `  TOOL LIST — a trigger that names the tools of the action ("before your first grep, rg or Glob") is a minor finding against AGENTS.md: the fix names the action itself ("before searching this repository").\n` +
        contractLines(f.path)
    }
    if (f.canonical_name) return head + contractLines(f.path)
    return head +
      `  NON-STANDARD doc — not one of the canonical files, so it has no ownership contract. FILED CORRECTLY? If its content belongs to a canonical topic (OVERVIEW / CODING / DOCUMENTING / TESTING / RELEASING / MONITORING / CHANGE-WORKFLOW / RUNNING / REVIEWING / DECISIONS / README / CONTRIBUTING), that is a placement finding: recommend RENAME to docs/<TOPIC>.md when that canonical slot is empty (empty slots: ${JSON.stringify(emptySlots)}), or LINK it from the canonical doc when the slot is filled. A doc that holds one area's part of a topic, behind an AGENTS.md route of its own that fires only for that area, is filed correctly: file no placement finding on it. For DECISIONS, the DECISION RECORD PLACEMENT rules above replace both. Content of no canonical topic is legitimately project-specific. Also flag it if it is hollow (a stub) or duplicates AGENTS.md routing. Specs and design docs are read as authoritative, so one that contradicts a canonical doc you read is a blocker.\n`
  }

  // Where a decision record not in the tree's shape belongs. Stated once per batch that
  // holds a non-standard doc, since it reads the same for each.
  const decisionPlacement = (batch) => batch.some(t => t.file.classification === 'non-standard')
    ? `\nDECISION RECORD PLACEMENT — for a NON-STANDARD doc below that holds decisions:\n` +
      `  - A NON-STANDARD doc holding records in the tree's shape (one decision each, at most 8 lines under its heading, no status or date) belongs in docs/decisions/NNNN-slug.md where that tree exists: recommend that move.\n` +
      `  - Records in another format (a MADR or Nygard ADR, say) live in a folder outside docs/decisions/ that docs/DOCUMENTING.md registers. One inside docs/decisions/ is misplaced even where docs/DOCUMENTING.md names that folder: recommend moving it out and registering its new folder. One outside whose folder is not registered: recommend registering it. One outside whose folder docs/DOCUMENTING.md registers is filed correctly.\n` +
      `  - An index in docs/decisions/ (README.md, say) breaches the tree's contract, since the file names are the index: recommend deleting it.\n`
    : ''

  // The records reach every doc batch as context. A doc that states the opposite of a record
  // shows only to an agent that read both, and before this block that took the luck of the
  // two sharing a batch.
  const recordsInForce = recordFiles.length
    ? `\nDECISIONS IN FORCE — the files under docs/decisions/ on the read list are this project's decision records, read here as context. Another agent judges the records themselves, so file no finding on a record's own wording. A file below that states the opposite of a record is an accuracy finding on that file: quote both, name the record in routes_to, and leave open which side holds the decision in force.\n`
    : ''

  const batchPrompt = (batch) => {
    const readList = [
      ...standardFiles,
      ...(hasDocumenting ? [documentingFile] : []),
      // docs/DOCUMENTING.md can also be one of the batch's own files; one Read covers both.
      ...batch.map(t => `${repoRoot}/${t.file.path}`).filter(p => !(hasDocumenting && p === documentingFile)),
      // The review-step check compares CHANGE-WORKFLOW.md with the skip list in REVIEWING.md,
      // which packing can put in another batch.
      ...(reviewStepChecked(batch) && hasReviewing && !batch.some(t => t.file.path === 'docs/REVIEWING.md') ? [reviewingFile] : []),
      ...recordFiles,
    ]
    return `Repo root: ${repoRoot}\n` +
      `You audit ${batch.length} documentation file(s) of this repository against an authoring standard.\n\n` +
      (manifest.private
        ? `PRIVATE LAYOUT — this root is the private folder of a repository the user cannot commit to, which that repository's CLAUDE.local.md imports. Its docs are a delta to that repository's own docs, which stay as they are: a link into the repository is how a private doc builds on a repository rule, so such a link is no finding by itself. An unresolved one still is.\n\n`
        : '') +
      `READ ONCE — your first action is ONE parallel batch of Read calls, one per file in this list. They are the only tool calls you make before you return: no Bash, no Grep, no Glob, no other Read. The audit is judged on these files alone, and what they do not show is outside it. If a Read is refused for size, or shows only a part of the file, read the rest in parts with offset and limit.\n` +
      readList.map(p => `  ${p}`).join('\n') + '\n\n' +
      `THE STANDARD — the first ${standardFiles.length} file(s) are the doc standard: how a doc set is written, the ways one fails, the bar every fix you recommend must itself clear, the rules that bind any document an agent reads, and the ownership contract of each canonical file below; a NON-STANDARD doc has none. A finding under any of them is a finding.\n` +
      (hasDocumenting
        ? `\nRECORDED DOC DECISIONS — the file after the standard, docs/DOCUMENTING.md, carries this project's own doc conventions and the decisions it has taken about what it documents and what it leaves out on purpose. A decision settles a gap it answers, and a DECLINED finding: where a decision names a file and content that stays in it, a finding about where that content sits or how much of it the file holds. A decision that says a file stays over its size limit, and why, settles the size finding on that file. Return a settled finding all the same, with covered_by quoting the decision that settles it: the synthesis stage drops it and names it in the report, so a decision that no longer fits the doc stays visible. The decisions settle nothing else: a false or contradictory claim, a stale command, a dead link, or out-of-boundary content that no decision names stays a finding at full severity however the decisions read. A decision that contradicts what the other files show is itself a finding, against docs/DOCUMENTING.md.\n`
        : '') +
      // Severity is a required enum on every finding, so leaving the bar unstated does not
      // produce fewer severities — it produces severities assigned from the model's priors,
      // which vary run to run. This is the whole rubric; it has no other home the agent reads.
      `\nSEVERITY — assign every finding against this bar, not by feel:\n` +
      `  blocker: a documented fact or procedure that is wrong, or a doc largely in the wrong genre for its owner — it misleads confidently.\n` +
      `  major:   a real scope, actionability, or belonging gap (a localized out-of-boundary spill, a stale command, a routing gap), or bloat heavy enough to obscure the procedure the file exists to document.\n` +
      `  minor:   clarity, scanability, economy, and cache defects a reader absorbs without being misled.\n` +
      `Raise one level when the defect directly breaks a real workflow — a stale command in RELEASING.md is a blocker, not a minor. Judge bloat by what it costs a reader rather than by line count, and treat minor as its floor, not its ceiling.\n\n` +
      // The read-only contract below is what bounds the cost: an agent allowed to check
      // claims against the code spends one turn per claim, and each turn re-sends all it
      // has read so far.
      `ACCURACY FROM THE TEXT — you do not open the code, so you cannot confirm that a command, path, or flag still exists, and you do not raise a finding that only says a claim is unverified. Raise an accuracy finding on what the files show: two docs that contradict each other, a doc that contradicts itself, a procedure whose steps cannot all be true, an unresolved link listed below.\n\n` +
      `FOR EVERY FILE — for each unit of content (claim, command, path, table, section) ask whether it BELONGS HERE. Content that the file's ownership contract leaves out is a belonging finding even when accurate; its fix routes the content to the owning file, never "keep it as a subsection here". In a file written for agents, also ask whether the unit is a cache — a copy of what the code already declares: what a function does, what a log line means, where a file is written. Raise it as a form finding whose fix replaces it with a pointer to that code, and keeps in the doc any rule the agent must act on; this fix also replaces a belonging fix on the same unit, because a cache moved to another doc is still a cache. Then judge the file as a whole for economy, against what the standard says a doc may spend, from its files rather than memory, and raise what fails it as a form finding naming the spans you would cut. A fix for a doc that narrates the code is a cache fix: a pointer to the code, and the doc keeps the rule the agent must act on, such as a wait before driving, because you do not open the code and that rule can be the only copy.\n` +
      `REACH — in a file whose head gives a size limit, also ask of each unit whether it earns its reach, by the standard's test for a line: does a typical task of the kind this file serves need it, or can a change anywhere break what it guards with no check to say so? A unit that fails both is a form finding, even where it is true and in the right file. Its fix moves it where that one reader meets it — a comment at the code it guards, an existing decision record for a choice, a doc with its own narrower route — or deletes it where a test, a linter rule or a script that the files name may already enforce it: name that check, for the maintainer to confirm in the code. A whole section that fails this test is major. A route of AGENTS.md and a decision in docs/DOCUMENTING.md pass: each serves one case by its contract.\n` +
      `SIZE — a file whose head says OVER gets one more form finding, at major: set the cuts your other findings on that file make against the overage, and name the further spans to cut where they do not bring the file under its limit. Raising the limit is no fix: a project that keeps a file over its limit records that in docs/DOCUMENTING.md.\n` +
      `CUT BYTES — give every finding cut_bytes: the bytes its fix removes from its file, the spans it cuts less any text it writes there, and 0 where it removes none; name that file by its path relative to the repository root. A size finding counts only its further spans, so no byte is counted twice.\n` +
      recordsInForce +
      decisionPlacement(batch) +
      batch.map((t, i) => fileSection(t, i + 1)).join('') +
      `\nReturn files_reviewed listing the repo-relative path of every file above that you read and judged, and findings, each naming its file. Quote the offending lines as evidence. A clean file gets no findings — do not invent problems.`
  }

  const recordsAgentPrompt = () => recordsPrompt({
    repoRoot, standardFiles, records, tree: manifest.decisions,
    hasAgents: manifest.files.some(f => f && f.path === 'AGENTS.md'), privateLayout: manifest.private,
  })
  const reviewResults = await parallel(batches.map((batch, i) => () =>
    agent(batch === records ? recordsAgentPrompt() : batchPrompt(batch), {
      label: batch === records ? 'review-records' : `review-${i + 1}/${docBatches.length}`,
      phase: 'Read-review',
      model: levelConfig.reviewModel,
      effort: levelConfig.reviewEffort,
      schema: FINDINGS_SCHEMA,
    })
  ))
  const readFindings = reviewResults.filter(Boolean).flatMap(r => r.findings || [])
  const notReviewed = unreviewedFiles(batches, reviewResults)
  const targetCount = batches.reduce((n, b) => n + b.length, 0)
  log(`Read-review: ${targetCount} file(s) in ${batches.length} batch(es), ${readFindings.length} raw findings (${levelConfig.reviewModel}, effort ${levelConfig.reviewEffort})` +
      (notReviewed.length ? `; NOT reviewed: ${notReviewed.join(', ')}` : ''))

  // ── History: did past sessions in this repo actually open the doc they were routed to?
  //
  // Real evidence, at the cost of being a lagging indicator, which is why every segment is
  // filtered against how much its route has changed since.

  phase('History')

  const historyDir = `${scratchDir}/history`
  const promptRelay = await relayJson(
    `python3 "${scriptsDir}/history.py" prompts "${repoRoot}" --out "${historyDir}" --limit ${levelConfig.sessionLimit}`,
    { label: 'history:extract', phaseName: 'History', check: checkPromptIndex }
  )

  const promptIndex = promptRelay.value || null
  let historyFailure = null
  if (promptRelay.error) {
    historyFailure = 'the prompt index from history.py: ' + promptRelay.error
    log('History: no usable prompt index — skipping the stage. ' + promptRelay.error)
  }

  let historyEntries = []
  let historySummary = null
  const sessionBatches = (promptIndex && promptIndex.batches) || []

  if (!promptIndex) {
    // already logged
  } else if (!sessionBatches.length) {
    log(`History: no session transcripts for this repository (${promptIndex.projects_dir}) — stage skipped.`)
  } else {
    // Classify: one agent per batch, labelling user messages only. Intent is judgment,
    // so no script decides it; the agent writes labels back for history.py to read.
    const labelWrites = await parallel(sessionBatches.map((b, i) => () =>
      agent(
        `Read ${b.file}. It holds ${b.sessions} Claude Code session(s) from one repository, each with its user messages in order.\n\n` +
        `Label EVERY message with the kind of work the user was asking for, using exactly one of:\n` +
        Object.keys(USE_CASES).map(u => `  ${u} — ${USE_CASES[u].work}`).join('\n') + `\n  none — anything else (chat, planning, an unrelated topic)\n\n` +
        `Judge intent from the text. A follow-up like "ok do that" or "now fix it" carries no topic of its own — read it in sequence and give it the label of the work it continues. Label "none" only when the message genuinely starts no work of these kinds.\n\n` +
        `Write the result to ${b.labels_file} as JSON, exactly this shape:\n` +
        `{"sessions":[{"session_id":"<id from the input>","labels":[{"turn":<the message's turn number>,"use_case":"<label>"}]}]}\n` +
        `Include every session in the input and every message's turn number unchanged. Write the file with the Write tool, not a shell command. Then return the file path and the counts; where the write failed, return sessions_labelled 0 and the error in notes.`,
        { label: `history:label-${i + 1}`, phase: 'History', model: 'haiku', schema: LABEL_WRITE_SCHEMA }
      )
    ))
    const labelled = labelWrites.filter(Boolean)
    const claimed = labelled.reduce((n, r) => n + (r.sessions_labelled || 0), 0)
    const sent = sessionBatches.reduce((n, b) => n + (b.sessions || 0), 0)
    log(`History: ${labelled.length}/${sessionBatches.length} batch(es) classified, ${claimed} session(s) labelled`)

    // Filter, stratify, and project — all mechanical, so no agent judges any of it.
    const evidenceRelay = await relayJson(
      `python3 "${scriptsDir}/history.py" evidence "${repoRoot}" --scratch "${historyDir}" --per-use-case ${levelConfig.perUseCase}`,
      { label: 'history:evidence', phaseName: 'History', check: checkEvidence }
    )
    historySummary = evidenceRelay.value || null
    if (evidenceRelay.error) {
      historyFailure = 'the evidence summary from history.py: ' + evidenceRelay.error
      log('History: no usable evidence summary — no history findings this run. ' + evidenceRelay.error)
    }
    // The label agents report their own counts, and one whose write failed reports 0 or nothing
    // at all. Only history.py's count, against the sessions sent out, shows what reached the files.
    const read = historySummary && (historySummary.sessions_labelled || 0)
    if (historySummary && read < sent) {
      const notes = labelled.map(r => r.notes).filter(Boolean)
      historyFailure = `history.py read labels for ${read} of the ${sent} session(s) sent to the label agents, ` +
        `which reported ${claimed}: the label files are missing or incomplete` +
        (notes.length ? ` (${notes.join('; ')})` : '')
      log(`History: classification failed — ${historyFailure}`)
    }

    if (historySummary) {
      const coverage = historySummary.coverage || {}
      const evidenceFiles = historySummary.evidence_files || {}
      // Guard on USE_CASES: the judge prompt dereferences USE_CASES[u].doc, so a key the
      // script emitted but this table does not know would throw mid-stage.
      const judgeable = Object.keys(coverage).filter(u => USE_CASES[u] && evidenceFiles[u] && (coverage[u].valid || 0) > 0)
      log(`History: ${judgeable.length}/${Object.keys(coverage).length} use case(s) have valid evidence` +
          ` (floor for a finding is ${MIN_SEGMENTS_FOR_FINDING} segments)`)

      if (judgeable.length) {
        // One judge for every use case: the rules below are the same for all of them, and
        // each evidence file is small enough to read in a single call.
        const perUseCase = judgeable.map(u => {
          const doc = USE_CASES[u].doc
          const bar = historyFindingBar({ coverage: coverage[u] }, levelConfig)
          return `- use_case "${u}", doc ${doc}, evidence ${evidenceFiles[u]}\n` +
            `  Route wording in AGENTS.md: ${quotedRoute(doc)}\n` +
            `  EVIDENCE BAR: ${bar.canFind ? `${bar.reason} — a finding is allowed.` : `${bar.reason} — report the counts and set severity "none" and attribution "insufficient-evidence". Do not raise a finding from this sample.`}`
        }).join('\n')

        const judged = await agent(
          `You judge whether past Claude Code sessions in this repository opened the doc their AGENTS.md route points at before doing the work. Your first action is ONE parallel batch of Read calls, one per evidence file listed under USE CASES. They are the only tool calls you make.\n\n` +
          `Each evidence file holds one use case. Each segment in it is one stretch of a past session doing that kind of work, and carries:\n` +
          `  first_doc_read_turn — when the doc was opened, or null if it never was\n` +
          `  first_work_turn — the first write or command in that segment\n` +
          `  writes / commands / other_reads — what the agent actually did\n\n` +
          `Classify every segment: routed (doc opened before first_work_turn), late (opened after it — the standard says loading afterwards does not count as routing), missed (never opened though real work happened), not-applicable (no real work of this kind actually took place; the label was wrong).\n\n` +
          `AGENTS.md is always in an agent's context and is never Read, so its absence from the reads means nothing. The destination doc is the whole signal.\n\n` +
          `Classify each route's wording as: obligation (a MUST naming the action that triggers it), advisory ("see X", "load X to understand Y", or anything an agent reads as skippable), or absent.\n\n` +
          // A route can be a flawless obligation and still be unfollowable, because naming
          // an action is not the same as there being a moment the agent notices crossing it.
          // Without this test that case is indistinguishable from laziness and gets blamed
          // on the agent forever, so the one defect reading AGENTS.md cannot reveal stays hidden.
          `TRIGGER EDGE — apply this before attributing any miss. For each segment, find the exact turn at which the route's named trigger fired.\n` +
          `- If you can point at one ("turn 213, the first git command" for a route reading "before ANY git operation"), the trigger has a recognizable edge and the agent simply crossed it.\n` +
          `- If no single unambiguous moment exists — the route names something diffuse that has no starting instant, like "before judging whether a change is verified", which an agent is doing continuously and never begins — then the trigger has NO edge. A diligent agent would miss it too.\n` +
          `Set route_wording to "advisory" for an edgeless trigger even when it is phrased as a MUST: it fails for the same reason an advisory route does, and its fix is the same kind of edit — name an action with a detectable first instant ("before searching this repository", whose edge is the first search). Say so in the finding, and route it to AGENTS.md.\n\n` +
          `ATTRIBUTION — this is the judgment that decides whether the finding is worth anything:\n` +
          `- advisory, edgeless, or absent route + misses => attribution "doc", a real finding against AGENTS.md: an advisory route, now measured rather than guessed. Severity major.\n` +
          `- obligation route WITH a recognizable edge + misses => attribution "agent". The route is written correctly and was skipped anyway; report it at minor as an observation about agent behaviour, NOT as a defect in the doc. A miss here is never evidence the doc is redundant — the agent could not know what the doc contained before opening it.\n` +
          `- everything routed => attribution "none", severity none.\n\n` +
          `SUPERSEDED ROUTES — each file's "historical" array holds segments that ran under an EARLIER wording of the route, summarised as: the old route text, how many segments did real work, and how many opened the doc. These are excluded from every count above because they are not evidence about today's route.\n` +
          `Report them in historical_note anyway, in one or two sentences: quote the old wording and give the ratio, e.g. 'under the previous advisory wording "Load X for guidance", 25 of 25 segments did the work and 4 opened the doc'. This is what shows whether a rewrite was warranted, so state it plainly. If coverage carries historical_truncated, say how many were not examined.\n` +
          `It is NEVER a finding about the current text and must not move severity or attribution. Leave historical_note empty when the array is empty.\n\n` +
          `Never treat "no sessions" or "few sessions" as a defect in the doc.\n\n` +
          `USE CASES:\n${perUseCase}\n\n` +
          `Return one entry per use case above, with its counts, the route classification, and the finding if one is warranted.`,
          { label: 'history:judge', phase: 'History', model: 'sonnet', effort: 'medium', schema: HISTORY_SCHEMA }
        )
        historyEntries = ((judged && judged.entries) || []).filter(h => h && judgeable.includes(h.use_case))
      }

      const real = historyEntries.filter(h => h.attribution === 'doc' && h.severity !== 'none')
      const superseded = Object.keys((historySummary && historySummary.historical) || {})
      log(`History: ${historyEntries.length} use case(s) judged, ${real.length} doc finding(s)` +
          (superseded.length ? `; superseded-route evidence for ${superseded.length} use case(s) (reported, never a finding)` : ''))
    }
  }

  // ── Synthesis

  phase('Synthesis')

  const report = await agent(
    `You are assembling the final documentation-review report for ${repoRoot}.\n\n` +
    `DETERMINISTIC MANIFEST SUMMARY:\n${JSON.stringify(manifest.summary)}\n` +
    `Missing canonical docs: ${JSON.stringify(manifest.missing_canonical)}\n` +
    `Non-standard docs: ${JSON.stringify(manifest.files.filter(f => f.classification === 'non-standard').map(f => f.path))}\n` +
    `Orphans (unreachable from AGENTS.md): ${JSON.stringify(manifest.orphans)}\n` +
    `Location violations: ${JSON.stringify(manifest.location_violations)}\n` +
    // The summary carries these as bare counts. Without the detail and instruction 3 below,
    // a broken CLAUDE.md arrives as `claude_md_ok: false` inside a JSON blob with nothing
    // telling this stage to raise it — the manifest detects it and the report never says so.
    `CLAUDE.md: ${JSON.stringify(manifest.claude_md)}\n` +
    `Injected tool-blocks in steering docs: ${JSON.stringify(manifest.injected_blocks)}\n` +
    `Personal files under a name Claude Code never loads: ${JSON.stringify(manifest.legacy_personal || [])}\n` +
    `Decision records (docs/decisions/), shape and tree facts: ${JSON.stringify(manifest.decisions)}\n` +
    `Files with a size limit (bytes now, limit, bytes ${(manifest.growth_base && manifest.growth_base.days) || 60} days ago): ${JSON.stringify(manifest.files.filter(f => f && f.size).map(f => ({ path: f.path, bytes: f.metrics && f.metrics.bytes, ...f.size })))}\n\n` +
    `READ-REVIEW FINDINGS (batch agents that read each doc and the standard, and did NOT check claims against the code):\n${JSON.stringify(readFindings)}\n` +
    `Files the read-review did not cover: ${JSON.stringify(notReviewed)}\n\n` +
    `HISTORY VERDICTS (behavioural: did past sessions in this repo actually open the doc their route points at?):\n${JSON.stringify(historyEntries)}\n` +
    `History coverage: ${JSON.stringify((historySummary && historySummary.coverage) || {})}\n` +
    `Superseded-route evidence (sessions that ran under an EARLIER wording of a route — not evidence about today's text):\n${JSON.stringify((historySummary && historySummary.historical) || {})}\n` +
    `History stage failure: ${historyFailure || 'none'}\n\n` +
    `Do all of the following:\n` +
    `1. Merge and DEDUPE findings (the same defect surfaced twice is ONE finding — cite the strongest evidence).\n` +
    `   When merging, PRESERVE what each recommended_action says it replaces, cuts, or supersedes — the lines it names are the fix, not decoration. A recommended_action that only adds text must say why nothing existing is superseded. Never compress a specific replacement into a general instruction to improve the section.\n` +
    `   A merged finding keeps the file scope of each source finding: its file is the file of its strongest source, its observation names each other file its sources name, and it names no file they do not.\n` +
    `   A decision record is read as authority, so a finding that a record contradicts itself, another record or another doc stays at major or above.\n` +
    `   Keep cut_bytes on every finding. A merged finding counts the cuts in its own file only: a span that several sources cut counts once, different spans add up, and the cut of a source on another file does not count. A finding that a file is over its size limit stays at major or above; a file listed above as over that no read-review finding names gets one.\n` +
    `2. Cross-file reconciliation the batch agents could not see, since each saw only its own batch, and the agent that judged the decision records saw no other doc: sibling contradictions on shared facts; and match any missing canonical doc to a non-standard doc whose content actually IS that topic (rename/link).\n` +
    `   A claim that two files disagree quotes, from the evidence it merges, one line of each file. Where the evidence quotes one file only, report the finding against that file alone, not as a conflict between files.\n` +
    `3. Raise the mechanical facts no read-review agent covered. CLAUDE.md is excluded from the read-review because the manifest checks it, so a false claude_md_ok is yours to report: CLAUDE.md must be exactly the one-line @AGENTS.md import, and the fix names a destination for each displaced piece — routing to AGENTS.md, topic procedures to docs/<TOPIC>.md, personal or transient notes to CLAUDE.local.md. Where its detail names a symlink to AGENTS.md, nothing is displaced: the fix replaces the link with the one-line file. ${manifest.private ? `This root is a PRIVATE layout, so the CLAUDE.md entry above describes the file it names, the parent's CLAUDE.local.md: it must hold its expected absolute import as a line, beside any personal notes, and the fix adds that line, because a relative import fails in a git worktree, and each import its detail says it lacks. ` : ''}Every injected tool-block listed above is a finding against the doc holding it, under the same destination rule. Every personal file listed above under a name Claude Code never loads is a finding against that file: the fix moves its content to its rename_to path — merged into that file where rename_to_exists is true, so neither file's notes are lost — and adds rename_to to .gitignore where no pattern there covers it yet, so the personal notes stay out of commits. The content itself stays as it is. Every decision-record fact listed above that no read-review finding carries is a finding too: a flag against the record it names, a number that two records share against the later file, a replaced record that is still in the tree against that replaced record, whose fix deletes it and repoints every citation of it in the same change. A file under not_records is a finding only where no read-review finding places it.${hasReviewing || manifest.private ? '' : ' This repo has no docs/REVIEWING.md: raise one major finding against docs/REVIEWING.md, because the doc rule its contract names has no home, so the rules review does not hold doc changes to the standard; the fix renames a doc under docs/ that holds only the review rules, where one exists (a docs/CODE-REVIEW.md), to docs/REVIEWING.md and adds the rule to it; else it creates docs/REVIEWING.md with the rule and its route in AGENTS.md, and moves into it the review rules another doc holds, except a root REVIEW.md, which Claude Code code review reads where it is: docs/REVIEWING.md links that one. A link alone, with no docs/REVIEWING.md, is no fix: the finding returns while the file is absent.'}${hasChangeWorkflow || manifest.private ? '' : ' This repo has no docs/CHANGE-WORKFLOW.md: raise one major finding against docs/CHANGE-WORKFLOW.md, because the review step its contract names has no home, so the doc rule applies only when someone starts a review; the fix renames a doc that holds only the PR and merge steps, where one exists (a docs/PULL-REQUESTS.md), to docs/CHANGE-WORKFLOW.md and adds the step to it; else it creates docs/CHANGE-WORKFLOW.md with the step, moves into it the PR and merge steps another doc holds (a CONTRIBUTING.md section leaves a route to it behind), and adds its route to AGENTS.md. A link is no fix: the finding returns while the file is absent.'}\n` +
    `4. Fold the behavioural evidence in. From history: only entries with attribution "doc" are doc findings — an "agent" attribution means the route was written correctly and skipped anyway, which belongs in evidence_summary as an observation, never as a defect in the file. An "insufficient-evidence" attribution is not a finding of any kind.\n` +
    (recordsAsContext ? '' : `   The ${records.length} decision records hold ${recordBytes} bytes, over the ${RECORDS_CONTEXT_BYTES} the doc batches read as context, so no doc batch read them: state in evidence_summary that a doc that states the opposite of a record was not checked this run.\n`) +
    `5. Write evidence_summary. State that the read-review judged the docs from their text and did not check documented commands, paths, or flags against the code, so a doc that has drifted from the code without contradicting another doc is not caught by this audit. Name any file the read-review did not cover. Then state the evidence per use case: how many valid segments history had and which use cases had none. A use case with no evidence is a gap in THIS AUDIT, never a defect in the doc — say so in those words rather than implying the doc is unused. Where a history stage failure is given above, say that the history evidence is missing because of that failure, not because the repository has no sessions.\n` +
    `   Report the superseded-route evidence too, in its own short paragraph, and label it as being about wording that no longer exists. Quote the old route and give the ratio of segments that did the work to segments that opened the doc. Where a route has since been rewritten, say whether that evidence supports the rewrite. Never let it change a verdict or a finding about current text — but never drop it either: a route that was ignored under its old wording is the reason the new wording exists.\n` +
    `6. Assign an overall verdict: accurate / minor gaps / significant gaps / misleading. A clean 'accurate' requires no blocker/major AND positive coverage — not merely absence of findings.\n` +
    `7. Tag every finding \`settled\` or \`open\`, leaving none untagged. The maintainer is asked only what the standard, the code, the git history and old sessions cannot answer, and what is a real choice: security, data sent out, legal, product behavior, a public interface. SETTLED is what the standard or the evidence above answers: a doc contradicting another doc or itself where the evidence shows which side is right, a stale command, a dead link, a missing or misnamed route, a route the standard rewords, CLAUDE.md carrying anything but the one-line import, an injected tool-block, content the standard gives to another file (a list of gates outside docs/TESTING.md, a copy of the default review rule), a cut the standard asks for, a record heading that comes to name all that its body decides, where the two hold no opposite decisions. OPEN sets a decision record against itself, another record or another doc (being a record does not make it the right side, and the evidence here does not show which side the code follows: the options name the edit on each side), changes a decision record's decision (removes or replaces a rejected option, or makes the record decide more or less than its body does now: a new record replaces it), deletes a record, gives a record a reason the evidence does not hold, moves a personal file (the user edits those, and only the user knows what each holds), deletes content that neither the standard nor another file replaces, or because a test, a linter rule or a script may enforce it (the question names that check), adopts a convention that neither the repo nor the standard holds, or makes one of the real choices above. Asking permission for a settled fix wastes the maintainer's attention. A finding that neither the standard nor the evidence above answers is open: where the code, the git history or an old session could answer it, its question names the fact to look for, because the maintainer's agent looks there before it asks. Never recommend a new decision record, or the split of one, to tidy: recommend a clearer heading or a move into an existing record. For every OPEN finding also fill \`question\` (what is being decided, in ASD-STE100 Simplified Technical English — one idea per sentence, every identifier and abbreviation expanded — naming the file and what it currently says, so a reader outside this audit understands it), \`options\` (the real alternatives, including "leave it as is" wherever that is one), and \`recommendation\` (which option you would pick and the tradeoff that decided it).\n\n` +
    (hasDocumenting
      ? `RECORDED DOC DECISIONS — read ${documentingFile} in full before you settle the findings list; it is the only file you read. It carries this project's doc conventions, what it has decided to leave undocumented, and the audit findings it declined. Drop any finding those decisions already settle, and say in cross_file_notes which findings you dropped and which decision covered each. A read-review finding with covered_by names the decision its agent judged to settle it: drop it where that decision does settle it, and keep it, without covered_by, where it does not. A decision settles a GAP finding, and a DECLINED finding: one about where content sits or how much of it a file holds, where the decision names that file and that content as staying. A decision that says a file stays over its size limit, and why, settles the size finding on that file. It settles nothing else: a false claim, a stale command, a dead link, or a broken CLAUDE.md stays a finding at full severity. A decision that contradicts the repo is a finding against docs/DOCUMENTING.md.\n\n`
      : `Everything you need is above; make no tool calls.\n\n`) +
    `Return the structured object with fields verdict, headline, findings[], cross_file_notes, evidence_summary. ` +
    `Each finding's why_it_matters states the concrete cost, risk, or trap the defect creates for someone relying on the doc — not a restatement of the observation. ` +
    `cross_file_notes and evidence_summary are separate PLAIN-TEXT prose fields — never write XML/HTML tags, angle-bracket markers, or field names inside their values. ` +
    `Headline must not claim "done/complete/all good" unless there are zero blocker and major findings.`,
    { label: 'synthesis', phase: 'Synthesis', model: 'opus', schema: REPORT_SCHEMA, effort: 'high' }
  )

  const sizes = sizeTable(manifest.files, report ? report.findings : readFindings, repoRoot)
  const overAfter = sizes.filter(s => s.over_after_cuts).map(s => s.path)
  log(`Size: ${sizes.filter(s => s.bytes > s.limit).length} of ${sizes.length} sized file(s) over their limit` +
      (overAfter.length ? `; still over after the proposed cuts: ${overAfter.join(', ')}` : ''))

  return {
    repoRoot,
    manifest_summary: manifest.summary,
    report,
    sizes,
    growth_base: manifest.growth_base || null,
    raw: {
      level,
      read_findings: readFindings,
      review_batches: batches.map(b => b.map(t => t.file.path)),
      records_as_context: recordsAsContext,
      not_reviewed: notReviewed,
      history: historyEntries,
      history_coverage: (historySummary && historySummary.coverage) || null,
    },
  }
} else {
  // No `agent` hook: the Workflow runtime failed to inject it. Fail LOUD — returning
  // undefined here would be recorded by the harness as status:completed, i.e. a silent
  // no-op.
  throw new Error('project-review-docs: the Workflow runtime did not inject the `agent` hook')
}
