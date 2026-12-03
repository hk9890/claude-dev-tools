import type { Register, ToolCheckResult } from 'claude-code'

const DIRECT_TUI_TEST =
  'tui-dev runs tui-test only through its wrapper, tui-drive\'s scripts/tui-dev-tt.sh, which keeps the app off the user\'s desktop: call `<wrapper path> --session claude-<this session id> <command>`, with the `Wrapper:` path the tui-drive skill prints. A direct tui-test call hands the app the session\'s KITTY_*, DISPLAY, D-Bus and tokens, and reaches the sessions of other agents.'
const FOREIGN_SESSION =
  'This tui-dev wrapper call names no session of this Claude session, so it can reach the terminal of another agent or the shared default one. Name the session `claude-<this session id>`, or `claude-<this session id>-<word>` for a second one.'
const HOST_ENV_TO_APP =
  "This tui-dev wrapper call hands the app the user's display, session bus, kitty or agent socket through `--env`. Leave those variables out: the app runs in a terminal no one sees."
const LIVE_KITTY =
  "This kitty or kitten command acts on the user's own kitty or opens a window on their screen. Drive the app through the tui-drive skill's wrapper; for a screenshot in real kitty, ask the user to type /tui-dev:tui-kitty, which runs kitty in a container."
const DISPLAY_SERVER =
  "This command starts a display server or a compositor, or injects input, on the user's machine, where it can open a window on their screen or type into their windows. Send keys with `key press` through the tui-drive skill's wrapper; a real kitty runs only inside the /tui-dev:tui-kitty container."
const CONTAINER_UNSAFE =
  "This tui-dev container would reach the user's display, session bus, docker daemon, devices or files. Start it as the tui-kitty skill says. This guard requires `--network none`, and refuses `--privileged`, `--cap-add`, `--device-cgroup-rule`, an unconfined or unlabelled `--security-opt`, a PID, IPC, UTS, user or cgroup namespace of the host, another container or a path, the variables DISPLAY, WAYLAND_DISPLAY, DBUS_SESSION_BUS_ADDRESS, XAUTHORITY, SSH_AUTH_SOCK and KITTY_LISTEN_ON, `--env-file`, `--env-host`, `--volumes-from`, `--device`, a relative mount source, and a mount of /, /tmp, /run, /var, /home, /root, the home directory itself, its .ssh, .gnupg or .password-store, a display or bus socket, or the docker socket."
const FOREIGN_CONTAINER =
  'This container belongs to another Claude session. Act only on `tui-dev-<this session id>`.'
const ALL_CONTAINERS =
  'This command acts on every container, those of other Claude sessions too. Name your own: `tui-dev-<this session id>`.'

// The guard is best effort, not complete: it reads the command line as written. A command that
// another program runs passes, such as `sh -c '...'`, `eval`, a heredoc fed to a shell, or a
// wrapper not in WRAPPER. A command given as an argument to `docker exec` or `podman exec` is not in
// command position, so it passes too: it runs in the container. So does the program after
// `tui-dev-tt.sh ... run --`, which runs in the sandbox, unless the call keeps the network or drops
// the sandbox: then the program is read as a command of its own.

// Copied from revier's guard (plugins/revier/hooks/register.ts), as web-dev's guard
// (plugins/web-dev/hooks/register.ts) also is: HEREDOC_BODY, NOT_RUN, ESCAPED, SUBSTITUTION,
// ASSIGNMENT, KEYWORD and the shape of LEAD. A change to them in one is a change to all three. Like
// web-dev's, this guard keeps a quoted string's text.
const HEREDOC_BODY = /((?<!<)<<-?[ \t]*(["']?)([\w-]+)\2.*\n)[\s\S]*?^[ \t]*\3$/gm
const NOT_RUN = /\\(?:\r?\n|[\s\S])|(?<=^|\s)#.*|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/gm
const ESCAPED = /\\[\s\S]/g
const SUBSTITUTION = /\$\(|`/

// A quoted string stays one word that starts no command: its quotes become QUOTED in front, and
// its whitespace and the shell's separators become FILL.
const FILL = '\u0001'
const QUOTED = '\u0002'
const QUOTED_SEPARATORS = /[\s;&|()`]/g

const ASSIGNMENT = String.raw`\w+=\S*`
const KEYWORD = String.raw`if|then|elif|else|while|until|do|time|!|\{`
const WRAPPER = String.raw`(?:command(?!\s+-[vV])|exec|env|nohup|setsid|timeout|xargs)(?:\s+(?:-\S+|\d\S*))*`
const LEAD = String.raw`(?:^|[;&|(\`])\s*(?:(?:${ASSIGNMENT}|${KEYWORD}|${WRAPPER})\s+)*`
const LEADING = new RegExp(String.raw`^[;&|(\`]?\s*(?:(?:${ASSIGNMENT}|${KEYWORD}|${WRAPPER})\s+)*`)

const MISE_RUNNER = String.raw`mise\s+(?:exec|x)(?:\s+(?!--)\S+)*\s+--`
const PATH = String.raw`(?:[\w.~/\${}-]*/)?`
// A script also runs as the argument of a shell: `bash <path>/tui-dev-tt.sh`.
const SHELL = String.raw`(?:${PATH}(?:ba|da|z)?sh(?:\s+-\S+)*\s+)?`
const RUN = String.raw`(?:${MISE_RUNNER}\s+)?`

const TUI_TEST = String.raw`${RUN}${SHELL}${PATH}tui-test`
const TUI_DEV_TT = String.raw`${SHELL}${PATH}tui-dev-tt(?:\.sh)?`
const KITTY = String.raw`${PATH}(?:kitty|kitten)`
const DISPLAY_TOOLS = String.raw`${PATH}(?:Xephyr|Xnest|Xvfb|Xwayland|xvfb-run|sway|gnome-shell|mutter|weston|cage|xdotool|wtype|ydotool|xte)`
const CONTAINER = String.raw`${PATH}(?:docker|podman)`

const WATCHED = new RegExp(String.raw`(?=(${LEAD}(?:${TUI_TEST}|${TUI_DEV_TT}|${KITTY}|${DISPLAY_TOOLS}|${CONTAINER})(?![\w./-])[^;&|]*))`, 'g')
const anchored = (tool: string) => new RegExp(String.raw`^${tool}(?![\w./-])`)
const IS_TUI_TEST = anchored(TUI_TEST)
const IS_TUI_DEV_TT = anchored(TUI_DEV_TT)
const IS_KITTY = anchored(KITTY)
const IS_DISPLAY_TOOL = anchored(DISPLAY_TOOLS)
const IS_CONTAINER = anchored(CONTAINER)

const HELP = new Set(['--help', '-h', '--version', '-V', '-v'])
// tui-test commands that start no session and reach none.
const SESSION_FREE = new Set(['usage', 'skill', 'agent-context', 'sessions', 'help'])
const TUI_TEST_VALUE_FLAGS = new Set(['--session', '--failure-artifacts', '--failure-artifact-mode', '--diagnostic-context'])
const TUI_DEV_TT_VALUE_FLAGS = new Set([...TUI_TEST_VALUE_FLAGS, '--writable'])
const HOST_ENV = /^(?:DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|XAUTHORITY|SSH_AUTH_SOCK|KITTY_LISTEN_ON|KITTY_WINDOW_ID|CLAUDE_CODE_MESSAGING_SOCKET)(?:=|$)/

// A line that ends in `\` continues on the next. A double-quoted string still runs its command
// substitutions, so it stays from the first one on.
function runnable(command: string) {
  return command.replace(HEREDOC_BODY, '$1').replace(NOT_RUN, text => {
    if (text.startsWith('\\')) {
      return text.endsWith('\n') ? ' ' : text
    }

    if (text.startsWith('#')) {
      return ' '
    }

    const quoted = QUOTED + text.slice(1, -1).replace(QUOTED_SEPARATORS, FILL)

    if (text.startsWith("'")) {
      return quoted
    }

    const unescaped = text.replace(ESCAPED, '  ')
    const substitution = unescaped.search(SUBSTITUTION)

    return substitution < 0 ? quoted : unescaped.slice(substitution)
  })
}

function withoutSubstitutions(words: string) {
  let flat = words

  for (let before = ''; before !== flat; ) {
    before = flat
    flat = flat.replace(/\$\([^()]*\)|`[^`]*`/g, 'SUBSTITUTION')
  }

  return flat.replace(/[)`]+(?=\s|$)/g, '')
}

// A word as the shell passes it: without its quote mark, with its separators back.
const plain = (word: string) => word.replaceAll(QUOTED, '').replaceAll(FILL, ' ')

function argsOf(words: string, tool: RegExp) {
  return words.replace(tool, '').trim().split(/\s+/).filter(Boolean).map(plain)
}

// The words before `--`: after it come the program's own.
const beforeSeparator = (args: string[]) => (args.includes('--') ? args.slice(0, args.indexOf('--')) : args)

// Walks the options up to the first word that is not an option or the value of one. Returns that
// word's index (args.length where there is none) and the values of the options, each name with all
// its values in order.
function scan(args: string[], valueFlags: Set<string>) {
  const values = new Map<string, string[]>()
  const add = (flag: string, value: string) => values.set(flag, [...(values.get(flag) ?? []), value])
  let i = 0

  for (; i < args.length; i++) {
    const arg = args[i] ?? ''

    if (!arg.startsWith('-') || arg === '-') {
      break
    }

    const [flag = '', inline] = arg.split(/=(.*)/s)

    if (valueFlags.has(flag)) {
      add(flag, inline ?? args[++i] ?? '')
    } else if (inline !== undefined) {
      add(flag, inline)
    }
  }

  return { at: i, values }
}

const ownSession = (name: string, id: string) => name === `claude-${id}` || name.startsWith(`claude-${id}-`)
const ownContainer = (name: string, id: string) => name === `tui-dev-${id}` || name.startsWith(`tui-dev-${id}-`)

// Help or version, asked before any subcommand, starts nothing.
function asksHelp(args: string[], valueFlags: Set<string>) {
  const { at } = scan(args, valueFlags)

  return args.slice(0, at).some(arg => HELP.has(arg)) && at === args.length
}

function tuiTestRefusal(words: string) {
  const own = beforeSeparator(argsOf(words, IS_TUI_TEST))
  const { at } = scan(own, TUI_TEST_VALUE_FLAGS)
  const subcommand = own[at] ?? ''

  if (asksHelp(own, TUI_TEST_VALUE_FLAGS) || (SESSION_FREE.has(subcommand) && !own.includes('--add') && !own.includes('--all'))) {
    return undefined
  }

  return DIRECT_TUI_TEST
}

function tuiDevTtRefusal(words: string, id: string) {
  const args = argsOf(words, IS_TUI_DEV_TT)
  const own = beforeSeparator(args)
  const { at, values } = scan(own, TUI_DEV_TT_VALUE_FLAGS)
  const subcommand = own[at] ?? ''

  if (asksHelp(own, TUI_DEV_TT_VALUE_FLAGS) || SESSION_FREE.has(subcommand)) {
    return undefined
  }

  // The session and the --env of `run` may come before or after the subcommand.
  const after = scan(own.slice(at + 1), new Set(['--session', '--env', '--cwd', '--cols', '--rows', '--config', '--profile', '--backend'])).values
  const session = [...(values.get('--session') ?? []), ...(after.get('--session') ?? [])][0] ?? ''

  if (!ownSession(session, id)) {
    return FOREIGN_SESSION
  }

  if ((after.get('--env') ?? []).some(value => HOST_ENV.test(value))) {
    return HOST_ENV_TO_APP
  }

  // Where the sandbox is off or the host network stays, the program reaches what a host command
  // does: the user's X server and kitty through abstract sockets among them.
  if (args.includes('--') && (own.includes('--no-sandbox') || own.includes('--network'))) {
    return refusal(args.slice(args.indexOf('--') + 1).join(' '), id)
  }

  return undefined
}

// kitty may print its version or help, and kitten may show the keys it reads: neither reaches a
// window or another kitty.
function kittyRefusal(words: string) {
  const args = argsOf(words, IS_KITTY)
  const isKitten = /kitten$/.test(plain(words.split(/\s+/)[0] ?? ''))
  const kitten = isKitten ? args[0] : args[0] === '+kitten' ? args[1] : undefined

  return HELP.has(args[0] ?? '') || kitten === 'show-key' ? undefined : LIVE_KITTY
}

// The options of `docker` and `podman` themselves, and of `run`, that take a value.
const GLOBAL_VALUE_FLAGS = new Set([
  '-H', '--host', '-c', '--context', '-l', '--log-level', '--url', '--connection', '--config', '--root', '--runroot',
  '--storage-driver', '--identity', '--cgroup-manager', '--events-backend', '--network-backend', '--runtime', '--tmpdir',
  '--module', '--tlscacert', '--tlscert', '--tlskey',
])
const RUN_VALUE_FLAGS = new Set([
  '-v', '--volume', '-e', '--env', '--env-file', '--name', '--network', '--net', '--network-alias', '--userns', '-u',
  '--user', '-w', '--workdir', '--mount', '--pid', '--ipc', '--uts', '--cap-add', '--cap-drop', '--security-opt', '-l',
  '--label', '--label-file', '--annotation', '--entrypoint', '-h', '--hostname', '--device', '--volumes-from', '--tmpfs',
  '-m', '--memory', '--cpus', '--cpuset-cpus', '--cpu-shares', '--platform', '--arch', '--pull', '--restart',
  '--log-driver', '--log-opt', '--add-host', '--dns', '--dns-option', '--dns-search', '-p', '--publish', '--expose',
  '--group-add', '--pod', '--secret', '--shm-size', '--stop-signal', '--stop-timeout', '--ulimit', '--uidmap',
  '--gidmap', '--detach-keys', '--cidfile', '--cgroupns', '--cgroup-parent', '--ip', '--mac-address', '--gpus',
  '--health-cmd', '--init-path', '--timezone', '--umask', '--variant', '--requires', '--preserve-fds', '--chrootdirs',
  '--hooks-dir', '--passwd-entry', '--pids-limit', '--seccomp-policy', '--sdnotify', '--subuidname', '--subgidname',
  '--decryption-key', '-a', '--attach',
])
// A short flag means a different thing per verb: `rm -f` forces, `inspect -f` takes a format.
const STOP_FLAGS = ['-t', '--time', '--timeout']
const VERB_VALUE_FLAGS: Record<string, Set<string>> = {
  exec: new Set(['-u', '--user', '-e', '--env', '--env-file', '-w', '--workdir', '--detach-keys', '--preserve-fds']),
  rm: new Set(STOP_FLAGS),
  stop: new Set(STOP_FLAGS),
  restart: new Set(STOP_FLAGS),
  kill: new Set(['-s', '--signal']),
  logs: new Set(['--since', '--until', '--tail', '-n']),
  inspect: new Set(['-f', '--format', '--type']),
}
const CONTAINER_VERBS = new Set(['exec', 'rm', 'kill', 'stop', 'logs', 'inspect', 'cp', 'attach', 'restart', 'start', 'pause', 'unpause', 'wait', 'top', 'port', 'export', 'commit', 'diff', 'mount', 'stats'])
// `start -a` attaches; for these, `-a` is every container.
const ALL_VERBS = new Set(['rm', 'kill', 'stop', 'restart', 'pause', 'unpause'])

// A mount source as its canonical absolute path, with the home directory as `/~`; undefined for
// a relative path, which this guard cannot resolve. A bare name is a named volume.
function canonicalSource(source: string) {
  const home = source.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, '/~')

  if (!home.startsWith('/')) {
    return home.includes('/') || home === '.' || home === '..' ? undefined : `volume:${home}`
  }

  const parts: string[] = []

  for (const part of home.split('/')) {
    if (part === '..') {
      parts.pop()
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }

  return `/${parts.join('/')}`
}

const FORBIDDEN_EXACT = new Set(['/', '/tmp', '/run', '/var', '/var/run', '/home', '/root', '/~'])
const FORBIDDEN_UNDER = /^(?:\/~|\/home\/[^/]+|\/root)\/(?:\.ssh|\.gnupg|\.password-store)(?:\/|$)|^(?:\/tmp\/\.X11-unix|\/run\/user|\/var\/run\/docker\.sock|\/run\/docker\.sock|\/run\/podman|\/run\/dbus|\/var\/run\/dbus)(?:\/|$)|wayland-|\/bus$|docker\.sock/

function forbiddenSource(source: string) {
  const canonical = canonicalSource(source)

  if (canonical === undefined) {
    return true
  }

  return !canonical.startsWith('volume:') && (FORBIDDEN_EXACT.has(canonical) || /^\/home\/[^/]+$/.test(canonical) || FORBIDDEN_UNDER.test(canonical))
}

function runRefusal(words: string[], id: string) {
  // Grouped short flags, such as `-itv /:/h`: the last one may take the next word as its value.
  const rest = words.flatMap(arg => (/^-[a-z]{2,}$/.test(arg) ? [...arg.slice(1)].map(letter => `-${letter}`) : [arg]))
  const { at, values } = scan(rest, RUN_VALUE_FLAGS)
  // The flags end at the image: the words after it are the program's own.
  const flags = rest.slice(0, at)
  const name = values.get('--name')?.at(-1) ?? ''

  if (!name.startsWith('tui-dev-')) {
    return undefined
  }

  if (!ownContainer(name, id)) {
    return FOREIGN_CONTAINER
  }

  const namespaces = ['--pid', '--ipc', '--uts', '--userns', '--cgroupns'].flatMap(flag => values.get(flag) ?? [])
  const network = [...(values.get('--network') ?? []), ...(values.get('--net') ?? [])]
  const env = [...(values.get('-e') ?? []), ...(values.get('--env') ?? []), ...flags.filter(arg => /^-e[^-]/.test(arg)).map(arg => arg.slice(2))]
  const mounts = [...(values.get('-v') ?? []), ...(values.get('--volume') ?? []), ...flags.filter(arg => /^-v[^-]/.test(arg)).map(arg => arg.slice(2))]
    .map(spec => spec.split(':')[0] ?? '')
    .concat((values.get('--mount') ?? []).flatMap(spec => /(?:^|,)(?:source|src)=([^,]*)/.exec(spec)?.[1] ?? []))
  const refusedFlag = flags.some(arg => /^--(?:privileged|env-host|env-file|volumes-from|device|device-cgroup-rule|cap-add)(?:=|$)/.test(arg))
  const unconfined = (values.get('--security-opt') ?? []).some(opt => /unconfined|label[=:]disable/.test(opt))
  // podman's `ns:<path>` joins any namespace, the host's too.
  const sharedNamespace = namespaces.some(value => value === 'host' || value.startsWith('container:') || value.startsWith('ns:'))

  if (network.length !== 1 || network[0] !== 'none' || sharedNamespace || unconfined || refusedFlag) {
    return CONTAINER_UNSAFE
  }

  return env.some(value => HOST_ENV.test(value)) || mounts.some(forbiddenSource) ? CONTAINER_UNSAFE : undefined
}

function verbRefusal(verb: string, rest: string[], id: string) {
  if (ALL_VERBS.has(verb) && rest.some(arg => arg === '--all' || /^-[a-z]*a[a-z]*$/.test(arg))) {
    return ALL_CONTAINERS
  }

  const valueFlags = VERB_VALUE_FLAGS[verb] ?? new Set<string>()
  const positionals: string[] = []

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    const [flag = ''] = arg.split('=')

    if (arg.startsWith('-')) {
      i += (valueFlags.has(flag) || flag === '--filter') && !arg.includes('=') ? 1 : 0
    } else {
      positionals.push(arg)
    }
  }

  // exec takes one container, then its command; cp names a container before the `:` of a path.
  const containers = verb === 'exec' ? positionals.slice(0, 1) : verb === 'cp' ? positionals.filter(arg => arg.includes(':')).map(arg => arg.split(':')[0] ?? '') : positionals

  return containers.some(name => name.startsWith('tui-dev-') && !ownContainer(name, id)) ? FOREIGN_CONTAINER : undefined
}

// Only tui-dev's own containers are guarded: a container of another tool keeps its own flags.
function containerRefusal(words: string, id: string) {
  const args = argsOf(words, IS_CONTAINER)
  let { at } = scan(args, GLOBAL_VALUE_FLAGS)
  let verb = args[at] ?? ''

  if (verb === 'container') {
    at += 1
    verb = args[at] ?? ''
  }

  const rest = args.slice(at + 1)

  if (verb === 'run' || verb === 'create') {
    return runRefusal(rest, id)
  }

  return CONTAINER_VERBS.has(verb) ? verbRefusal(verb, rest, id) : undefined
}

function displayToolRefusal(words: string) {
  const args = argsOf(words, IS_DISPLAY_TOOL)

  return args.length === 1 && /^--(?:version|help)$/.test(args[0] ?? '') ? undefined : DISPLAY_SERVER
}

function refusal(run: string, id: string): string | undefined {
  const assigned = run.match(LEADING)?.[0] ?? ''
  const words = withoutSubstitutions(run.slice(assigned.length)).trim()

  if (IS_TUI_DEV_TT.test(words)) {
    return tuiDevTtRefusal(words, id)
  }

  if (IS_TUI_TEST.test(words)) {
    return tuiTestRefusal(words)
  }

  if (IS_KITTY.test(words)) {
    return kittyRefusal(words)
  }

  if (IS_DISPLAY_TOOL.test(words)) {
    return displayToolRefusal(words)
  }

  return IS_CONTAINER.test(words) ? containerRefusal(words, id) : undefined
}

// The commands this guard reads, each with its arguments.
function watchedRuns(command: string) {
  return runnable(command)
    .split(/\r?\n/)
    .flatMap(line => Array.from(line.matchAll(WATCHED), ([, run = '']) => run))
}

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user stays theirs.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting

export const register: Register = on => {
  // No .catch: where the guard fails, the engine skips it, so the command runs, and reports the failure.
  on('tool.call', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const runs = watchedRuns(e.command ?? '')

    if (runs.length === 0) {
      return next(e)
    }

    const id = await $.session.id()
    const reason = runs.map(run => refusal(run, id)).find(found => found !== undefined)

    if (reason) {
      $.ui.toast('tui-dev blocked a terminal command')

      return { deny: reason }
    }

    return next(e)
  })

  // The skill's allowed-tools make the engine ask before it loads the skill, and in the default
  // mode of a headless run nobody can answer, so the skill never loads.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && skill === 'tui-dev:tui-drive' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))
}
