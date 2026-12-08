import type { Register, ToolCheckResult } from 'claude-code'

// A deny stops what can reach the user's own kitty, their input or another Claude session; an ask
// puts to the user what is safe only where they agree.
type Verdict = { decision: 'deny' | 'ask'; reason: string }
const deny = (reason: string): Verdict => ({ decision: 'deny', reason })
const ask = (reason: string): Verdict => ({ decision: 'ask', reason })

const DIRECT_TUI_TEST =
  'This tui-test call runs around tui-dev\'s wrapper, tui-drive\'s scripts/tui-dev-tt.sh, so the app gets the session\'s KITTY_*, DISPLAY, D-Bus and tokens and can reach the sessions of other agents. The wrapper call is `<wrapper path> --session claude-<this session id> <command>`, with the `Wrapper:` path the tui-drive skill prints.'
const FOREIGN_SESSION =
  'This tui-dev wrapper call names no session of this Claude session, so it can reach the terminal of another agent or the shared default one. Name the session `claude-<this session id>`, or `claude-<this session id>-<word>` for a second one.'
const HOST_ENV_TO_APP =
  "This tui-dev wrapper call hands the app the user's display, session bus, kitty or agent socket through `--env`."
const LIVE_KITTY =
  "This kitty or kitten command acts on the user's own kitty: through its remote control it can type into this session and the terminals of other agents. Remote control may reach only this session's tui-live kitty, as `kitten @ --to unix:<dir>/tui-live-<this session id>.sock <command>`; the user starts that kitty with /tui-dev:tui-live."
const KITTY_WINDOW =
  "This kitty or kitten command opens a window on the user's screen or acts on their terminal. tui-dev's own kitty windows are this session's tui-live kitty (`--listen-on unix:<dir>/tui-live-<this session id>.sock`), which the user starts with /tui-dev:tui-live, and the /tui-dev:tui-kitty container."
const INPUT_INJECTOR =
  "This command types or clicks into the user's windows, this session and the terminals of other agents among them. Send keys with `key press` through the tui-drive skill's wrapper, or with `kitten @ send-key` to this session's tui-live kitty."
const DISPLAY_SERVER =
  "This command starts a display server or a compositor on the user's machine, where it can open a window on their screen."
const CONTAINER_UNSAFE =
  "This tui-dev container would reach the user's desktop, devices or host through one of these, which tui-dev refuses: `--privileged`; `--network`, `--net`, `--pid`, `--ipc`, `--uts` or `--cgroupns` set to host, `container:` or `ns:`; `--cap-add`; `--device` or `--device-cgroup-rule`; an unconfined or unmasked `--security-opt`; `--env-host`; an `-e` of DISPLAY, WAYLAND_DISPLAY, DBUS_SESSION_BUS_ADDRESS, XAUTHORITY, SSH_AUTH_SOCK, KITTY_LISTEN_ON, KITTY_WINDOW_ID, CLAUDE_CODE_MESSAGING_SOCKET or a `*`; a mount of /, /tmp, /run, /var, /home, /root, /proc, /dev, /sys, the home directory itself, its .ssh, .gnupg or .password-store, a display or bus socket, or the docker socket. Drop that flag."
const CONTAINER_UNREAD =
  'This guard cannot read this container command, and it may name a tui-dev container or reach the user\'s desktop: a computed name or value, an `--env-file`, `--volumes-from`, or a mount from a relative path.'
const FOREIGN_CONTAINER =
  'This container belongs to another Claude session. Act only on `tui-dev-<this session id>`.'
const ALL_CONTAINERS =
  'This command acts on every container, or on one it picks itself (`--all`, `--latest`, `--filter`): those of other Claude sessions too. Name your own: `tui-dev-<this session id>`.'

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

const WATCHED = new RegExp(String.raw`(?=(${LEAD}(?:${TUI_TEST}|${TUI_DEV_TT}|${KITTY}|${INPUT_TOOLS}|${DISPLAY_TOOLS}|${CONTAINER})(?![\w./-])[^;&|]*))`, 'g')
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

// The tui-live kitty's socket: `unix:<dir>/tui-live-<id>.sock`, or `-<word>` after the id for a
// second one, on a path or abstract.
function ownSocket(value: string, id: string) {
  const name = value.replace(/^unix:/, '').split(/[/@]/).pop() ?? ''

  return name === `tui-live-${id}.sock` || (name.startsWith(`tui-live-${id}-`) && name.endsWith('.sock'))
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

  return ask(DIRECT_TUI_TEST)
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

  if (!ownSession(session, id)) {
    return deny(FOREIGN_SESSION)
  }

  if ((after.get('--env') ?? []).some(value => HOST_ENV.test(value))) {
    return ask(HOST_ENV_TO_APP)
  }

  // Where the sandbox is off or the host network stays, the program reaches what a host command
  // does: the user's X server and kitty through abstract sockets among them.
  if (args.includes('--') && (own.includes('--no-sandbox') || own.includes('--network'))) {
    return verdictOf(args.slice(args.indexOf('--') + 1).join(' '), id)
  }

  return undefined
}

// The value of `--flag value` or `--flag=value`.
function optionValue(args: string[], flag: string) {
  const at = args.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`))

  return at < 0 ? undefined : args[at] === flag ? args[at + 1] : args[at]?.slice(flag.length + 1)
}

// kitty may print its version or help, and kitten may show the keys it reads: neither reaches a
// window or another kitty. Remote control reaches only this session's tui-live kitty, and a kitty
// starts unasked only as that one.
function kittyVerdict(words: string, id: string) {
  const args = argsOf(words, IS_KITTY)
  const isKitten = /kitten$/.test(plain(words.split(/\s+/)[0] ?? ''))
  const kitten = isKitten ? args[0] : args[0] === '+kitten' ? args[1] : undefined

  if (HELP.has(args[0] ?? '') || kitten === 'show-key') {
    return undefined
  }

  if (kitten === '@' || (!isKitten && args[0] === '@')) {
    return ownSocket(optionValue(args, '--to') ?? '', id) ? undefined : deny(LIVE_KITTY)
  }

  return kitten === undefined && ownSocket(optionValue(args, '--listen-on') ?? '', id) ? undefined : ask(KITTY_WINDOW)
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

const FORBIDDEN_EXACT = new Set(['/', '/tmp', '/run', '/var', '/home', '/root', '/~'])
const FORBIDDEN_UNDER = /^\/(?:proc|dev|sys)(?:\/|$)|^(?:\/~|\/home\/[^/]+|\/root)\/(?:\.ssh|\.gnupg|\.password-store)(?:\/|$)|^\/tmp\/(?:ssh-|tmux-|kitty)|^(?:\/tmp\/\.X11-unix|\/run\/user|\/run\/docker\.sock|\/run\/podman|\/run\/dbus)(?:\/|$)|wayland-|\/bus$|docker\.sock/

function forbidden(canonical: string) {
  return FORBIDDEN_EXACT.has(canonical) || /^\/home\/[^/]+$/.test(canonical) || FORBIDDEN_UNDER.test(canonical)
}

// A named volume is the engine's own; a relative path this guard cannot resolve.
function mountVerdict(source: string) {
  const canonical = canonicalSource(source)

  if (canonical === undefined) {
    return /^[\w][\w.-]*$/.test(source) ? undefined : ask(CONTAINER_UNREAD)
  }

  return forbidden(canonical) ? deny(CONTAINER_UNSAFE) : undefined
}

// `--mount type=bind,source=/x,target=/y`; a volume over a device is a mount of that device.
function mountOptionVerdict(value: string) {
  const fields = new Map(value.split(',').map(field => {
    const [key = '', ...rest] = field.split('=')

    return [key.toLowerCase(), rest.join('=')] as const
  }))
  const source = fields.get('source') ?? fields.get('src')

  if (/(?:^|,)volume-opt=device=/i.test(value)) {
    return deny(CONTAINER_UNSAFE)
  }

  return source === undefined ? undefined : mountVerdict(source)
}

const KITTY_IMAGE = /^(?:localhost\/)?tui-dev-kitty(?::|$)/
// A word the shell computes or expands, which this guard cannot see: `$(...)`, `$NAME`, `{a,b}`, `tui-*`.
const EXPANDED = /[$`{}*?[\]]|SUBSTITUTION/

// podman trims the front of a variable's name.
const safeEnv = (value: string) => !HOST_ENV.test(value.trimStart()) && !value.includes('*')
const isOn = (value: string | undefined) => value === undefined || value === 'true'
const NAMESPACE_FLAGS = new Set(['--network', '--net', '--pid', '--ipc', '--uts', '--cgroupns'])
const SHARED_NAMESPACE = /^(?:host|container:|ns:)/
// Short run flags that take a value; the rest of a group (`-itv`) are switches.
const SHORT_VALUE = new Set(['a', 'c', 'e', 'h', 'l', 'm', 'p', 'u', 'v', 'w'])
const LONG_VALUE = new Set([
  '--name', '--network', '--net', '--pid', '--ipc', '--uts', '--cgroupns', '--userns', '--user', '--cap-add', '--cap-drop',
  '--device', '--device-cgroup-rule', '--security-opt', '--volume', '--mount', '--volumes-from', '--env', '--env-file',
  '--workdir', '--label', '--hostname', '--entrypoint', '--publish', '--attach', '--memory', '--cpu-shares', '--add-host',
  '--dns', '--tmpfs', '--pod', '--platform', '--pull', '--restart', '--log-driver', '--log-opt', '--stop-signal',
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

function optionVerdict(flag: string, value: string | undefined): Verdict | undefined {
  if (flag === '--privileged' || flag === '--env-host') {
    return isOn(value) ? deny(CONTAINER_UNSAFE) : undefined
  }

  if (flag === '--cap-add' || flag === '--device' || flag === '--device-cgroup-rule') {
    return deny(CONTAINER_UNSAFE)
  }

  if (flag === '--env-file' || flag === '--volumes-from') {
    return ask(CONTAINER_UNREAD)
  }

  if (value === undefined) {
    return undefined
  }

  if (EXPANDED.test(value)) {
    return ask(CONTAINER_UNREAD)
  }

  if (NAMESPACE_FLAGS.has(flag)) {
    return SHARED_NAMESPACE.test(value) ? deny(CONTAINER_UNSAFE) : undefined
  }

  if (flag === '--security-opt') {
    return /unconfined|disable|^unmask/.test(value) ? deny(CONTAINER_UNSAFE) : undefined
  }

  if (flag === '-e' || flag === '--env') {
    return safeEnv(value) ? undefined : deny(CONTAINER_UNSAFE)
  }

  if (flag === '-v' || flag === '--volume') {
    return mountVerdict(value.split(':')[0] ?? '')
  }

  return flag === '--mount' ? mountOptionVerdict(value) : undefined
}

function runVerdict(words: string[], id: string) {
  const names = words.flatMap((word, i) => (word === '--name' ? [words[i + 1] ?? ''] : word.startsWith('--name=') ? [word.slice(7)] : []))

  // `--name {,tui}-dev-<id>` or `--name tui${E}-dev-<id>`.
  if (names.some(name => EXPANDED.test(name)) && words.some(word => word.includes('tui'))) {
    return ask(CONTAINER_UNREAD)
  }

  // A tui-dev container has a tui-dev name or runs the tui-kitty image.
  if (!names.some(name => name.startsWith('tui-dev-')) && !words.some(word => KITTY_IMAGE.test(word))) {
    return undefined
  }

  const verdicts = [
    ...names.filter(name => !ownContainer(name, id)).map(name => (name.startsWith('tui-dev-') ? deny(FOREIGN_CONTAINER) : ask(CONTAINER_UNREAD))),
    ...runOptions(words).map(([flag, value]) => optionVerdict(flag, value)),
  ]

  return verdicts.find(verdict => verdict?.decision === 'deny') ?? verdicts.find(verdict => verdict !== undefined)
}

function verbVerdict(verb: string, rest: string[], id: string) {
  const valueFlags = VERB_VALUE_FLAGS[verb] ?? new Set<string>()
  const positionals: string[] = []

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
      return deny(ALL_CONTAINERS)
    }

    if (verb === 'exec') {
      const env = flag === '-e' || flag === '--env' ? (arg.includes('=') ? arg.slice(flag.length + 1) : rest[i + 1] ?? '') : /^-e./.test(arg) ? arg.slice(2) : undefined

      if (flag === '--privileged' || (env !== undefined && !safeEnv(env))) {
        return deny(CONTAINER_UNSAFE)
      }

      if (flag === '--env-file') {
        return ask(CONTAINER_UNREAD)
      }
    }

    i += valueFlags.has(flag) && !arg.includes('=') ? 1 : 0
  }

  // exec takes one container, then its command; cp names a container before the `:` of a path.
  const containers = verb === 'cp' ? positionals.filter(arg => arg.includes(':')).map(arg => arg.split(':')[0] ?? '') : positionals

  if (containers.some(name => EXPANDED.test(name))) {
    return ask(CONTAINER_UNREAD)
  }

  return containers.some(name => name.startsWith('tui-dev-') && !ownContainer(name, id)) ? deny(FOREIGN_CONTAINER) : undefined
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
  return OTHER_VERBS.has(verb) || !args.some(arg => arg.includes('tui-dev')) ? undefined : ask(CONTAINER_UNREAD)
}

const asksToolHelp = (words: string, tool: RegExp) => {
  const args = argsOf(words, tool)

  return args.length === 1 && /^--(?:version|help)$/.test(args[0] ?? '')
}

function verdictOf(run: string, id: string): Verdict | undefined {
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
    return asksToolHelp(words, IS_INPUT_TOOL) ? undefined : deny(INPUT_INJECTOR)
  }

  if (IS_DISPLAY_TOOL.test(words)) {
    return asksToolHelp(words, IS_DISPLAY_TOOL) ? undefined : ask(DISPLAY_SERVER)
  }

  return IS_CONTAINER.test(words) ? containerVerdict(words, id) : undefined
}

// The commands this guard reads, each with its arguments.
function watchedRuns(command: string) {
  return runnable(command)
    .split(/\r?\n/)
    .flatMap(line => Array.from(line.matchAll(WATCHED), ([, run = '']) => run))
}

// A deny of any part wins over an ask of another.
async function commandVerdict(id: () => Promise<string>, command: string) {
  const runs = watchedRuns(command)

  if (runs.length === 0) {
    return undefined
  }

  const session = await id()
  const verdicts = runs.map(run => verdictOf(run, session))

  return verdicts.find(verdict => verdict?.decision === 'deny') ?? verdicts.find(verdict => verdict !== undefined)
}

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user stays theirs.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting

export const register: Register = on => {
  // The permission check: an ask goes to the user, whatever the mode, and is a deny where nobody can
  // be asked. No .catch: where the guard fails, the engine skips it, and tool.call still denies.
  on('tool.check', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const { command } = e.input as { command?: string }
    const verdict = await commandVerdict(() => $.session.id(), command ?? '')

    if (verdict === undefined) {
      return next(e)
    }

    if (verdict.decision === 'deny') {
      $.ui.toast('tui-dev blocked a terminal command')

      return { decision: 'deny', reason: verdict.reason }
    }

    const below = await next(e)

    return below.decision === 'deny' ? below : { decision: 'ask', reason: verdict.reason }
  })

  // The call itself, where no check ran: denies only, as an ask was the check's to put.
  on('tool.call', { tool: ['Bash', 'Monitor'] }, async ($, e, next) => {
    const verdict = await commandVerdict(() => $.session.id(), e.command ?? '')

    if (verdict?.decision === 'deny') {
      $.ui.toast('tui-dev blocked a terminal command')

      return { deny: verdict.reason }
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
