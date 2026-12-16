import type { Register, ToolCheckResult } from 'claude-code'

// The hook denies nothing: it reads each command that can reach the user's desktop, their kitty,
// their input, the host or another Claude session, and puts it to the user with the risk it holds.
// A verdict is that question, or undefined where the command needs none.
type Verdict = string | undefined
// Every risk of a command, each once.
const together = (verdicts: Verdict[]): Verdict => [...new Set(verdicts.filter(Boolean))].join('\n\n') || undefined

const DIRECT_TUI_TEST =
  'This tui-test call runs outside tui-dev\'s sandboxing wrapper, tui-drive\'s scripts/tui-dev-tt.sh: the app gets the session\'s KITTY_*, DISPLAY, D-Bus and tokens, and can reach the terminals of other agents. The sandboxed call is `<wrapper path> --session claude-<this session id> <command>`, with the `Wrapper:` path the tui-drive skill prints.'
const FOREIGN_SESSION =
  'This tui-dev wrapper call names no session of this Claude session: it can act on the terminal of another agent or on the shared default one. This session\'s own is `claude-<this session id>`, or `claude-<this session id>-<word>` for a second one.'
const HOST_ENV_TO_APP =
  "This tui-dev wrapper call hands the app the user's display, session bus, kitty or agent socket through `--env`: the app can then open windows on their screen or type into their terminals. Without those variables the app runs in a terminal no one sees."
const LIVE_KITTY =
  "This kitty or kitten command acts on the user's own kitty: through its remote control it can type into this session and the terminals of other agents. The kitty tui-dev drives without a question is this session's tui-live kitty, `kitten @ --to unix:<dir>/tui-live-<this session id>.sock <command>`, which /tui-dev:tui-live starts."
const KITTY_CONFIG =
  "This kitten changes the user's own kitty: `themes` rewrites its config and reloads it, `broadcast` types into every window. A theme can go to a tui-dev kitty through its config copy, and keys to this session's tui-live kitty."
const KITTY_WINDOW =
  "This kitty or kitten command opens a window on the user's screen or acts on their terminal. tui-dev's own kitty windows, which need no question, are this session's tui-live kitty (`--listen-on unix:<dir>/tui-live-<this session id>.sock`) and the /tui-dev:tui-kitty container."
const INPUT_INJECTOR =
  "This command types or clicks into the user's windows, this session and the terminals of other agents among them. Keys reach the app alone through `key press` of the tui-drive skill's wrapper, or `kitten @ send-key` to this session's tui-live kitty."
const DISPLAY_SERVER =
  "This command starts a display server or a compositor on the user's machine, where it can open a window on their screen. Keys reach the app alone through `key press` of the tui-drive skill's wrapper; real kitty runs through /tui-dev:tui-kitty or /tui-dev:tui-live."
const CONTAINER_UNSAFE =
  "This tui-dev container would reach the user's desktop, devices or host through one of these: `--privileged`; `--network`, `--net`, `--pid`, `--ipc`, `--uts` or `--cgroupns` set to host, `container:` or `ns:`; a `--network` option that maps the host loopback or forwards ports to it (pasta's `-T`, `-U`); `--cap-add`; `--device`, `--device-cgroup-rule` or `--gpus`; `--rootfs`; an unconfined, unmasked or `spc_t` `--security-opt`; `--env-host`; an `-e` of DISPLAY, WAYLAND_DISPLAY, DBUS_SESSION_BUS_ADDRESS, XAUTHORITY, SSH_AUTH_SOCK, KITTY_LISTEN_ON, KITTY_WINDOW_ID, CLAUDE_CODE_MESSAGING_SOCKET or a `*`; a mount of /, /tmp, /run, /var, /home, /root, /proc, /dev, /sys, the home directory itself, its .ssh, .gnupg or .password-store, a display or bus socket, or the docker socket. Each gives the container the host's root, devices, display, loopback services or private files."
const CONTAINER_UNREAD =
  'This guard cannot read this container command, and it may name a tui-dev container or reach the user\'s desktop: a computed name or value, an `--env-file`, `--volumes-from`, a mount from a relative path, a word the shell computes before the image, or a tui-dev-kitty container with no name or one other than `tui-dev-<this session id>`. With the container name and each value written out, the guard can read it.'
const FOREIGN_CONTAINER =
  'This container belongs to another Claude session: a change to it can break that session\'s run. This session\'s own is `tui-dev-<this session id>`.'
const ALL_CONTAINERS =
  'This command acts on every container, or on one it picks itself (`--all`, `--latest`, `--filter`): those of other Claude sessions too. This session\'s own is `tui-dev-<this session id>`.'
const GUARD_FAILED = 'The tui-dev guard failed to read this command, so it cannot say what the command reaches.'

// The guard is best effort, not complete: it reads the command line as written, and it catches
// mistakes, not an agent set on getting around it. A command that another program runs passes,
// such as `sh -c '...'`, `eval`, a heredoc fed to a shell, or a wrapper not in WRAPPER. A command
// given as an argument to `docker exec` or `podman exec` is not in command position, so it passes
// too: it runs in the container. So does the program after `tui-dev-tt.sh ... run --`, which runs in
// the sandbox, unless the call keeps the network or drops the sandbox: then the program is read as
// a command of its own.

const HEREDOC_BODY = /((?<!<)<<-?[ \t]*(["']?)([\w-]+)\2.*\n)[\s\S]*?^[ \t]*\3$/gm
const NOT_RUN = /\\(?:\r?\n|[\s\S])|(?<=^|\s)#.*|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/gm
const ESCAPED = /\\[\s\S]/g
const SUBSTITUTION = /\$\(|`/

// A quoted string stays one word that starts no command: its quotes become QUOTED in front, and
// its whitespace and the shell's separators become FILL.
const FILL = '\u0001'
const QUOTED = '\u0002'
const QUOTED_SEPARATORS = /[\s;&|()`]/g

const ASSIGNMENT = String.raw`\w+=(?:\$\(\([^()]*\)\)|\$\([^()]*\)|\`[^\`]*\`|[^\s$\`;&|(]|\$(?!\([^()]*\))|\`(?![^\`]*\`))*`
const KEYWORD = String.raw`if|then|elif|else|while|until|do|time|!|\{`
// Like getopt, a wrapper option that takes a value takes the next word, a dash-led one too
// (`env -u -u cmd`, `xargs -I -I cmd`).
const WRAPPER_VALUE_OPTION = String.raw`(?:-[uCsIadE]|--unset|--chdir|--signal|--kill-after|--arg-file|--delimiter)(?!\S)`
const WRAPPER = String.raw`(?:command(?!\s+-[vV])|exec|env|nohup|setsid|timeout|xargs)(?:\s+(?:${WRAPPER_VALUE_OPTION}\s+\S+|(?!${WRAPPER_VALUE_OPTION})-\S+|\d\S*))*`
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
const INPUT_TOOLS = String.raw`${PATH}(?:xdotool|wtype|ydotool|xte)`
const DISPLAY_TOOLS = String.raw`${PATH}(?:Xephyr|Xnest|Xvfb|Xwayland|xvfb-run|sway|gnome-shell|mutter|weston|cage)`
const CONTAINER = String.raw`${PATH}(?:docker|podman)`

const WATCHED = new RegExp(String.raw`(?=(${LEAD}(?:${TUI_TEST}|${TUI_DEV_TT}|${KITTY}|${INPUT_TOOLS}|${DISPLAY_TOOLS}|${CONTAINER})(?![\w./-])(?:[^;&|]|(?<=[<>])&|&(?=>))*))`, 'g')
const anchored = (tool: string) => new RegExp(String.raw`^${tool}(?![\w./-])`)
const IS_TUI_TEST = anchored(TUI_TEST)
const IS_TUI_DEV_TT = anchored(TUI_DEV_TT)
const IS_KITTY = anchored(KITTY)
const IS_INPUT_TOOL = anchored(INPUT_TOOLS)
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

// The tui-live kitty's socket: `unix:/run/user/<uid>/tui-live/tui-live-<id>.sock`, or `-<word>`
// after the id for a second one. An abstract socket, or one in a shared directory, is open to other
// local users.
function ownSocket(value: string, id: string) {
  const name = /^unix:\/run\/user\/\d+\/tui-live\/tui-live-([^/]+)\.sock$/.exec(value)?.[1]

  return name === id || (name?.startsWith(`${id}-`) ?? false)
}

// Help or version, asked before any subcommand, starts nothing.
function asksHelp(args: string[], valueFlags: Set<string>) {
  const { at } = scan(args, valueFlags)

  return args.slice(0, at).some(arg => HELP.has(arg)) && at === args.length
}

function tuiTestVerdict(words: string) {
  const own = beforeSeparator(argsOf(words, IS_TUI_TEST))
  const { at } = scan(own, TUI_TEST_VALUE_FLAGS)
  const subcommand = own[at] ?? ''

  if (asksHelp(own, TUI_TEST_VALUE_FLAGS) || (SESSION_FREE.has(subcommand) && !own.includes('--add') && !own.includes('--all'))) {
    return undefined
  }

  return DIRECT_TUI_TEST
}

function tuiDevTtVerdict(words: string, id: string) {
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

  // Where the sandbox is off or the host network stays, the program reaches what a host command
  // does: the user's X server and kitty through abstract sockets among them.
  const unsandboxed = own.includes('--no-sandbox') || own.includes('--network')
  const hostEnv = (after.get('--env') ?? []).some(value => HOST_ENV.test(value))

  return together([
    ownSession(session, id) ? undefined : FOREIGN_SESSION,
    hostEnv ? HOST_ENV_TO_APP : undefined,
    unsandboxed && args.includes('--') ? verdictOf(args.slice(args.indexOf('--') + 1).join(' '), id) : undefined,
  ])
}

// The options of `kitten @` before its command, and of `kitty` before its program, that take a
// value: an option after them is the command's or the program's own.
const REMOTE_VALUE_FLAGS = new Set(['--to', '--password', '--password-file', '--password-env', '--use-password'])
const KITTY_VALUE_FLAGS = new Set([
  '--listen-on', '-o', '--override', '--title', '-T', '--directory', '-d', '--detached-log', '--class', '--name', '--config',
  '-c', '--session', '--start-as', '--instance-group', '--watcher', '-w', '--app-id', '--os-window-tag', '--position',
])
const KITTENS_ON_USER_KITTY = new Set(['themes', 'broadcast'])

// kitty takes the last of a repeated option, so every value must be this session's socket.
function allOwnSockets(args: string[], valueFlags: Set<string>, flag: string, id: string) {
  const values = scan(args, valueFlags).values.get(flag) ?? []

  return values.length > 0 && values.every(value => ownSocket(value, id))
}

// `--single-instance` hands the program to a kitty that already runs, the user's own among them.
const SINGLE_INSTANCE = /^(?:-1|--single-instance(?:=.*)?)$/

// A redirection and its target: the shell takes them out of the arguments. One that starts a
// quoted word is that word's text, an argument, and so is a process substitution, `<(` or `>(`.
const REDIRECTION = /(?<=^|\s)(?:\d*|&)(?:<<<|<<-?|<>|>>|>\||[<>])(?!\()\s*\S*/g

const isOnlyHelp = (args: string[]) => args.length === 1 && (args[0] === '--help' || args[0] === '-h')
// kitty's own kittens. kitty runs any other name as the user's own Python, help flag or not.
const BUILT_IN_KITTENS = new Set([
  'ask', 'broadcast', 'choose_files', 'choose_fonts', 'clipboard', 'command_palette', 'desktop_ui', 'diff', 'dnd',
  'hints', 'hyperlinked_grep', 'icat', 'notify', 'pager', 'panel', 'query_terminal', 'quick_access_terminal',
  'remote_file', 'resize_window', 'show_key', 'ssh', 'themes', 'transfer', 'unicode_input',
])
const isBuiltIn = (command: string) => command === '@' || BUILT_IN_KITTENS.has(command.replaceAll('-', '_'))

// kitty may print its version or help, a built-in kitten or remote control its help, and kitten
// may show the keys it reads: none of them reaches a window or another kitty. Remote control
// reaches only this session's tui-live kitty, and a kitty starts unasked only as that one.
function kittyVerdict(words: string, id: string) {
  const args = argsOf(words.replace(REDIRECTION, ' '), IS_KITTY)
  const isKitten = /kitten$/.test(plain(words.split(/\s+/)[0] ?? ''))
  const kitten = isKitten ? args[0] : args[0] === '+kitten' ? args[1] : undefined
  const command = kitten ?? (args[0] === '@' ? '@' : undefined)
  const afterCommand = command === undefined ? [] : args.slice(args.indexOf(command) + 1)

  const isHelpOnly = isBuiltIn(command ?? '') && isOnlyHelp(afterCommand)
  if (HELP.has(args[0] ?? '') || kitten === 'show-key' || isHelpOnly) {
    return undefined
  }

  if (kitten === '@' || (!isKitten && args[0] === '@')) {
    const remote = args.slice(args.indexOf('@') + 1)

    return allOwnSockets(remote, REMOTE_VALUE_FLAGS, '--to', id) ? undefined : LIVE_KITTY
  }

  if (kitten !== undefined && KITTENS_ON_USER_KITTY.has(kitten)) {
    return KITTY_CONFIG
  }

  const options = args.slice(0, scan(args, KITTY_VALUE_FLAGS).at)

  return kitten === undefined && allOwnSockets(args, KITTY_VALUE_FLAGS, '--listen-on', id) && !options.some(option => SINGLE_INSTANCE.test(option)) ? undefined : KITTY_WINDOW
}

// The options of `docker` and `podman` themselves that take a value.
const GLOBAL_VALUE_FLAGS = new Set([
  '-H', '--host', '-c', '--context', '-l', '--log-level', '--url', '--connection', '--config', '--root', '--runroot',
  '--storage-driver', '--identity', '--cgroup-manager', '--events-backend', '--network-backend', '--runtime', '--tmpdir',
  '--module', '--tlscacert', '--tlscert', '--tlskey', '--out', '--hooks-dir', '--conmon', '--imagestore',
  '--network-config-dir', '--runtime-flag', '--storage-opt', '--volumepath', '--cdi-spec-dir', '--ssh', '--db-backend',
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
// Verbs that act on no container: an image, a list, the engine itself.
const OTHER_VERBS = new Set(['image', 'images', 'build', 'buildx', 'ps', 'ls', 'list', 'exists', 'events', 'history', 'version', 'info', 'pull', 'push', 'save', 'load', 'rmi', 'tag', 'volume', 'network', 'system', 'compose', 'login', 'logout', 'search', 'manifest'])
// `start -a` attaches; for these, `-a` is every container.
const ALL_VERBS = new Set(['rm', 'kill', 'stop', 'restart', 'pause', 'unpause'])

// A mount source as its canonical absolute path, with the home directory as `/~`; undefined for
// a relative path or a named volume, which this guard cannot resolve.
function canonicalSource(source: string) {
  const home = source.replace(/^~(?=\/|$)/, '/~')

  if (!home.startsWith('/')) {
    return undefined
  }

  const parts: string[] = []

  for (const part of home.split('/')) {
    if (part === '..') {
      parts.pop()
    } else if (part && part !== '.') {
      parts.push(part)
    }
  }

  return `/${parts.join('/')}`.replace(/^\/var\/run(?=\/|$)/, '/run')
}

const FORBIDDEN_EXACT = new Set(['/', '/tmp', '/run', '/var', '/home', '/var/home', '/root', '/~'])
const FORBIDDEN_UNDER = /^\/(?:proc|dev|sys)(?:\/|$)|^(?:\/~|(?:\/var)?\/home\/[^/]+|\/root)\/(?:\.ssh|\.gnupg|\.password-store)(?:\/|$)|^\/tmp\/(?:ssh-|tmux-|kitty)|^(?:\/tmp\/\.X11-unix|\/run\/user|\/run\/docker\.sock|\/run\/podman|\/run\/dbus)(?:\/|$)|wayland-|\/bus$|docker\.sock/

function forbidden(canonical: string) {
  return FORBIDDEN_EXACT.has(canonical) || /^(?:\/var)?\/home\/[^/]+$/.test(canonical) || FORBIDDEN_UNDER.test(canonical)
}

// A named volume is the engine's own; a relative path this guard cannot resolve.
function mountVerdict(source: string) {
  const canonical = canonicalSource(source)

  if (canonical === undefined) {
    return /^[\w][\w.-]*$/.test(source) ? undefined : CONTAINER_UNREAD
  }

  return forbidden(canonical) ? CONTAINER_UNSAFE : undefined
}

// `--mount type=bind,source=/x,target=/y`; a volume over a device is a mount of that device.
function mountOptionVerdict(value: string) {
  const fields = new Map(value.split(',').map(field => {
    const [key = '', ...rest] = field.split('=')

    return [key.toLowerCase(), rest.join('=')] as const
  }))
  const source = fields.get('source') ?? fields.get('src')

  if (/(?:^|,)volume-opt=device=/i.test(value)) {
    return CONTAINER_UNSAFE
  }

  return source === undefined ? undefined : mountVerdict(source)
}

const KITTY_IMAGE = /^(?:localhost\/)?tui-dev-kitty(?::|$)/
// A word the shell computes or expands, which this guard cannot see: `$(...)`, `$NAME`, `{a,b}`, `tui-*`.
const EXPANDED = /[$`{}*?[\]]|SUBSTITUTION/

// podman trims the front of a variable's name.
const safeEnv = (value: string) => !HOST_ENV.test(value.trimStart()) && !value.includes('*')
// docker and podman read a boolean as Go's strconv.ParseBool does.
const isOn = (value: string | undefined) => value === undefined || !/^(?:false|0|f)$/i.test(value)
const NAMESPACE_FLAGS = new Set(['--network', '--net', '--pid', '--ipc', '--uts', '--cgroupns'])
const SHARED_NAMESPACE = /^(?:host|container:|ns:)/
// A user-mode network that maps the host's loopback services into the container, or forwards its
// ports to them.
const HOST_LOOPBACK = /allow_host_loopback=true|map-host-loopback|--map-gw|(?:^|[:,])(?:-[TU]|--(?:tcp|udp)-ns)(?![,=]none\b)/
// Short run flags that take a value; the rest of a group (`-itv`) are switches.
const SHORT_VALUE = new Set(['a', 'c', 'e', 'h', 'l', 'm', 'p', 'u', 'v', 'w'])
const LONG_VALUE = new Set([
  '--name', '--network', '--net', '--pid', '--ipc', '--uts', '--cgroupns', '--userns', '--user', '--cap-add', '--cap-drop',
  '--device', '--device-cgroup-rule', '--security-opt', '--volume', '--mount', '--volumes-from', '--env', '--env-file',
  '--workdir', '--label', '--hostname', '--entrypoint', '--publish', '--attach', '--memory', '--cpu-shares', '--add-host',
  '--dns', '--tmpfs', '--pod', '--platform', '--pull', '--restart', '--log-driver', '--log-opt', '--stop-signal', '--gpus',
  '--rootfs',
])

// The options of a run, each as its flag and value, up to the tui-kitty image or `--`. A word that
// is no flag and not the image is the value of a flag this guard does not know.
function runOptions(words: string[]) {
  const options: Array<[string, string | undefined]> = []

  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''

    if (word === '--' || KITTY_IMAGE.test(word)) {
      break
    }

    if (!word.startsWith('-') || word === '-') {
      continue
    }

    if (word.startsWith('--')) {
      const [flag = '', inline] = word.split(/=(.*)/s)

      options.push([flag, LONG_VALUE.has(flag) ? inline ?? words[++i] : inline])
      continue
    }

    for (let j = 1; j < word.length; j++) {
      const letter = word[j] ?? ''

      if (SHORT_VALUE.has(letter)) {
        options.push([`-${letter}`, word.slice(j + 1).replace(/^=/, '') || words[++i]])
        break
      }

      options.push([`-${letter}`, undefined])
    }
  }

  return options
}

function optionVerdict(flag: string, value: string | undefined): Verdict {
  if (flag === '--privileged' || flag === '--env-host') {
    return isOn(value) ? CONTAINER_UNSAFE : undefined
  }

  if (flag === '--cap-add' || flag === '--device' || flag === '--device-cgroup-rule' || flag === '--gpus' || flag === '--rootfs') {
    return CONTAINER_UNSAFE
  }

  if (flag === '--env-file' || flag === '--volumes-from') {
    return CONTAINER_UNREAD
  }

  if (value === undefined) {
    return undefined
  }

  if (EXPANDED.test(value)) {
    return CONTAINER_UNREAD
  }

  if (NAMESPACE_FLAGS.has(flag)) {
    return SHARED_NAMESPACE.test(value) || HOST_LOOPBACK.test(value) ? CONTAINER_UNSAFE : undefined
  }

  if (flag === '--security-opt') {
    return /unconfined|disable|^unmask|spc_t/.test(value) ? CONTAINER_UNSAFE : undefined
  }

  if (flag === '-e' || flag === '--env') {
    return safeEnv(value) ? undefined : CONTAINER_UNSAFE
  }

  if (flag === '-v' || flag === '--volume') {
    return mountVerdict(value.split(':')[0] ?? '')
  }

  return flag === '--mount' ? mountOptionVerdict(value) : undefined
}

function runVerdict(words: string[], id: string) {
  // The run's own words end at the tui-kitty image or `--`: after them come the app's.
  const end = words.findIndex(word => word === '--' || KITTY_IMAGE.test(word))
  const own = end < 0 ? words : words.slice(0, end)
  const names = own.flatMap((word, i) => (word === '--name' ? [own[i + 1] ?? ''] : word.startsWith('--name=') ? [word.slice(7)] : []))
  // `--name {,tui}-dev-<id>` or `--name tui${E}-dev-<id>`.
  const unread = names.some(name => EXPANDED.test(name)) && words.some(word => word.includes('tui'))

  // A tui-dev container has a tui-dev name or runs the tui-kitty image.
  if (!unread && !names.some(name => name.startsWith('tui-dev-')) && !words.some(word => KITTY_IMAGE.test(word))) {
    return undefined
  }

  return together([
    own.some(word => EXPANDED.test(word)) || names.length === 0 ? CONTAINER_UNREAD : undefined,
    ...names.filter(name => !EXPANDED.test(name) && !ownContainer(name, id)).map(name => (name.startsWith('tui-dev-') ? FOREIGN_CONTAINER : CONTAINER_UNREAD)),
    ...runOptions(words).map(([flag, value]) => optionVerdict(flag, value)),
  ])
}

// exec's short flags that take a value; the rest of a group (`-iu root`) are switches.
const EXEC_SHORT_VALUE = new Set(['e', 'u', 'w'])

function verbVerdict(verb: string, rest: string[], id: string) {
  const valueFlags = VERB_VALUE_FLAGS[verb] ?? new Set<string>()
  const positionals: string[] = []
  const verdicts: Verdict[] = []

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    const [flag = ''] = arg.split('=')

    if (!arg.startsWith('-') || arg === '-') {
      positionals.push(arg)

      // exec runs its command after the container: the command's words are its own.
      if (verb === 'exec') {
        break
      }

      continue
    }

    // `--all`, `--latest` and `--filter` pick containers themselves, those of other sessions too.
    if (/^--(?:all|latest|filter)$/.test(flag) || (/^-[a-zA-Z]+$/.test(flag) && !valueFlags.has(flag) && /[al]/.test(flag) && (ALL_VERBS.has(verb) || flag.includes('l')))) {
      verdicts.push(ALL_CONTAINERS)
      i += flag === '--filter' && !arg.includes('=') ? 1 : 0
      continue
    }

    if (verb === 'exec' && !arg.startsWith('--')) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j] ?? ''

        if (EXEC_SHORT_VALUE.has(letter)) {
          const value = arg.slice(j + 1).replace(/^=/, '') || rest[++i] || ''

          verdicts.push(letter === 'e' && !safeEnv(value) ? CONTAINER_UNSAFE : undefined)
          break
        }
      }

      continue
    }

    if (verb === 'exec') {
      const env = flag === '--env' ? (arg.includes('=') ? arg.slice(flag.length + 1) : rest[i + 1] ?? '') : undefined

      verdicts.push(
        flag === '--privileged' && isOn(arg.split('=')[1]) ? CONTAINER_UNSAFE : undefined,
        env !== undefined && !safeEnv(env) ? CONTAINER_UNSAFE : undefined,
        flag === '--env-file' ? CONTAINER_UNREAD : undefined,
      )
    }

    i += valueFlags.has(flag) && !arg.includes('=') ? 1 : 0
  }

  // exec takes one container, then its command; cp names a container before the `:` of a path.
  const containers = verb === 'cp' ? positionals.filter(arg => arg.includes(':')).map(arg => arg.split(':')[0] ?? '') : positionals

  return together([
    ...verdicts,
    containers.some(name => EXPANDED.test(name)) ? CONTAINER_UNREAD : undefined,
    containers.some(name => name.startsWith('tui-dev-') && !ownContainer(name, id)) ? FOREIGN_CONTAINER : undefined,
  ])
}

// Only tui-dev's own containers are guarded: a container of another tool keeps its own flags.
function containerVerdict(words: string, id: string) {
  // An escape outside quotes reaches the engine as the bare character: `--privi\leged`.
  const args = argsOf(words, IS_CONTAINER).map(arg => arg.replace(/\\(.)/g, '$1'))
  let { at } = scan(args, GLOBAL_VALUE_FLAGS)
  let verb = args[at] ?? ''

  if (verb === 'container') {
    at += 1
    verb = args[at] ?? ''
  }

  const rest = args.slice(at + 1)

  if (verb === 'run' || verb === 'create') {
    return runVerdict(rest, id)
  }

  if (CONTAINER_VERBS.has(verb)) {
    return verbVerdict(verb, rest, id)
  }

  // A global flag this guard does not know took its value as the verb.
  return OTHER_VERBS.has(verb) || !args.some(arg => arg.includes('tui-dev')) ? undefined : CONTAINER_UNREAD
}

const asksToolHelp = (words: string, tool: RegExp) => {
  const args = argsOf(words, tool)

  return args.length === 1 && /^--(?:version|help)$/.test(args[0] ?? '')
}

function verdictOf(run: string, id: string): Verdict {
  const assigned = run.match(LEADING)?.[0] ?? ''
  const words = withoutSubstitutions(run.slice(assigned.length)).trim()

  if (IS_TUI_DEV_TT.test(words)) {
    return tuiDevTtVerdict(words, id)
  }

  if (IS_TUI_TEST.test(words)) {
    return tuiTestVerdict(words)
  }

  if (IS_KITTY.test(words)) {
    return kittyVerdict(words, id)
  }

  if (IS_INPUT_TOOL.test(words)) {
    return asksToolHelp(words, IS_INPUT_TOOL) ? undefined : INPUT_INJECTOR
  }

  if (IS_DISPLAY_TOOL.test(words)) {
    return asksToolHelp(words, IS_DISPLAY_TOOL) ? undefined : DISPLAY_SERVER
  }

  return IS_CONTAINER.test(words) ? containerVerdict(words, id) : undefined
}

// The commands this guard reads, each with its arguments.
function watchedRuns(command: string) {
  return runnable(command)
    .split(/\r?\n/)
    .flatMap(line => Array.from(line.matchAll(WATCHED), ([, run = '']) => run))
}

async function commandVerdict(id: () => Promise<string>, command: string) {
  const runs = watchedRuns(command)

  if (runs.length === 0) {
    return undefined
  }

  const session = await id()

  return together(runs.map(run => verdictOf(run, session)))
}

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user stays theirs.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting

export const register: Register = on => {
  // The permission check: the question goes to the user, whatever the mode, and is a deny where
  // nobody can be asked. A deny of the user's own rules stands.
  on('tool.check', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const { command } = e.input as { command?: string }
    const reason = await commandVerdict(() => $.session.id(), command ?? '')

    if (reason === undefined) {
      return next(e)
    }

    const below = await next(e)

    return below.decision === 'deny' ? below : { decision: 'ask', reason }
  }).catch(async ($, e, next) => {
    const below = await next(e)

    return below.decision === 'deny' ? below : { decision: 'ask', reason: GUARD_FAILED }
  })

  // The skill's allowed-tools make the engine ask before it loads the skill, and in the default
  // mode of a headless run nobody can answer, so the skill never loads.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && skill === 'tui-dev:tui-drive' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))
}
