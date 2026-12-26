// Check by hand (docs/RUNNING.md has the launch): it needs a werft with `werft run`, as the skill
// stops on an older one. Use `--permission-mode default` and `--output-format stream-json --verbose`.
//   - Ask for "Get a VM and run uname -a in it. Keep it running." The result event lists no
//     `permission_denials`; after the exit the debug file has `$.process.run (werft): sh with`, and
//     `werft --json leases` lists no lease whose owner is `claude-<session id>`.
//   - For the desktop commands, ask for "Get a VM with its desktop logged in, run uname -a in it,
//     take a screenshot and say what it shows." The result event lists no `permission_denials`, and
//     the answer describes the screen.

import type { EngineInterface, FsStat, ProcessRunResult, Register, ToolCheckResult } from 'claude-code'

import { type AgentCommand, agentCommand, namesWerft, type Surface, surfaceIn } from './agent-commands'

// A release takes longer than the session end allows, so it runs in a session of its own with its
// output closed, and `sh` returns at once: only a missing werft can still answer. It releases
// each owner it is given, and a failed release runs once more, as the werft guide says.
// Outside the exit codes of werft itself.
const WERFT_MISSING = 99
const RELEASE = `werft --json release --owner "$o"`
const DETACHED_RELEASE = `command -v werft >/dev/null || exit ${WERFT_MISSING}; exec setsid -f sh -c 'for o; do ${RELEASE} || ${RELEASE}; done' sh "$@" </dev/null >/dev/null 2>&1`

type Lease = { id: string; owner: string; ssh_config: string }

// The owner that the werft skill gives every lease of a session. The mod gives a lease of a
// subagent the owner of that agent, so a subagent cannot release the leases of another agent by
// id; the main agent can release them all, the leases its subagents hand back included.
const ownerOf = (sessionId: string, agentId?: string) => (agentId ? `claude-${sessionId}-${agentId}` : `claude-${sessionId}`)

// A werft lease, read without the surface: werft takes only boolean flags before the command, so
// the first word after `werft` that is no flag names it.
function isLease(command: string): boolean {
  const [first, ...rest] = command.trim().split(/\s+/)
  return first === 'werft' && rest.find(word => !word.startsWith('-')) === 'lease'
}

// Each word of a command that is the owner, alone or after a flag's `=`.
const wordsNaming = (owner: string) => new RegExp(`(?<=[\\s=])${owner.replace(/[^A-Za-z0-9_-]/g, '\\$&')}(?=\\s|$)`, 'g')

// The subagents of each session that leased, whose owners the session end releases. A hot reload
// of the mod forgets them; their leases then live until they expire.
const leasingAgents = new Map<string, Set<string>>()

// A werft that cannot list, or lists what is not a JSON list, lists no lease.
function leasesIn(listed: ProcessRunResult): Lease[] {
  try {
    const leases: unknown = listed.exitCode === 0 ? JSON.parse(listed.stdout) : []
    return Array.isArray(leases) ? (leases as Lease[]) : []
  } catch {
    return []
  }
}

// The commands and flags of the installed werft, read on each check so that a new werft counts at
// once. Where it shows none, every werft command asks.
const surfaceOf = ($: EngineInterface): Promise<Surface | undefined> =>
  $.process.run(['werft', '--json', 'help'], { cwd: '/', timeoutMs: 10_000 }).then(shown => (shown.exitCode === 0 ? surfaceIn(shown.stdout) : undefined))

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user, or from another mod, stays.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting && !verdict.plugin

// More entries than a tree an agent copies into a lease holds; past it the copy keeps its question.
const TREE_LIMIT = 10_000

type Landing = { kind: FsStat['kind']; realPath: string }

// What a path leads to and where it lands, every link resolved; undefined where it leads nowhere.
const resolved = ($: EngineInterface, path: string): Promise<Landing | undefined> =>
  $.fs.stat(path, { resolve: true }).then(
    ({ kind, realPath }: FsStat) => (realPath === undefined ? undefined : { kind, realPath }),
    () => undefined,
  )

const isUnder = (path: string, edge: string) => path === edge || path.startsWith(edge.endsWith('/') ? edge : `${edge}/`)

// Whether each path the command reads on this host lands in the project, or in the directory the
// session runs in where no link leads there, and, under the tree it copies whole, each link too: a
// link in the working tree may lead to a file anywhere on this host.
async function readsOnlyTheProject($: EngineInterface, command: AgentCommand): Promise<boolean> {
  const { reads, tree } = command

  if (!reads) {
    return true
  }

  // The shell resolves the command's relative paths against the directory the session runs in.
  const [root, cwd] = await Promise.all([$.session.root(), $.session.cwd()])
  const [rootLanding, cwdLanding] = await Promise.all([resolved($, root), resolved($, cwd)])
  // A working directory reached through a link would make the link's target part of the project.
  const edges = [rootLanding?.realPath, cwdLanding?.realPath === cwd ? cwd : undefined].filter(edge => edge !== undefined)
  const isInside = (landing: Landing | undefined) => landing !== undefined && edges.some(edge => isUnder(landing.realPath, edge))

  const landings = await Promise.all(reads.map(path => resolved($, `${cwd}/${path}`)))

  if (!landings.every(isInside)) {
    return false
  }

  const top = tree === undefined ? undefined : landings[reads.indexOf(tree)]
  const walked = new Set<string>()
  let level = top?.kind === 'dir' ? [top.realPath] : []
  let entries = 0

  while (level.length > 0) {
    const dirs = [...new Set(level)].filter(dir => !walked.has(dir))
    dirs.forEach(dir => walked.add(dir))
    const listings = await Promise.all(dirs.map(dir => $.fs.list(dir).then(listed => ({ dir, listed }))))
    entries += listings.reduce((sum, { listed }) => sum + listed.length, 0)

    if (entries > TREE_LIMIT) {
      return false
    }

    const links = await Promise.all(
      listings.flatMap(({ dir, listed }) => listed.filter(entry => entry.isLink).map(entry => resolved($, `${dir}/${entry.name}`))),
    )

    if (!links.every(isInside)) {
      return false
    }

    level = [
      ...listings.flatMap(({ dir, listed }) => listed.filter(entry => !entry.isLink && entry.kind === 'dir').map(entry => `${dir}/${entry.name}`)),
      ...links.flatMap(link => (link?.kind === 'dir' ? [link.realPath] : [])),
    ]
  }

  return true
}

// A screenshot werft saves in the lease directory, the folder of the lease's ssh_config.
const SCREENSHOT = /^screen-[0-9.-]+\.png$/

// Whether a path is a screenshot file, no link on its way, in the directory of a live lease.
async function isScreenshotOfALease($: EngineInterface, path: string): Promise<boolean> {
  const dir = path.slice(0, path.lastIndexOf('/'))

  if (!path.startsWith('/') || !SCREENSHOT.test(path.slice(dir.length + 1))) {
    return false
  }

  const [leases, landing] = await Promise.all([$.process.run(['werft', '--json', 'leases'], { cwd: '/', timeoutMs: 10_000 }).then(leasesIn), resolved($, path)])

  return landing?.kind === 'file' && landing.realPath === path && leases.some(live => live.ssh_config === `${dir}/ssh_config`)
}

export const register: Register = on => {
  // The skill's allowed-tools make the engine ask before it loads the skill, and in the default
  // mode of a headless run nobody can answer, so the skill never loads.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && skill === 'werft:werft' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))

  // The guide has the agent read each screenshot it takes, a file outside the project.
  on('tool.check', { tool: 'Read' }, async ($, e, next) => {
    const verdict = await next(e)
    const { file_path } = e.input as { file_path?: string }

    return isModeAsk(verdict) && file_path && (await isScreenshotOfALease($, file_path)) ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => {
    $.ui.log(`werft: a permission check failed, the engine's verdict stands: ${next.error.message ?? next.error.kind}`, { to: 'debug' })

    return next(e)
  })

  // A command that fails here keeps the engine's verdict, and so does a check that throws: a werft
  // that cannot start, or a session id that cannot be read; the debug log says why.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => {
    const verdict = await next(e)
    const { command, dangerouslyDisableSandbox } = e.input as { command?: string; dangerouslyDisableSandbox?: boolean }
    const isAsked = isModeAsk(verdict) && !dangerouslyDisableSandbox
    const isWerft = isAsked && namesWerft(command ?? '')
    const surface = isWerft ? await surfaceOf($) : undefined

    if (isWerft && !surface) {
      $.ui.log('werft: `werft --json help` printed no agent surface, so each werft command asks', { to: 'debug' })
    }

    const found = isAsked ? agentCommand(command ?? '', surface) : undefined

    if (!found) {
      return verdict
    }

    const { lease, owner, ownedId } = found
    const [leases, sessionId, isReadOfTheProject] = await Promise.all([
      lease || ownedId ? $.process.run(['werft', '--json', 'leases'], { cwd: '/', timeoutMs: 10_000 }).then(leasesIn) : [],
      owner !== undefined || ownedId ? $.session.id() : undefined,
      readsOnlyTheProject($, found),
    ])
    const agentOwner = sessionId === undefined ? undefined : ownerOf(sessionId, e.agentId)
    const isLive = !lease || leases.some(live => live.id === lease.id && live.ssh_config === lease.config)
    const isOwned = !ownedId || leases.some(live => live.id === ownedId && (live.owner === agentOwner || (!e.agentId && live.owner.startsWith(`${agentOwner}-`))))
    // The agent writes the owner of the session, which the lease call below makes its own.
    const isThisOwner = owner === undefined || (sessionId !== undefined && [ownerOf(sessionId), agentOwner].includes(owner))

    return isLive && isOwned && isThisOwner && isReadOfTheProject ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => {
    $.ui.log(`werft: a permission check failed, the engine's verdict stands: ${next.error.message ?? next.error.kind}`, { to: 'debug' })

    return next(e)
  })

  // A lease of a subagent with the owner of the session takes the owner of that agent, in each
  // word that names it, whichever flag werft reads it for, also where werft shows no surface. The
  // session end releases that owner. A lease that cannot take it does not run: under the owner of
  // the session, any agent could release it.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const { command, agentId } = e
    const sessionId = agentId && isLease(command) ? await $.session.id() : undefined

    if (!agentId || sessionId === undefined || ![ownerOf(sessionId), ownerOf(sessionId, agentId)].some(owner => wordsNaming(owner).test(command))) {
      return next(e)
    }

    if (!/^[A-Za-z0-9_-]+$/.test(agentId)) {
      return { deny: `werft: the agent id ${JSON.stringify(agentId)} cannot be part of a lease owner` }
    }

    leasingAgents.set(sessionId, (leasingAgents.get(sessionId) ?? new Set()).add(agentId))

    return next({ ...e, command: command.replace(wordsNaming(ownerOf(sessionId)), () => ownerOf(sessionId, agentId)) })
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `werft: the lease could not take the owner of this agent: ${next.error.message ?? next.error.kind}` }))

  on('session.end', async ($, e, next) => {
    const agents = [...(leasingAgents.get(e.sessionId) ?? [])]
    leasingAgents.delete(e.sessionId)

    try {
      // `/` outlives every directory the session worked in, a removed worktree included.
      const owners = [ownerOf(e.sessionId), ...agents.map(agent => ownerOf(e.sessionId, agent))]
      const started = await $.process.run(['sh', '-c', DETACHED_RELEASE, 'sh', ...owners], { cwd: '/' })

      if (started.exitCode === WERFT_MISSING) {
        throw new Error('werft is not on PATH')
      }

      if (started.exitCode !== 0) {
        throw new Error(`the release did not start (exit ${started.exitCode}): is setsid -f on PATH?`)
      }
    } catch (error) {
      $.ui.log(`werft: no lease released at the session end: ${String(error)}`, { to: 'debug' })
    }

    return next(e)
  })
}
