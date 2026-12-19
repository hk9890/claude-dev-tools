// The commands of the werft guide that an agent runs on this host: the agent commands of werft,
// and a port forward, an scp copy into a lease and a tar pipe into a lease, each through the
// ssh_config of that lease. A command in the VM runs through `werft run`, not ssh. The skill's allowed-tools hold only for the turn that loaded the skill, and a lease
// answers in a later turn, so the mod allows these commands for the whole session.

type Token = { word: string } | { quoted: string } | { pipe: true }

// What a command needs before it may run, as `werft --json leases` reports the leases: nothing
// more, the lease it names must be live with this ssh_config, the owner a new lease takes must be
// the one of this session or of the asking agent, or the lease it extends or releases must be of
// the asking agent. Each path it reads on this host must land in the project or the directory the
// session runs in, the links on the way resolved; and under the tree it copies whole, each link too.
export type AgentCommand = {
  lease?: { id: string; config: string }
  owner?: string
  ownedId?: string
  reads?: string[]
  tree?: string
}

// A word holds no character the shell gives a meaning to; a quoted string runs in the VM alone.
const WORD = /^[A-Za-z0-9_./:=@%+,-]+$/
const SAFE_SSH_OPTION = /^(?:ExitOnForwardFailure=yes|ConnectTimeout=\d+)$/
const FORWARD = /^\d+:[A-Za-z0-9.-]+:\d+$/
// A path in the working tree: relative, no `..` segment, and no leading `-`, which tar and scp
// would read as an option (`-I<program>`).
const LOCAL_PATH = /^(?![/-])(?!(?:.*\/)?\.\.(?:\/|$))[A-Za-z0-9_./@%+,-]+$/

function tokens(command: string): Token[] | undefined {
  const end = command.trimEnd().length
  const found: Token[] = []
  // Only spaces and tabs part tokens: a newline starts a second command.
  const pattern = /([ \t]*)(?:'([^']*)'|(\|)|([^\s'|]+))/y
  let match: RegExpExecArray | null

  while (pattern.lastIndex < end && (match = pattern.exec(command))) {
    const [, space, quoted, pipe, word] = match

    // The shell joins what touches into one word: `id'x'` is not `id 'x'`.
    if (found.length > 0 && !space) {
      return undefined
    }

    if (quoted !== undefined) {
      found.push({ quoted })
    } else if (pipe) {
      found.push({ pipe: true })
    } else if (word && WORD.test(word)) {
      found.push({ word })
    } else {
      return undefined
    }
  }

  return pattern.lastIndex >= end ? found : undefined
}

const wordOf = (token: Token | undefined) => (token && 'word' in token ? token.word : undefined)
const textOf = (token: Token) => ('word' in token ? token.word : 'quoted' in token ? token.quoted : '|')
const isWords = (list: Token[]) => list.every(token => 'word' in token)

// The werft surface as `werft --json help` prints it: the global flags, and each command with its flags and whether an agent may run it unasked,
// with any arguments, and harm no lease of another agent. A flag of the user, such as
// `images --prune` or `lease --view`, keeps its question.
type Flag = { name: string; boolean: boolean; user_only: boolean }
type Command = { name: string; agent: boolean; flags?: Flag[] | null }
export type Surface = { flags: Flag[]; commands: Command[] }

const isFlag = (flag: Partial<Flag>) => typeof flag?.name === 'string' && typeof flag.boolean === 'boolean' && typeof flag.user_only === 'boolean'
const isCommand = (command: Partial<Command>) =>
  typeof command?.name === 'string' && typeof command.agent === 'boolean' && (command.flags == null || (Array.isArray(command.flags) && command.flags.every(isFlag)))

// The surface in the output of `werft --json help`, else undefined.
export function surfaceIn(stdout: string): Surface | undefined {
  try {
    const { flags, commands } = JSON.parse(stdout) as Partial<Surface>
    return Array.isArray(flags) && flags.every(isFlag) && Array.isArray(commands) && commands.every(isCommand) ? { flags, commands } : undefined
  } catch {
    return undefined
  }
}

export const namesWerft = (command: string) => wordOf(tokens(command)?.[0]) === 'werft'

// werft <agent command> [words], where werft takes a global flag out as its exact word, anywhere
// after `werft` and before a `--`. An argument may be one single-quoted string, such as the command
// of `werft run` or the text of `werft type`, and counts as the word it holds; a lease, an extend
// and a release take plain words alone, as the owner a lease takes is rewritten word by word. Each
// flag is one of the command's, and no word names a flag of the user. A new lease takes one owner,
// which the session end releases. An extend or a release names one lease id, of a lease of the
// asking agent; `release --owner` keeps its question like every other release form, as the skill
// has each agent release by id.
function werft(list: Token[], surface: Surface | undefined): AgentCommand | undefined {
  if (!surface || list.some(token => 'pipe' in token)) {
    return undefined
  }

  const words = list.map(textOf)
  const end = words.indexOf('--')
  const globals = surface.flags.filter(flag => flag.boolean && !flag.user_only).map(flag => `--${flag.name}`)
  const userGlobals = surface.flags.filter(flag => flag.user_only).map(flag => `--${flag.name}`)
  const [name, ...args] = words.slice(1).filter((word, at) => !globals.includes(word) || (end !== -1 && at + 1 > end))
  const known = surface.commands.find(entry => entry.agent && entry.name === name)
  const flags = known?.flags ?? []
  const isOfTheUser = (arg: string) => userGlobals.includes(arg) || flags.some(flag => flag.user_only && flag.name === flagName(arg))
  const parsed = words[0] === 'werft' && known && !args.some(isOfTheUser) ? flagsOf(args, flags) : undefined

  if (!parsed) {
    return undefined
  }

  const [id] = parsed.positionals

  if (['lease', 'extend', 'release'].includes(name ?? '') && !isWords(list)) {
    return undefined
  }

  if (name === 'lease') {
    const owners = parsed.values.owner ?? []
    const [owner] = owners
    return parsed.positionals.length === 1 && owners.length === 1 && owner ? { owner } : undefined
  }

  if (name === 'extend' || name === 'release') {
    return parsed.positionals.length === 1 && id && !parsed.values.owner ? { ownedId: id } : undefined
  }

  return {}
}

// The name of a flag in every spelling Go's flag package reads: `-prune`, `--prune`, `--prune=true`.
const flagName = (arg: string) => /^--?([a-z][a-z0-9-]*)(?:=|$)/.exec(arg)?.[1]

type Parsed = { values: Record<string, string[]>; positionals: string[] }

// The values of each value flag and the words that are no flag, else undefined: a flag the
// command does not take. Go's flag package reads the value of a value flag from the next word when
// the flag has no `=`, whatever that word is, so in `--tier --owner o`, `--owner` is the tier. A
// boolean flag takes no next word, and only `true` or `false` after an `=`.
function flagsOf(args: string[], flags: Flag[]): Parsed | undefined {
  const parsed: Parsed = { values: {}, positionals: [] }

  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? ''
    const flag = flags.find(known => known.name === flagName(arg))
    const value = flag && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : undefined

    if (flag && !flag.boolean) {
      parsed.values[flag.name] = [...(parsed.values[flag.name] ?? []), value ?? args[(at += 1)] ?? '']
    } else if (flag && [undefined, 'true', 'false'].includes(value)) {
      continue
    } else if (arg.startsWith('-')) {
      return undefined
    } else {
      parsed.positionals.push(arg)
    }
  }

  return parsed
}

// ssh -F <config> [-f] [-N] [-o <safe option>] [-L <forward>] <lease id> [remote command], the
// remote command only where the ssh reads a tar pipe.
function ssh(list: Token[], takesCommand: boolean): AgentCommand | undefined {
  const [command, flag, config] = list.map(wordOf)

  if (command !== 'ssh' || flag !== '-F' || !config) {
    return undefined
  }

  let at = 3
  for (;;) {
    const option = wordOf(list[at])
    if (option === '-f' || option === '-N') {
      at += 1
    } else if (option === '-o' && SAFE_SSH_OPTION.test(wordOf(list[at + 1]) ?? '')) {
      at += 2
    } else if (option === '-L' && FORWARD.test(wordOf(list[at + 1]) ?? '')) {
      at += 2
    } else {
      break
    }
  }

  const id = wordOf(list[at])
  // ssh reads options after the host too, so nothing there may start with `-`.
  const remote = list.slice(at + 1)

  const isRemoteSafe = takesCommand ? remote.every(token => !('pipe' in token) && !textOf(token).startsWith('-')) : remote.length === 0
  return id && isRemoteSafe ? { lease: { id, config } } : undefined
}

// ssh -F <config> -f -N [-o <safe option>] -L <forward> <lease id>: a port forward, with no command.
const forward = (list: Token[]) => (['-N', '-L'].every(option => list.some(token => wordOf(token) === option)) ? ssh(list, false) : undefined)

// scp -F <config> [-r] <path in the working tree> <lease id>:<path>: a copy into the lease. A copy
// out of it writes on this host, which the default mode asks for, so it keeps its question.
function scpInto(list: Token[]): AgentCommand | undefined {
  const [command, flag, config] = list.map(wordOf)
  const paths = (wordOf(list[3]) === '-r' ? list.slice(4) : list.slice(3)).map(wordOf)
  const [from, to] = paths
  const id = to?.split(':')[0]

  if (!(command === 'scp' && flag === '-F' && config && from && isWords(list) && paths.length === 2 && LOCAL_PATH.test(from) && id && to !== id && WORD.test(id))) {
    return undefined
  }

  // scp follows each link it meets, also inside a tree it copies with -r.
  return { lease: { id, config }, reads: [from], ...(wordOf(list[3]) === '-r' && { tree: from }) }
}

// tar -C <dir> -cf - <path> | ssh ... : a read of the working tree into the lease.
function tarInto(list: Token[]): AgentCommand | undefined {
  const pipe = list.findIndex(token => 'pipe' in token)
  const [command, flag, dir, create, stdout, path] = list.slice(0, pipe).map(wordOf)

  if (!(pipe === 6 && command === 'tar' && flag === '-C' && create === '-cf' && stdout === '-' && dir && path && LOCAL_PATH.test(dir) && LOCAL_PATH.test(path))) {
    return undefined
  }

  const into = ssh(list.slice(pipe + 1), true)

  // tar follows a link in `-C` and in the directories on its operand's path, so their parent, which
  // starts with `-C`, is what it reads; the operand itself, and each link under it, it stores as a link.
  const operand = `${dir}/${path}`.replace(/\/+$/, '')

  return into && { ...into, reads: [operand.slice(0, operand.lastIndexOf('/'))] }
}

// A werft command runs unasked only by the surface of the installed werft.
export function agentCommand(command: string, surface?: Surface): AgentCommand | undefined {
  const list = tokens(command)

  if (!list || list.length === 0) {
    return undefined
  }

  for (const form of [(words: Token[]) => werft(words, surface), forward, scpInto, tarInto]) {
    const found = form(list)
    if (found) {
      return found
    }
  }

  return undefined
}
