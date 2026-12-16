import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionUsage } from 'claude-code'

import { duration, githubRepo, modelName, shortDir, tokens } from '../hooks/register'
import type { StatusPlace, StatusTurn, StatusUsage } from '../types'

const NOW = 1_000_000_000

const PLACE: StatusPlace = {
  host: 'hako-workstation',
  osIcon: '',
  user: 'hk9890',
  path: '/home/hans/dev/github/claude-dev-tools',
  dir: '…/github/claude-dev-tools',
  git: {
    branch: 'feat/status-line',
    isLinkedWorktree: false,
    isDirtyDefault: false,
    link: 'https://github.com/hk9890/claude-dev-tools/tree/feat/status-line',
  },
}

const LIVE: SessionUsage = {
  startedAt: NOW - 600_000,
  context: { tokens: 84_000, window: 1_000_000, percent: 8 },
  rateLimits: [],
  cost: { usd: 1.92 },
  promptCache: { isWarm: true, expiresAt: NOW + 25 * 60_000, ttl: '1h' },
} as SessionUsage

type Seed = {
  place?: StatusPlace | null
  usage?: StatusUsage | null
  turn?: StatusTurn | null
  effort?: string | null
  live?: SessionUsage
}

// Stands for the engine: the session's figures, the model, the clock and the stored values.
function host(on: On, seed: Seed = {}) {
  const values: Record<string, unknown> = {
    place: PLACE,
    usage: { text: '17%', percent: 17 },
    turn: { startedAt: NOW - 133_000, endedAt: NOW },
    effort: 'high',
    ...seed,
  }
  on('session.usage', () => ({ value: (values.live as SessionUsage | undefined) ?? LIVE }))
  on('session.id', () => ({ value: 'f7deedee-56fb-4eb1-8161-c21ba9b32916' }))
  on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }))
  on('clock.now', () => ({ value: NOW }))
  on('state.get', ($, e) => ({ value: { value: values[e.key], version: 1 } }))

  // A test changes what the engine answers by writing here between two drawings.
  return values
}

function statusLine(columns: number, maxRows = 2) {
  return {
    plugin: 'status-line',
    component: 'StatusLine',
    surface: 'terminal',
    props: { text: null, isManaged: false, isWorking: false, maxRows, columns },
  } as const
}

async function rowTexts($: Engine, columns: number, maxRows = 2) {
  const ui = await $.ui.mount(statusLine(columns, maxRows))
  // The test view counts a Link's href as text; the terminal draws only its children.
  const hrefs = (await ui.findAll({ type: 'Link' })).map(link => String(link.props.href))
  const shown = (text: string) => hrefs.reduce((rest, href) => rest.replace(href, ''), text)
  // A row is a Text of runs: keep the Texts no other Text holds.
  const all = (await ui.findAll({ type: 'Text' })).map(found => shown(found.text ?? ''))
  const texts = all.filter(text => !all.some(other => other !== text && other.includes(text)))
  // The mod takes the place of a statusLine command's output.
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()

  return texts
}

test('a wide terminal shows every field with labels and meters', async ($, on) => {
  host(on)
  const [place, session] = await rowTexts($, 160)

  expect(place).toContain('hako-workstation')
  expect(place).toContain('hk9890')
  expect(place).toContain('…/github/claude-dev-tools')
  expect(place).toContain('feat/status-line')
  expect(place).toContain('f7deedee')
  expect(place).not.toContain('f7deedee-')
  expect(session).toContain('Opus 5.5 (high)')
  expect(session).toContain('Context ━')
  expect(session).toContain('━ 8% 84k/1M')
  expect(session).toContain('Cache 25m')
  expect(session).toContain('$1.92')
  expect(session).toContain('usage ━')
  expect(session).toContain('Turn 2m 13s')
})

test('a narrow terminal drops the meters and labels before any field', async ($, on) => {
  host(on)
  const [, session] = await rowTexts($, 80)

  expect(session).not.toContain('━')
  expect(session).not.toContain('Context')
  expect(session).toContain('8%')
  expect(session).toContain('25m')
  expect(session).toContain('$1.92')
  expect(session).toContain('17%')
  expect([...(session ?? '')].length).toBeLessThanOrEqual(80)
})

// The columns where each icon of the row sits.
function iconColumns(row: string) {
  return [...row].flatMap((char, column) => (/[\uE000-\uF8FF]/.test(char) ? [column] : []))
}

test('the fields stay in place while the values change', async ($, on) => {
  const values = host(on, {
    turn: null,
    usage: null,
    live: { ...LIVE, cost: undefined, promptCache: undefined, context: { window: 1_000_000 } } as SessionUsage,
  })
  const widths = [160, 120, 100, 80, 60]
  const start: string[][] = []

  for (const columns of widths) {
    start.push(await rowTexts($, columns))
  }

  Object.assign(values, {
    usage: { text: '99%', percent: 99 },
    turn: { startedAt: NOW - 3_599_000, endedAt: null },
    live: { ...LIVE, cost: { usd: 12.5 }, context: { tokens: 912_000, window: 1_000_000, percent: 91 }, promptCache: { isWarm: false, ttl: '1h' } },
  })
  const busy: string[][] = []

  for (const columns of widths) {
    busy.push(await rowTexts($, columns))
  }

  busy.forEach((rows, index) => {
    expect(iconColumns(rows[1] ?? '')).toEqual(iconColumns(start[index]?.[1] ?? ''))
    expect([...(rows[1] ?? '')].length).toBe([...(start[index]?.[1] ?? '')].length)
  })
})

test('the cache colour follows the share of its TTL left, for a 5-minute cache too', async ($, on) => {
  const values = host(on)
  const colors: unknown[] = []

  for (const left of [4 * 60_000, 60_000, 20_000]) {
    values.live = { ...LIVE, promptCache: { isWarm: true, expiresAt: NOW + left, ttl: '5m' } }
    const ui = await $.ui.mount(statusLine(160))
    const field = `Cache ${Math.ceil(left / 60_000)}m`
    // The innermost Text that holds the field is its run.
    const [cache] = (await ui.findAll({ type: 'Text' }))
      .filter(found => (found.text ?? '').includes(field))
      .sort((a, b) => (a.text ?? '').length - (b.text ?? '').length)
    colors.push(cache?.props.color)
    await ui.unmount()
  }

  expect(colors).toEqual(['#a6adc8', '#f9e2af', '#f38ba8'])
})

test('a narrow terminal drops the session id before the other fields of row 1', async ($, on) => {
  host(on)
  const [place] = await rowTexts($, 80)

  expect(place).not.toContain('f7deedee')
  expect(place).toContain('hk9890')
  expect(place).toContain('feat/status-line')
})

test('user, folder, branch and usage are links, each a whole field', async ($, on) => {
  host(on)
  const ui = await $.ui.mount(statusLine(160))
  const links = (await ui.findAll({ type: 'Link' })).map(link => {
    const href = String(link.props.href)

    return [href, link.text.replace(href, '')]
  })
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()

  expect(links).toEqual([
    ['https://github.com/hk9890', '\uF408  hk9890'],
    ['file:///home/hans/dev/github/claude-dev-tools', '\uF07C  …/github/claude-dev-tools'],
    ['https://github.com/hk9890/claude-dev-tools/tree/feat/status-line', '\uF418  feat/status-line \uF46D '],
    ['https://claude.ai/settings/usage', '\uF463  usage ━━━━━━━━━━ 17%'],
  ])
})

test('a branch off GitHub is no link', async ($, on) => {
  host(on, { place: { ...PLACE, git: { ...PLACE.git!, link: null } } })
  const ui = await $.ui.mount(statusLine(160))
  const hrefs = (await ui.findAll({ type: 'Link' })).map(link => link.props.href)
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()

  expect(hrefs).toEqual(['https://github.com/hk9890', 'file:///home/hans/dev/github/claude-dev-tools', 'https://claude.ai/settings/usage'])
})

test('one row shows the session alone', async ($, on) => {
  host(on)
  const rows = await rowTexts($, 160, 1)

  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain('Opus 5.5')
})

test('before the first response cache, cost and timer show placeholders', async ($, on) => {
  host(on, { turn: null, live: { ...LIVE, cost: undefined, promptCache: undefined, context: { window: 1_000_000 } } as SessionUsage })
  const [, session] = await rowTexts($, 160)

  expect(session).toContain('━ 0% 0/1M')
  expect(session).toContain('Cache --')
  expect(session).toContain('$0.00')
  expect(session).toContain('Turn --')
})

test('without the usage script the weekly window of the session shows', async ($, on) => {
  host(on, { usage: null, live: { ...LIVE, rateLimits: [{ kind: 'seven_day', percentUsed: 42.7 }] } as SessionUsage })
  const [, session] = await rowTexts($, 160)

  expect(session).toContain('usage ━')
  expect(session).toContain(' 42%')
})

test('the helpers format as the starship line did', () => {
  expect(modelName('claude-opus-5-5[1m]')).toBe('Opus 5.5')
  expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(modelName('claude-sonnet-4-20250514')).toBe('Sonnet 4')
  expect(modelName('some-model')).toBe('some-model')
  expect(shortDir('/home/hans/dev/github/claude-dev-tools', '/home/hans')).toBe('…/github/claude-dev-tools')
  expect(shortDir('/home/hans/Downloads', '/home/hans')).toBe('~/Downloads')
  expect(shortDir('/tmp', '/home/hans')).toBe('/tmp')
  expect(tokens(0)).toBe('0')
  expect(tokens(84_000)).toBe('84k')
  expect(tokens(1_000_000)).toBe('1M')
  expect(duration(133_000)).toBe('2m 13s')
  expect(githubRepo('git@github.com:hk9890/claude-dev-tools.git')).toBe('https://github.com/hk9890/claude-dev-tools')
  expect(githubRepo('https://github.com/hk9890/claude-dev-tools')).toBe('https://github.com/hk9890/claude-dev-tools')
  expect(githubRepo('ssh://git@github.com/hk9890/claude-dev-tools.git')).toBe('https://github.com/hk9890/claude-dev-tools')
  expect(githubRepo('git@gitlab.com:hk9890/claude-dev-tools.git')).toBeNull()
  expect(githubRepo(null)).toBeNull()
})
