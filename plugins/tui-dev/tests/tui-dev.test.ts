import { expect, test } from 'claude-code/testing'
import type { ToolCheckResult } from 'claude-code'

const ASK: ToolCheckResult = { decision: 'ask' }

test('the tui-dev:tui-drive skill loads without a question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-dev:tui-drive' } })

  expect(verdict.decision).toBe('allow')
})

test('another skill keeps its question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-drive' } })

  expect(verdict.decision).toBe('ask')
})

test('an ask rule of the user on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', rule: 'Skill(tui-dev:tui-drive)' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-dev:tui-drive' } })

  expect(verdict.decision).toBe('ask')
})

test('the question of another mod on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', plugin: 'guard@inline' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-dev:tui-drive' } })

  expect(verdict.decision).toBe('ask')
})
