export type StatusGit = {
  branch: string
  isLinkedWorktree: boolean
  // Changed or untracked files while the default branch is checked out.
  isDirtyDefault: boolean
  // The branch on GitHub; the repository's page on the default branch; null off GitHub.
  link: string | null
}

export type StatusPlace = {
  host: string
  osIcon: string
  user: string | null
  // The working directory, absolute; dir is its short form.
  path: string
  dir: string
  // null outside a git working copy.
  git: StatusGit | null
}

export type StatusUsage = {
  text: string
  // null for a spend limit, a stale reading or a limit with no used_pct: no meter.
  percent: number | null
}

export type StatusTurn = {
  startedAt: number
  endedAt: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'status-line': {
      place: StatusPlace | null
      usage: StatusUsage | null
      turn: StatusTurn | null
      // null before the first main-loop step; '' where that step sent no level.
      effort: string | null
    }
  }
}
