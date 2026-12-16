import type { Register } from 'claude-code'

// The reviewer agent's read-only contract forbids a change to git state, and a replay showed the
// agent run `git checkout` anyway to read another revision. This guard holds the git half of the
// contract in that agent alone; its frontmatter takes Edit, Write and NotebookEdit away.
const REVIEWER = /^(?:project-review:)?project-reviewer$/

const DENY_REASON =
  'The project-review reviewer is read-only: it never changes git state, so it never checks out, resets, stashes, commits, fetches or moves a ref. Read another revision without moving the checkout: `git show <rev>:<path>`, `git grep <pattern> <rev>`, `git ls-tree -r --name-only <rev>`, `git diff <a>...<b>`, `git log <rev>`. Report a check that needs another checkout as could not run.'

// Subcommands that change the checkout, the index, a ref or the object store, whatever their
// arguments. A few others change state only in some forms: those are read in `writes`.
const ALWAYS_WRITES = new Set([
  'add', 'am', 'checkout', 'checkout-index', 'cherry-pick', 'clean', 'clone', 'commit',
  'commit-tree', 'fetch', 'filter-branch', 'gc', 'init', 'maintenance', 'merge', 'mv', 'pack-refs',
  'prune', 'pull', 'push', 'read-tree', 'rebase', 'repack', 'replace', 'reset', 'restore', 'revert',
  'rm', 'sparse-checkout', 'stage', 'switch', 'update-index', 'update-ref',
])

// Subcommands whose first word names a write.
const WRITE_ACTIONS: Record<string, string[]> = {
  reflog: ['expire', 'delete'],
  remote: ['add', 'remove', 'rm', 'rename', 'set-url', 'set-head', 'set-branches', 'prune', 'update'],
}

// Subcommands that write unless their first word names a read. A bare `git notes` lists, a bare
// `git submodule` shows the status and a bare `git bisect` prints its usage; a bare `git stash`
// saves the work.
const READ_ACTIONS: Record<string, (string | undefined)[]> = {
  bisect: [undefined, 'log', 'visualize', 'view', 'terms'],
  notes: [undefined, 'list', 'show'],
  stash: ['list', 'show'],
  submodule: [undefined, 'status', 'summary', 'foreach'],
}

// `git apply` writes unless it only reports; `git hash-object` writes only with -w;
// `git symbolic-ref` reads a ref unless it is given a target or -d.
const APPLY_REPORT_FLAG = /^--(?:check|stat|numstat|summary)$/

// `git config` writes with one of these, with a write action, or with a key and a value.
const CONFIG_WRITE_FLAG = /^(?:--(?:unset|unset-all|add|replace-all|rename-section|remove-section|edit)|-e)$/
const CONFIG_READ_ACTIONS = ['get', 'list', 'get-regexp', 'get-urlmatch']
const CONFIG_READ_FLAG = /^(?:--(?:get|get-all|get-regexp|get-urlmatch|list)|-l)$/
const CONFIG_VALUE_OPTION = /^(?:-f|--file|--blob|--type|--default)$/

// A `branch` or `tag` call that only lists: no positional name, or a list flag that makes the
// name a filter. A write flag makes it a write whatever else it holds. `-a` lists every branch
// but annotates a tag, so each subcommand has its own flags.
const REF_FLAGS = {
  branch: {
    write: /^(?:-[dDmMcCfu]|--(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description)(?:=.*)?)$/,
    list: /^(?:-[alr]|-vv?|--(?:list|all|remotes|show-current|contains|no-contains|merged|no-merged|points-at|verbose)(?:=.*)?)$/,
  },
  tag: {
    write: /^(?:-[asumFfd]|--(?:annotate|sign|local-user|message|file|force|delete)(?:=.*)?)$/,
    list: /^(?:-[lv]|-n\d*|--(?:list|verify|contains|no-contains|merged|no-merged|points-at)(?:=.*)?)$/,
  },
}

function writes(sub: string, args: string[]) {
  if (ALWAYS_WRITES.has(sub)) {
    return true
  }

  if (sub in READ_ACTIONS) {
    return !READ_ACTIONS[sub].includes(args[0])
  }

  if (sub === 'apply') {
    return !args.some(a => APPLY_REPORT_FLAG.test(a))
  }

  if (sub === 'hash-object') {
    return args.includes('-w')
  }

  if (sub === 'symbolic-ref') {
    return args.includes('-d') || args.includes('--delete') || args.filter(a => !a.startsWith('-')).length >= 2
  }

  // A bare `git worktree` only prints its usage.
  if (sub === 'worktree') {
    return args[0] !== undefined && args[0] !== 'list'
  }

  if (sub in WRITE_ACTIONS) {
    return WRITE_ACTIONS[sub].includes(args[0])
  }

  if (sub === 'config') {
    const positional = args.filter((a, i) => !a.startsWith('-') && !CONFIG_VALUE_OPTION.test(args[i - 1] ?? ''))

    const reads = CONFIG_READ_ACTIONS.includes(positional[0]) || args.some(a => CONFIG_READ_FLAG.test(a))

    return !reads && (args.some(a => CONFIG_WRITE_FLAG.test(a)) || positional.length >= 2)
  }

  if (sub === 'branch' || sub === 'tag') {
    const flags = REF_FLAGS[sub]

    return args.some(a => flags.write.test(a)) || (!args.some(a => flags.list.test(a)) && args.some(a => !a.startsWith('-')))
  }

  return false
}

// Text that runs nothing: a heredoc body, a quoted string, a comment. A quoted string stays one
// word so that `git log --grep "checkout"` keeps its subcommand.
const HEREDOC_BODY = /((?<!<)<<-?[ \t]*(["']?)([\w-]+)\2.*\n)[\s\S]*?^[ \t]*\3$/gm
const QUOTED = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g
const COMMENT = /(?<=^|\s)#.*/gm
const SEPARATOR = /\$\(|[;&|()`\n]/
const LEADING = /^(?:\w+=\S*|command|env|nohup|sudo|time|timeout|xargs|-\S+|\d\S*)$/
const GIT = /(?:^|\/)git$/
// Global options that take the next word as their value.
const GIT_VALUE_OPTION = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env)$/

// Each git call of the command line that changes git state. Best effort: it reads the line as
// written, and a command another program runs (`sh -c '...'`, a script) passes. It catches a
// reviewer's mistake, not an agent set on getting around it.
function gitWrites(command: string) {
  const text = command.replace(HEREDOC_BODY, '$1').replace(QUOTED, 'Q').replace(COMMENT, '')
  const found: string[] = []

  for (const segment of text.split(SEPARATOR)) {
    const words = segment.trim().split(/\s+/).filter(Boolean)
    let at = 0

    while (at < words.length && LEADING.test(words[at])) {
      at++
    }

    if (!GIT.test(words[at] ?? '')) {
      continue
    }

    at++
    while (at < words.length && words[at].startsWith('-')) {
      at += GIT_VALUE_OPTION.test(words[at]) ? 2 : 1
    }

    const sub = words[at]

    if (sub !== undefined && writes(sub, words.slice(at + 1))) {
      found.push(sub)
    }
  }

  return found
}

export const register: Register = on => {
  // A workflow agent started with the reviewer type carries an id that `$.agent.list()` does not
  // name: the spawn records it. A reload forgets it, and the list still names every reviewer the
  // Agent tool started. This plugin's own workflows start their agents with no type, so their
  // prompt alone holds them to the contract.
  const reviewers = new Set<string>()

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)

    if (REVIEWER.test(e.subagentType) && result.agentId !== undefined) {
      reviewers.add(result.agentId)
    }

    return result
  })

  on('tool.call', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    if (e.agentId === undefined || gitWrites(e.command ?? '').length === 0) {
      return next(e)
    }

    const isReviewer = reviewers.has(e.agentId) || (await $.agent.list()).some(agent => agent.id === e.agentId && REVIEWER.test(agent.type))

    return isReviewer ? { deny: DENY_REASON } : next(e)
  // Where the agent lookup fails, the command passes: the guard catches a reviewer's mistake,
  // and a deny on a failed lookup would stop every other agent's git writes too.
  }).catch(($, e, next) => (next.called ? Promise.reject(next.error) : next(e)))
}
