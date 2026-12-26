// Check by hand (docs/RUNNING.md has the launch): with `--permission-mode default` and
// `--output-format stream-json --verbose`, ask it to load the `tui-dev:tui-drive` skill and quote its
// `Wrapper:` line. The answer holds the path, and the result event lists no `permission_denials`.

import type { Register, ToolCheckResult } from 'claude-code'

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user, or from another mod, stays.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting && !verdict.plugin

export const register: Register = on => {
  // The skill's allowed-tools make the engine ask before it loads the skill, and in the default
  // mode of a headless run nobody can answer, so the skill never loads.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && skill === 'tui-dev:tui-drive' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))
}
