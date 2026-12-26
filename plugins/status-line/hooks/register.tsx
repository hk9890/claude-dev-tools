// Check by hand (docs/RUNNING.md has the launch): start it in tmux at `-x 160`. Under the prompt, row 1
// ends with the first 8 characters of the session id and row 2 starts with the model; `Cache` and
// `Turn` show `--` until the first answer, and no field moves when a value changes.
// `tmux resize-window -t mod -x 80` drops the session id, the meters and the labels.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage } from 'claude-code'

import type { StatusGit, StatusPlace, StatusTurn, StatusUsage } from '../types'

// Catppuccin Mocha.
const COLOR = {
  subtext0: '#a6adc8',
  overlay0: '#6c7086',
  surface2: '#585b70',
  mauve: '#cba6f7',
  yellow: '#f9e2af',
  red: '#f38ba8',
} as const

// Nerd Font glyphs, the same as the starship status line this replaces.
const ICON = {
  github: '',
  folder: '',
  branch: '',
  home: '',
  worktree: '',
  noRepo: '',
  model: '',
  context: '',
  cache: '',
  usage: '',
  timer: '',
  session: '',
  separator: '',
} as const

const LINUX_ICON = '\u{F033D}'
const MACOS_ICON = ''
// By /etc/os-release ID, as starship's os.symbols.
const OS_ICONS: Record<string, string> = {
  ubuntu: '',
  debian: '\u{F08DA}',
  fedora: '\u{F08DB}',
  arch: '\u{F08C7}',
  artix: '\u{F08C7}',
  manjaro: '',
  linuxmint: '\u{F08ED}',
  alpine: '',
  centos: '',
  rhel: '\u{F111B}',
  gentoo: '\u{F08E8}',
  opensuse: '',
  'opensuse-leap': '',
  'opensuse-tumbleweed': '',
  raspbian: '\u{F043F}',
  amzn: '',
}

const SESSION_ID_LENGTH = 8
const GITHUB = 'https://github.com'
const USAGE_URL = 'https://claude.ai/settings/usage'
// The drop rank of a segment that goes before any other shortens.
const DROP_EXTRA = 0
const SEPARATOR = ` ${ICON.separator} `
// The engine draws the row inside the setting's padding, which `columns` counts.
const PADDING = 2
const GROUP_GAP = '   '
const ITEM_GAP = '  '
const PLACEHOLDER = '--'
// The widest common value of each field: '999k', '99%', 'cold', '$99.99', '99%', '59m 59s'.
// A value past it (100%, $100) widens the row by its extra cells.
const WIDTH = { tokens: 4, percent: 3, cache: 4, cost: 6, usage: 3, turn: 7 } as const
// The cache turns yellow, then red, at these shares of its TTL: 20m and 5m of 1h.
const CACHE_TTL_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const
const CACHE_YELLOW_SHARE = 1 / 3
const CACHE_RED_SHARE = 1 / 12
const CONTEXT_RED_PERCENT = 80
const METER_WIDTHS = [10, 5]
const FILE_TOOLS = new Set(['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const place = atom({ plugin: 'status-line', key: 'place' } as const, null)
const usage = atom({ plugin: 'status-line', key: 'usage' } as const, null)
const turn = atom({ plugin: 'status-line', key: 'turn' } as const, null)
const effort = atom({ plugin: 'status-line', key: 'effort' } as const, null)

let isPlaceLoading = false
let isPlaceStale = false
let startEffort: string | null | undefined

type Run = { text: string; color: string; isBold?: boolean; href?: string }
type Segment = { icon: string; text: string; short?: string; tail?: string; drop: number; tone?: 'red'; isBold?: boolean; href?: string }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    void loadPlace($)
    void loadUsage($)
    $.clock.every(1000, () => {
      void redrawWhileWorking($)
    })
    $.clock.every(30_000, () => {
      void loadPlace($)
      $.ui.invalidate('ui.render')
    })
    $.clock.every(60_000, () => {
      void loadUsage($)
    })

    return started
  })

  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    $.ui.invalidate('ui.render')

    return measured
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const startedAt = await $.clock.now()
      await update($, turn, () => ({ startedAt, endedAt: null }))
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)

    if (e.agentId === undefined) {
      const endedAt = await $.clock.now()
      await update($, turn, last => (last === null ? null : { ...last, endedAt }))
      void loadPlace($)
    }

    return completed
  })

  on('turn.step', async function* ($, e, next) {
    // '' for a model without effort, or a number: no level to show.
    if (e.agentId === undefined) {
      const level = typeof e.effort === 'string' ? e.effort : ''
      await update($, effort, () => level)
    }

    return yield* next(e)
  })

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)

    if (FILE_TOOLS.has(e.tool)) {
      void loadPlace($)
    }

    return ran
  })

  // Replaces the status line whole: a statusLine command's output and other mods' rows stay hidden.
  on('ui.render', { component: 'StatusLine' }, async ($, e) => {
    const { Box, Text, Link } = $.ui.resolve(e)
    const { maxRows, columns } = e.props

    if (maxRows <= 0) {
      return <Box />
    }

    const [where, sessionId, live, model, now] = await Promise.all([
      read($, place),
      $.session.id(),
      $.session.usage(),
      $.session.model(),
      $.clock.now(),
    ])
    const room = columns - PADDING
    const session = sessionRuns(
      {
        model: modelName(model),
        effort: await shownEffort($),
        live,
        usage: (await read($, usage)) ?? sessionWeekly(live),
        turn: await read($, turn),
        now,
      },
      room,
    )
    const rows = [session]

    // An empty row holds the place of row 1 until it is read, so the rows do not move.
    if (maxRows >= 2) {
      rows.unshift(where === null ? [{ text: ' ', color: COLOR.subtext0 }] : placeRuns(fit(placeSegments(where, sessionId), room)))
    }

    return (
      <Box flexDirection="column">
        {rows.map(runs => (
          <Text wrap="truncate-end">
            {linkGroups(runs).flatMap(group => {
              const texts = group.runs.map(run => (
                <Text color={run.color} weight={run.isBold ? 'bold' : undefined}>
                  {run.text}
                </Text>
              ))

              return group.href === undefined ? texts : [<Link href={group.href}>{texts}</Link>]
            })}
          </Text>
        ))}
      </Box>
    )
  })
}

async function redrawWhileWorking($: EngineInterface) {
  const last = await read($, turn)

  if (last !== null && last.endedAt === null) {
    $.ui.invalidate('ui.render')
  }
}

// One load at a time; a request during a load runs once more after it.
async function loadPlace($: EngineInterface) {
  if (isPlaceLoading) {
    isPlaceStale = true
    return
  }

  isPlaceLoading = true
  try {
    do {
      isPlaceStale = false
      const loaded = await readPlace($)
      await update($, place, () => loaded)
    } while (isPlaceStale)
  } catch (error) {
    $.ui.log(`status-line: place not read: ${String(error)}`, { to: 'debug' })
  } finally {
    isPlaceLoading = false
  }
}

async function readPlace($: EngineInterface): Promise<StatusPlace> {
  const [cwd, home, user, host, osIcon] = await Promise.all([
    $.session.cwd(),
    $.env.get('HOME'),
    $.env.get('GITHUB_USER'),
    readHost($),
    readOsIcon($),
  ])

  return { host, osIcon, user: user || null, path: cwd, dir: shortDir(cwd, home), git: await readGit($, cwd).catch(error => {
    $.ui.log(`status-line: git not read: ${String(error)}`, { to: 'debug' })
    return null
  }) }
}

async function readHost($: EngineInterface) {
  const fromFile = await $.fs.read('/etc/hostname').catch(() => '')

  return fromFile.trim() || ((await $.env.get('HOSTNAME')) ?? '')
}

async function readOsIcon($: EngineInterface) {
  const release = await $.fs.read('/etc/os-release').catch(() => null)

  if (release === null) {
    const { sysname } = await $.session.machine()

    return sysname === 'Darwin' ? MACOS_ICON : LINUX_ICON
  }

  const id = /^ID="?([^"\n]+)"?$/m.exec(release)?.[1] ?? ''

  return OS_ICONS[id] ?? LINUX_ICON
}

async function readGit($: EngineInterface, cwd: string): Promise<StatusGit | null> {
  const copy = await $.vcs.detect({ path: cwd })

  if (copy === null) {
    return null
  }

  const branch = copy.branch ?? 'HEAD'
  const isDefault = copy.defaultBranch !== null ? branch === copy.defaultBranch : branch === 'main' || branch === 'master'
  let isDirtyDefault = false

  if (isDefault) {
    const status = await $.vcs.status({ path: copy.root, vcs: copy.vcs })
    isDirtyDefault = (status.changes?.length ?? 0) > 0
  }

  const repo = githubRepo(copy.remote)
  const link = repo === null || isDefault || copy.branch === null ? repo : `${repo}/tree/${encodeBranch(branch)}`

  return { branch, isLinkedWorktree: copy.mainRoot !== null && copy.mainRoot !== copy.root, isDirtyDefault, link }
}

// git@github.com:owner/repo.git, https://github.com/owner/repo, ssh://git@github.com/owner/repo
// -> https://github.com/owner/repo; null for any other host.
export function githubRepo(remote: string | null) {
  const match = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(remote ?? '')

  return match === null ? null : `${GITHUB}/${match[1]}`
}

function encodeBranch(branch: string) {
  return branch.split('/').map(encodeURIComponent).join('/')
}

// The script the command status line ran; where it is missing, the render falls back to sessionWeekly.
async function loadUsage($: EngineInterface) {
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${await $.env.get('HOME')}/.claude`
  const reading = await readUsageScript($, `${configDir}/scripts/usage-limits`)
  await update($, usage, () => reading)
}

async function readUsageScript($: EngineInterface, path: string): Promise<StatusUsage | null> {
  try {
    const ran = await $.process.run([path])

    if (ran.exitCode !== 0) {
      return null
    }

    const parsed = JSON.parse(ran.stdout) as {
      stale?: boolean
      limits?: { kind: string; used?: number; limit?: number; used_pct?: number | null }[]
    }

    if (parsed.stale) {
      return { text: '?', percent: null }
    }

    const first = parsed.limits?.[0]

    if (first === undefined) {
      return null
    }

    if (first.kind === 'spend') {
      return { text: `$${Math.floor(first.used ?? 0)}/$${Math.floor(first.limit ?? 0)}`, percent: null }
    }

    if (typeof first.used_pct !== 'number') {
      return { text: PLACEHOLDER, percent: null }
    }

    const percent = Math.floor(first.used_pct)

    return { text: `${percent}%`, percent }
  } catch {
    return null
  }
}

function sessionWeekly(live: SessionUsage): StatusUsage | null {
  const window = live.rateLimits.find(limit => limit.kind === 'seven_day')

  if (window === undefined) {
    return null
  }

  const percent = Math.floor(window.percentUsed)

  return { text: `${percent}%`, percent }
}

// The level the last main-loop step sent; before the first step, the one the environment or
// the settings set, read once, so the first drawing already shows it.
async function shownEffort($: EngineInterface) {
  const sent = await read($, effort)

  if (sent !== null) {
    return sent || null
  }

  if (startEffort === undefined) {
    const fromEnv = await $.env.get('CLAUDE_CODE_EFFORT_LEVEL')
    const fromSettings = await $.settings.read({ key: 'effortLevel' })
    const isLevel = fromEnv !== undefined && fromEnv !== 'auto' && fromEnv !== 'unset'
    startEffort = isLevel ? fromEnv : typeof fromSettings === 'string' ? fromSettings : null
  }

  return startEffort
}

// `claude-opus-5-5[1m]` -> `Opus 5.5`; an id of another shape stays as it is.
export function modelName(id: string) {
  const match = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?(?:\[\w+\])?$/.exec(id)

  if (match === null) {
    return id
  }

  const [, family = '', version = ''] = match

  return `${family[0]?.toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}`
}

// starship's directory module: home as ~, the last two parts after `…/`.
export function shortDir(cwd: string, home: string | undefined) {
  const path = home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd
  const parts = path.split('/').filter(Boolean)

  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path
}

function lastPart(dir: string) {
  return dir.split('/').filter(Boolean).at(-1) ?? dir
}

function truncate(text: string, length: number) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text
}

export function placeSegments(where: StatusPlace, sessionId: string): Segment[] {
  const segments: Segment[] = [{ icon: where.osIcon, text: where.host, short: '', drop: 2 }]

  if (where.user !== null) {
    segments.push({ icon: ICON.github, text: where.user, drop: 1, href: `${GITHUB}/${encodeURIComponent(where.user)}` })
  }

  segments.push({ icon: ICON.folder, text: where.dir, short: lastPart(where.dir), drop: 4, isBold: true, href: `file://${encodeURI(where.path)}` })

  if (where.git === null) {
    segments.push({ icon: ICON.noRepo, text: '', drop: 3 })
  } else {
    segments.push({
      icon: ICON.branch,
      text: where.git.branch,
      short: truncate(where.git.branch, 14),
      tail: where.git.isLinkedWorktree ? ICON.worktree : ICON.home,
      drop: 3,
      tone: where.git.isDirtyDefault ? 'red' : undefined,
      href: where.git.link ?? undefined,
    })
  }

  // The first 8 characters, as a short git hash: enough to find the session again.
  segments.push({ icon: ICON.session, text: sessionId.slice(0, SESSION_ID_LENGTH), drop: DROP_EXTRA })

  return segments
}

function segmentText(segment: Segment) {
  if (segment.tail !== undefined) {
    return `${segment.icon}  ${segment.text} ${segment.tail} `
  }

  return segment.text === '' ? ` ${segment.icon} ` : `${segment.icon}  ${segment.text}`
}

function rowLength(segments: Segment[]) {
  return [...segments.map(segmentText).join(SEPARATOR)].length + 1
}

// Drops the extras, then shortens segments in drop order, then drops them. The order does not
// follow the tone, so a branch that turns red does not move the row.
export function fit(segments: Segment[], room: number) {
  let kept = segments.map(segment => ({ ...segment }))

  if (rowLength(kept) <= room) {
    return kept
  }

  kept = kept.filter(segment => segment.drop !== DROP_EXTRA)

  if (rowLength(kept) <= room) {
    return kept
  }

  for (const segment of [...kept].filter(one => one.short !== undefined).sort((a, b) => a.drop - b.drop)) {
    segment.text = segment.short ?? segment.text

    if (rowLength(kept) <= room) {
      return kept
    }
  }

  for (const segment of [...kept].sort((a, b) => a.drop - b.drop)) {
    if (kept.length <= 1) {
      break
    }

    kept = kept.filter(one => one !== segment)

    if (rowLength(kept) <= room) {
      return kept
    }
  }

  return kept
}

function toneColor(tone: 'red' | undefined) {
  return tone === 'red' ? COLOR.red : COLOR.subtext0
}

export function placeRuns(segments: Segment[]): Run[] {
  const runs: Run[] = []

  segments.forEach((segment, index) => {
    if (index > 0) {
      runs.push({ text: SEPARATOR, color: COLOR.overlay0 })
    }

    runs.push({
      text: segmentText(segment),
      color: toneColor(segment.tone),
      isBold: segment.isBold || segment.tone === 'red',
      href: segment.href,
    })
  })
  runs.push({ text: ' ', color: COLOR.subtext0 })

  return runs
}

// Runs next to each other with the same link go in one Link, so the whole field is one link.
function linkGroups(runs: Run[]) {
  const groups: { href?: string; runs: Run[] }[] = []

  for (const run of runs) {
    const last = groups.at(-1)

    if (last !== undefined && last.href === run.href) {
      last.runs.push(run)
    } else {
      groups.push({ href: run.href, runs: [run] })
    }
  }

  return groups
}

type SessionView = {
  model: string
  effort: string | null
  live: SessionUsage
  usage: StatusUsage | null
  turn: StatusTurn | null
  now: number
}

// The widest level that fits the room; each level gives up one more thing.
export function sessionRuns(view: SessionView, room: number) {
  let runs: Run[] = []

  for (let level = 0; level <= 9; level += 1) {
    runs = sessionLevel(view, level)

    if (runs.reduce((length, run) => length + [...run.text].length, 0) <= room) {
      break
    }
  }

  return runs
}

function meter(percent: number, width: number, fill: string, href?: string): Run[] {
  const filled = Math.min(width, Math.max(percent > 0 ? 1 : 0, Math.round((percent / 100) * width)))

  return [
    { text: '━'.repeat(filled), color: fill, href },
    { text: '━'.repeat(width - filled), color: COLOR.surface2, href },
  ]
}

// Every field is always there and each value fills a slot of fixed width, so a field starts in the
// same column whatever its value: the row moves only when the terminal width or the model changes.
// Each value sits at the left of its slot, next to its label or meter; the spare cells fall in the
// gap after it. A field with no reading yet shows a dim placeholder.
function sessionLevel({ model, effort: level, live, usage: weekly, turn: last, now }: SessionView, step: number): Run[] {
  const runs: Run[] = []
  const meterWidth = METER_WIDTHS[step] ?? 0
  const hasLabels = step < 3
  const add = (text: string, color: string = COLOR.subtext0, isBold = false, href?: string) => runs.push({ text, color, isBold, href })
  const label = (text: string) => (hasLabels ? `${text} ` : '')

  add(`${ICON.model}  ${model}${level !== null && step < 8 ? ` (${level})` : ''}`)

  const percent = Math.round(live.context.percent ?? 0)
  const isContextRed = percent >= CONTEXT_RED_PERCENT
  const contextColor = isContextRed ? COLOR.red : COLOR.subtext0
  add(`${GROUP_GAP}${ICON.context}  ${label('Context')}`, contextColor, isContextRed)

  if (meterWidth > 0) {
    runs.push(...meter(percent, meterWidth, isContextRed ? COLOR.red : COLOR.mauve))
    add(' ', contextColor)
  }

  // '4% 36k/1M' as one value in one slot, so no gap opens inside it.
  const hasTokens = step < 4
  const window = tokens(live.context.window)
  const used = hasTokens ? ` ${tokens(live.context.tokens ?? 0)}/${window}` : ''
  const usedWidth = hasTokens ? WIDTH.tokens + window.length + 2 : 0
  add(`${percent}%${used}`.padEnd(WIDTH.percent + usedWidth), contextColor, isContextRed)

  if (step < 9) {
    const cache = live.promptCache

    if (cache === undefined) {
      add(`${ITEM_GAP}${ICON.cache}  ${label('Cache')}${PLACEHOLDER.padEnd(WIDTH.cache)}`, COLOR.overlay0)
    } else {
      const left = cache.isWarm && cache.expiresAt !== undefined ? cache.expiresAt - now : 0
      const ttl = CACHE_TTL_MS[cache.ttl]
      const isRed = left <= ttl * CACHE_RED_SHARE
      const isYellow = !isRed && left <= ttl * CACHE_YELLOW_SHARE
      const time = left <= 0 ? 'cold' : `${Math.ceil(left / 60_000)}m`
      add(
        `${ITEM_GAP}${ICON.cache}  ${label('Cache')}${time.padEnd(WIDTH.cache)}`,
        isRed ? COLOR.red : isYellow ? COLOR.yellow : COLOR.subtext0,
        isRed,
      )
    }
  }

  if (step < 5) {
    const cost = live.cost?.usd ?? 0
    add(`${ITEM_GAP}${`$${cost.toFixed(2)}`.padEnd(WIDTH.cost)}`, cost > 0 ? COLOR.subtext0 : COLOR.overlay0)
  }

  if (step < 7) {
    const usageColor = weekly === null ? COLOR.overlay0 : COLOR.subtext0
    const value = weekly?.text ?? PLACEHOLDER
    add(GROUP_GAP)
    add(`${ICON.usage}  ${label('usage')}`, usageColor, false, USAGE_URL)

    if (meterWidth > 0) {
      runs.push(...meter(weekly?.percent ?? 0, meterWidth, COLOR.mauve, USAGE_URL))
      add(' ', usageColor, false, USAGE_URL)
    }

    add(value, usageColor, false, USAGE_URL)
    add(''.padEnd(WIDTH.usage - value.length))
  }

  if (step < 6) {
    const time = last === null ? PLACEHOLDER : duration((last.endedAt ?? now) - last.startedAt)
    const isRunning = last !== null && last.endedAt === null
    add(`${GROUP_GAP}${ICON.timer}  ${label('Turn')}${time.padEnd(WIDTH.turn)}`, isRunning ? COLOR.subtext0 : COLOR.overlay0)
  }

  add(' ')

  return runs
}

// 84000 -> 84k, 1000000 -> 1M, as starship's claude_context module.
export function tokens(count: number) {
  if (count < 1000) {
    return String(count)
  }

  if (count < 1_000_000) {
    return `${Math.round(count / 1000)}k`
  }

  return `${Number((count / 1_000_000).toFixed(1))}M`
}

export function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))

  if (seconds < 60) {
    return `${seconds}s`
  }

  const minutes = Math.floor(seconds / 60)

  if (minutes < 60) {
    return `${minutes}m ${seconds % 60}s`
  }

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
