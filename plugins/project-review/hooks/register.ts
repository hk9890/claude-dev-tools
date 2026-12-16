import type { Register } from 'claude-code'

// The reviewer agent's read-only contract forbids a change to git state, and a replay showed the
// agent run `git checkout` anyway to read another revision. This guard holds the git half of the
// contract in that agent and in every agent it starts; its frontmatter takes Edit, Write and
// NotebookEdit away.
const REVIEWER = /^(?:project-review:)?project-reviewer$/

const DENY_REASON =
  'The project-review reviewer is read-only: it never changes git state, so it never checks out, resets, stashes, commits, fetches or moves a ref, and neither does an agent it starts. Read another revision without moving the checkout: `git show <rev>:<path>`, `git grep <pattern> <rev>`, `git ls-tree -r --name-only <rev>`, `git diff <a>...<b>`, `git log <rev>`. Report a check that needs another checkout as could not run. The guard also denies a git write it finds only in quoted text: write that text to a file and pass the file.'

// Subcommands that change the checkout, the index, a ref or the object store, whatever their
// arguments. Others change state only in some forms: those are read in `writes`.
const ALWAYS_WRITES = new Set([
  'add', 'am', 'checkout', 'checkout-index', 'cherry-pick', 'clean', 'clone', 'commit',
  'commit-tree', 'fast-import', 'fetch', 'filter-branch', 'gc', 'index-pack', 'init',
  'maintenance', 'merge', 'mktag', 'mktree', 'mv', 'pack-refs', 'prune', 'pull', 'push',
  'read-tree', 'rebase', 'repack', 'reset', 'restore', 'revert', 'rm', 'stage', 'switch',
  'unpack-objects', 'update-index', 'update-ref', 'write-tree',
])

// Subcommands that write where their action, the first word that is no flag, names a write.
const WRITE_ACTIONS: Record<string, string[]> = {
  reflog: ['expire', 'delete', 'drop'],
  refs: ['migrate'],
  remote: ['add', 'remove', 'rm', 'rename', 'set-url', 'set-head', 'set-branches', 'prune', 'update'],
  rerere: ['forget', 'clear', 'gc'],
}

// Subcommands that write unless their action names a read; `undefined` is no action. A bare
// `git notes` lists, a bare `git submodule` shows the status and a bare `git bisect` prints its
// usage; a bare `git stash` saves the work. `submodule foreach` runs any command, so it is no read.
const READ_ACTIONS: Record<string, (string | undefined)[]> = {
  bisect: [undefined, 'log', 'visualize', 'view', 'terms'],
  notes: [undefined, 'list', 'show'],
  'sparse-checkout': [undefined, 'list'],
  stash: ['list', 'show'],
  submodule: [undefined, 'status', 'summary'],
  worktree: [undefined, 'list'],
}

// `git apply` writes unless it only reports; `--apply` makes a report apply the patch too.
const APPLY_REPORT_FLAG = /^--(?:check|stat|numstat|summary)$/

// `git config` writes with a write flag or action, or with a key and a value, unless it reads.
const CONFIG_WRITE_FLAG = /^(?:--(?:unset|unset-all|add|replace-all|rename-section|remove-section|edit)|-e)$/
const CONFIG_WRITE_ACTIONS = ['set', 'unset', 'rename-section', 'remove-section', 'edit']
const CONFIG_READ_ACTIONS = ['get', 'list', 'get-regexp', 'get-urlmatch', 'get-color', 'get-colorbool']
const CONFIG_READ_FLAG = /^(?:--(?:get|get-all|get-regexp|get-urlmatch|get-color|get-colorbool|list)|-l)$/
const CONFIG_VALUE_OPTION = /^(?:-f|--file|--blob|--type|--default)$/

// A `branch` or `tag` call that only lists: no positional name, or a list flag that makes the
// name a filter. A write flag makes it a write whatever else it holds. `-a` lists every branch
// but annotates a tag, so each has its own flags; a combined short flag (`-ln`) is read letter
// by letter, and the value of a value flag (`--sort x`) is no name.
const REF_FLAGS = {
  branch: {
    write: /^-[a-zA-Z]*[dDmMcCfu]|^--(?:delete|move|copy|force|set-upstream-to|unset-upstream|edit-description)\b/,
    list: /^-[a-zA-Z]*[alrv]|^--(?:list|all|remotes|show-current|contains|no-contains|merged|no-merged|points-at|verbose)\b/,
  },
  tag: {
    write: /^-[a-zA-Z]*[asumFfd]|^--(?:annotate|sign|local-user|message|file|force|delete)\b/,
    list: /^-[a-zA-Z]*[lvn]|^--(?:list|verify|contains|no-contains|merged|no-merged|points-at)\b/,
  },
}
const REF_VALUE_OPTION = /^--(?:sort|format|color|column|contains|no-contains|merged|no-merged|points-at)$/

// The action: the first word that is neither a flag nor the value of `--ref`.
const firstAction = (args: string[]) => args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '--ref')

function writes(sub: string, args: string[]) {
  if (ALWAYS_WRITES.has(sub)) {
    return true
  }

  if (sub === 'replace') {
    return !args.some(a => a === '-l' || a === '--list') && args.length > 0
  }

  if (sub in WRITE_ACTIONS) {
    return WRITE_ACTIONS[sub].includes(firstAction(args) ?? '')
  }

  if (sub in READ_ACTIONS) {
    return !READ_ACTIONS[sub].includes(firstAction(args))
  }

  if (sub === 'apply') {
    return args.includes('--apply') || !args.some(a => APPLY_REPORT_FLAG.test(a))
  }

  if (sub === 'hash-object') {
    return args.includes('-w')
  }

  if (sub === 'symbolic-ref') {
    return args.includes('-d') || args.includes('--delete') || args.filter(a => !a.startsWith('-')).length >= 2
  }

  if (sub === 'config') {
    const positional = args.filter((a, i) => !a.startsWith('-') && !CONFIG_VALUE_OPTION.test(args[i - 1] ?? ''))

    if (CONFIG_WRITE_ACTIONS.includes(positional[0]) || args.some(a => CONFIG_WRITE_FLAG.test(a))) {
      return true
    }

    return !CONFIG_READ_ACTIONS.includes(positional[0]) && !args.some(a => CONFIG_READ_FLAG.test(a)) && positional.length >= 2
  }

  if (sub === 'branch' || sub === 'tag') {
    const flags = REF_FLAGS[sub]
    const names = args.filter((a, i) => !a.startsWith('-') && !REF_VALUE_OPTION.test(args[i - 1] ?? ''))

    return args.some(a => flags.write.test(a)) || (!args.some(a => flags.list.test(a)) && names.length > 0)
  }

  return false
}

// `gh pr checkout` and `gh repo sync` move the checkout as `git checkout` does.
const GH_WRITES = [['pr', 'checkout'], ['repo', 'sync']]

const GIT = /(?:^|\/)git$/
const GH = /(?:^|\/)gh$/
// Global options that take the next word as their value.
const GIT_VALUE_OPTION = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--attr-source)$/
const SUBSTITUTION = /\$\(([^()]*)\)|`([^`]*)`/
// A command ends at a separator, a pipe or a newline; inside one, these split words.
const SEPARATOR = /[;&|\n]+/
const BREAK = /[\s(){}<>!]+/

// The command lines the shell runs: the line itself, with a backslash-newline joined and each
// command substitution in it read as a line of its own, innermost first.
function commandLines(command: string) {
  const lines: string[] = []
  let text = command.replace(/\\\r?\n/g, ' ')

  for (let match = SUBSTITUTION.exec(text); match; match = SUBSTITUTION.exec(text)) {
    lines.push(match[1] ?? match[2])
    text = `${text.slice(0, match.index)} X ${text.slice(match.index + match[0].length)}`
  }

  return [...lines, text]
}

// Each git or gh call of the command that changes git state. It prefers a false deny to a missed
// write: it reads every `git` word as a call, in quoted text, comments and heredocs too, and the
// deny tells a reviewer that only names a write in text how to pass that text. A command another
// program runs from a file passes: the guard catches a reviewer's mistake, not an agent set on
// getting around it.
function gitWrites(command: string) {
  const found: string[] = []

  // A format atom such as `%(refname:short)` is one word, not a subshell.
  const segments = commandLines(command).flatMap(line => line.replace(/%\([^)]*\)/g, '%').split(SEPARATOR))

  for (const segment of segments) {
    const words = segment.split(BREAK).map(w => w.replace(/["'\\]/g, '')).filter(Boolean)

    words.forEach((word, start) => {
      if (GH.test(word) && GH_WRITES.some(([noun, verb]) => words[start + 1] === noun && words[start + 2] === verb)) {
        found.push(`gh ${words[start + 1]} ${words[start + 2]}`)
      }

      if (!GIT.test(word)) {
        return
      }

      let at = start + 1
      while (at < words.length && words[at].startsWith('-')) {
        // `--git-dir=$(...)` leaves `--git-dir=` with its value in the next word.
        at += GIT_VALUE_OPTION.test(words[at]) || words[at].endsWith('=') ? 2 : 1
      }

      const sub = words[at]
      const args: string[] = []
      for (let i = at + 1; i < words.length && !GIT.test(words[i]) && !GH.test(words[i]); i++) {
        args.push(words[i])
      }

      if (sub !== undefined && writes(sub, args)) {
        found.push(`git ${sub}`)
      }
    })
  }

  return found
}

export const register: Register = on => {
  // A reviewer, or an agent a reviewer started, that `$.agent.list()` does not name: a workflow
  // agent started with the reviewer type, or a child of one. The spawn records it; a reload
  // forgets it, and the list still names every agent the Agent tool started. This plugin's own
  // workflows start their agents with no type, so their prompt alone holds them to the contract.
  const reviewers = new Set<string>()

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    const underReviewer = REVIEWER.test(e.subagentType) || (e.parentAgentId !== undefined && reviewers.has(e.parentAgentId))

    if (underReviewer && result.agentId !== undefined) {
      reviewers.add(result.agentId)
    }

    return result
  })

  on('tool.call', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    if (e.agentId === undefined || gitWrites(e.command ?? '').length === 0) {
      return next(e)
    }

    // The calling agent, or an agent above it, is a reviewer.
    const agents = new Map((await $.agent.list()).map(agent => [agent.id, agent]))
    const seen = new Set<string>()
    let id: string | undefined = e.agentId
    let isReviewer = false

    while (id !== undefined && !seen.has(id) && !isReviewer) {
      seen.add(id)
      isReviewer = reviewers.has(id) || REVIEWER.test(agents.get(id)?.type ?? '')
      id = agents.get(id)?.parentId
    }

    return isReviewer ? { deny: DENY_REASON } : next(e)
  // Where the agent lookup fails, the command passes: the guard catches a reviewer's mistake,
  // and a deny on a failed lookup would stop every other agent's git writes too.
  }).catch(($, e, next) => (next.called ? Promise.reject(next.error) : next(e)))
}
