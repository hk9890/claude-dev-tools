// Check by hand (docs/RUNNING.md has the launch): `claude -p "/tasks-board" --plugin-dir
// plugins/tasks` prints the board as text, because no pane can draw under `-p`: a first line
// `tasks: In progress (N)`, then the `Ready` and `Blocked` groups.

import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register, ToolCheckResult } from 'claude-code'

import type { TasksBoard, TasksIssue } from '../types'

const BOARD = 'tasks-board'
const SECTIONS = [
  ['In progress', 'inProgress'],
  ['Ready', 'ready'],
  ['Blocked', 'blocked'],
] as const

const board = atom({ plugin: 'tasks', key: 'board' } as const, null)

// taskmgr's --json rows. `blocked_by_refs` is on the blocked view alone and holds the blockers
// still open; `blocked_by` is on every view and keeps the closed ones.
type Row = { id: string; type: string; priority: number; title: string; blocked_by_refs?: { id: string }[] }

function issues(json: string): TasksIssue[] {
  const rows: Row[] = JSON.parse(json)

  return rows.map(({ id, type, priority, title, blocked_by_refs: openBlockers = [] }) => ({
    id,
    type,
    priority,
    title,
    blockedBy: openBlockers.map(blocker => blocker.id),
  }))
}

// Resolves the board, or the line that says why there is none.
async function loadBoard($: EngineInterface): Promise<TasksBoard | string> {
  try {
    const [inProgress, ready, blocked] = await Promise.all([
      $.process.run(['taskmgr', 'list', '-q', 'status == "in_progress"', '--json']),
      $.process.run(['taskmgr', 'ready', '--json']),
      $.process.run(['taskmgr', 'blocked', '--json']),
    ])
    const failed = [inProgress, ready, blocked].find(view => view.exitCode !== 0)

    if (failed !== undefined) {
      return failed.stderr.trim()
    }

    // taskmgr lists a started issue that waits on a blocker in both views; it is drawn once, under
    // In progress, as the blocked view's row, which names the blockers.
    const waiting = issues(blocked.stdout)
    const started = issues(inProgress.stdout).map(issue => waiting.find(({ id }) => id === issue.id) ?? issue)

    return {
      inProgress: started,
      ready: issues(ready.stdout),
      blocked: waiting.filter(issue => !started.includes(issue)),
    }
  } catch (error) {
    return `taskmgr did not run (${String(error)}). The tasks-core skill has the install steps.`
  }
}

function issueLine({ id, type, priority, title, blockedBy }: TasksIssue) {
  const blockers = blockedBy.length === 0 ? '' : ` (blocked by ${blockedBy.join(', ')})`

  return `${id} P${priority} ${type} ${title}${blockers}`
}

function boardText(shown: TasksBoard) {
  return SECTIONS.flatMap(([heading, key]) => [
    `${heading} (${shown[key].length})`,
    ...shown[key].map(issue => `  ${issueLine(issue)}`),
  ]).join('\n')
}

function countsLine(shown: TasksBoard) {
  return SECTIONS.map(([heading, key]) => `${shown[key].length} ${heading.toLowerCase()}`).join(', ')
}

function section({ Box, Text }: Elements['terminal' | 'desktop'], heading: string, list: TasksIssue[]) {
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold>
        {heading} ({list.length})
      </Text>
      {list.length === 0 && <Text dimColor>none</Text>}
      {list.map(issue => (
        <Text wrap="truncate-end">{issueLine(issue)}</Text>
      ))}
    </Box>
  )
}

// Asked at each run: the desktop app joins a session after it started, and can leave it.
async function hasPaneSurface($: EngineInterface) {
  return (await $.session.surfaces()).some(surface => surface === 'terminal' || surface === 'desktop')
}

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user, or from another mod, stays.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting && !verdict.plugin

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: BOARD,
      description: 'Show the taskmgr tracker in a pane: in progress, ready, blocked',
    })

    return next(e)
  })

  on('command.run', { command: BOARD }, async $ => {
    const loaded = await loadBoard($)

    if (typeof loaded === 'string') {
      return { text: loaded }
    }

    if (!(await hasPaneSurface($))) {
      return { text: boardText(loaded) }
    }

    await update($, board, () => loaded)
    const { isPlaced } = await $.ui.open({ id: BOARD, title: 'Tasks' })

    return { text: isPlaced ? countsLine(loaded) : boardText(loaded) }
  })

  on('ui.render', { component: 'Pane', requestId: BOARD }, async ($, e, next) => {
    const shown = await read($, board)

    if (shown === null || (e.surface !== 'terminal' && e.surface !== 'desktop')) {
      return next(e)
    }

    const elements = $.ui.resolve(e)
    const { Box } = elements

    return (
      <Box flexDirection="column">
        {SECTIONS.map(([heading, key]) => section(elements, heading, shown[key]))}
      </Box>
    )
  })

  // The skill's allowed-tools make the engine ask before it loads the skill. Where nobody can answer,
  // in a headless run, the skill never loads. Where somebody can (`approver`), the question is theirs:
  // the load approves commands that change the tracker.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && !e.approver && skill === 'tasks:tasks-core' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))
}
