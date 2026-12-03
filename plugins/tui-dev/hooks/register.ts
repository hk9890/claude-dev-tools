import type { Register, ToolCheckResult } from 'claude-code'

const DIRECT_TUI_TEST =
  'tui-dev runs tui-test only through its wrapper, tui-drive\'s scripts/tui-dev-tt.sh, which keeps the app off the user\'s desktop: call `<wrapper path> --session claude-<this session id> <command>`, with the `Wrapper:` path the tui-drive skill prints. A direct tui-test call hands the app the session\'s KITTY_*, DISPLAY, D-Bus and tokens, and reaches the sessions of other agents.'
const FOREIGN_SESSION =
  'This tui-dev wrapper call names no session of this Claude session, so it can reach the terminal of another agent or the shared default one. Name the session `claude-<this session id>`, or `claude-<this session id>-<word>` for a second one.'
const LIVE_KITTY =
  "This kitty or kitten command acts on the user's own kitty or opens a window on their screen. Drive the app through the tui-drive skill's wrapper; for a screenshot in real kitty, ask the user to type /tui-dev:tui-kitty, which runs kitty in a container."
const DISPLAY_SERVER =
  "This command starts a display server or a compositor, or injects input, on the user's machine, where it can open a window on their screen or type into their windows. Send keys with `key press` through the tui-drive skill's wrapper; a real kitty runs only inside the /tui-dev:tui-kitty container."
const CONTAINER_UNSAFE =
  "This tui-dev container would reach the user's display, session bus, docker daemon or files. Start it as the tui-kitty skill says: `--network none`, `--cap-drop ALL`, `--security-opt no-new-privileges`, no `--privileged`, no host PID or IPC, no DISPLAY, WAYLAND_DISPLAY, DBUS_SESSION_BUS_ADDRESS, XAUTHORITY, SSH_AUTH_SOCK or KITTY_LISTEN_ON, no `--env-file`, and no mount of /, /tmp, /run, /var, /home, the home directory itself, a display or bus socket, or the docker socket."
const FOREIGN_CONTAINER =
  'This container belongs to another Claude session. Act only on `tui-dev-<this session id>`.'

// The guard is best effort, not complete: it reads the command line as written. A command that
// another program runs passes, such as `bash -c '...'`, `sh -c '...'`, `eval`, a heredoc fed to a
// shell, or a wrapper not in WRAPPER. A command given as an argument to `docker exec`, `podman exec`
// or `tui-dev-tt run --` is not in command position, so it passes too: there it runs in the
// container or in the sandbox, not on the user's desktop.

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
const RUN = String.raw`(?:${MISE_RUNNER}\s+)?`

const TUI_TEST = String.raw`${RUN}${PATH}tui-test`
const TUI_DEV_TT = String.raw`${PATH}tui-dev-tt(?:\.sh)?`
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

// The subcommand is the first word that is not a flag or the value of one; the value of a flag is
// returned by name.
function parse(args: string[], valueFlags: Set<string>) {
  const values = new Map<string, string>()
  let subcommand = ''

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const [flag, inline] = arg.split(/=(.*)/s)

    if (valueFlags.has(flag ?? '')) {
      values.set(flag ?? '', inline ?? args[++i] ?? '')
    } else if (!arg.startsWith('-')) {
      subcommand = arg
      break
    }
  }

  return { subcommand, values }
}

const ownSession = (name: string, id: string) => name === `claude-${id}` || name.startsWith(`claude-${id}-`)

function tuiTestRefusal(words: string) {
  const args = argsOf(words, IS_TUI_TEST)
  const { subcommand } = parse(args, TUI_TEST_VALUE_FLAGS)

  if (args.some(arg => HELP.has(arg)) || (SESSION_FREE.has(subcommand) && !args.includes('--add') && !args.includes('--all'))) {
    return undefined
  }

  return DIRECT_TUI_TEST
}

function tuiDevTtRefusal(words: string, id: string) {
  // The program after `--` runs in the sandbox: its words are the app's, not tui-dev-tt's.
  const args = argsOf(words, IS_TUI_DEV_TT)
  const own = args.includes('--') ? args.slice(0, args.indexOf('--')) : args
  const { subcommand, values } = parse(own, TUI_DEV_TT_VALUE_FLAGS)

  if (own.some(arg => HELP.has(arg)) || SESSION_FREE.has(subcommand)) {
    return undefined
  }

  return ownSession(values.get('--session') ?? '', id) ? undefined : FOREIGN_SESSION
}

// kitty may print its version or help, and kitten may show the keys it reads: neither reaches a
// window or another kitty.
function kittyRefusal(words: string) {
  const args = argsOf(words, IS_KITTY)
  const isKitten = /kitten$/.test(plain(words.split(/\s+/)[0] ?? ''))
  const kitten = isKitten ? args[0] : args[0] === '+kitten' ? args[1] : undefined

  return HELP.has(args[0] ?? '') || kitten === 'show-key' ? undefined : LIVE_KITTY
}

// The host paths a tui-dev container may not mount, and the variables it may not take.
const NAMESPACE_FLAGS = new Set(['--pid', '--ipc', '--uts', '--userns', '--network', '--net'])
const HOST_ENV = /^(?:DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|XAUTHORITY|SSH_AUTH_SOCK|KITTY_LISTEN_ON)(?:=|$)/
const HOME_PATH = String.raw`(?:~|\$HOME|\$\{HOME\}|/home/[^/:,]+|/root)`
const FORBIDDEN_SOURCE = new RegExp(
  String.raw`^(?:/|/tmp|/run|/var|/var/run|/home|${HOME_PATH})/?$|^(?:/tmp/\.X11-unix|/run/user|/var/run/docker\.sock|/run/docker\.sock|/run/podman|/run/dbus|/var/run/dbus)(?:/|$)|wayland-|/bus$|docker\.sock`,
)

function mountSources(args: string[]) {
  const sources: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const [flag, inline] = arg.split(/=(.*)/s)

    if (flag === '-v' || flag === '--volume') {
      sources.push((inline ?? args[++i] ?? '').split(':')[0] ?? '')
    } else if (arg.startsWith('-v') && arg.length > 2 && !arg.startsWith('--')) {
      sources.push(arg.slice(2).split(':')[0] ?? '')
    } else if (flag === '--mount') {
      const spec = inline ?? args[++i] ?? ''
      const source = /(?:^|,)(?:source|src)=([^,]*)/.exec(spec)?.[1]

      if (source !== undefined) {
        sources.push(source)
      }
    }
  }

  return sources
}

// The value of each namespace flag, written as `--flag value` or `--flag=value`.
function namespaces(args: string[]) {
  const values = new Map<string, string>()

  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = (args[i] ?? '').split(/=(.*)/s)

    if (NAMESPACE_FLAGS.has(flag ?? '')) {
      values.set(flag === '--net' ? '--network' : (flag ?? ''), inline ?? args[++i] ?? '')
    }
  }

  return values
}

function envValues(args: string[]) {
  const values: string[] = []

  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = (args[i] ?? '').split(/=(.*)/s)

    if (flag === '-e' || flag === '--env') {
      values.push(inline ?? args[++i] ?? '')
    } else if (flag === '--env-file') {
      values.push('DISPLAY')
    }
  }

  return values
}

const CONTAINER_VERBS = new Set(['exec', 'rm', 'kill', 'stop', 'logs', 'inspect', 'cp', 'attach', 'restart', 'start'])

// Only tui-dev's own containers are guarded: a container of another tool keeps its own flags.
function containerRefusal(words: string, id: string) {
  const args = argsOf(words, IS_CONTAINER)
  const verbAt = args.findIndex(arg => !arg.startsWith('-'))
  const verb = args[verbAt] ?? ''
  const rest = args.slice(verbAt + 1)
  const own = (name: string) => name === `tui-dev-${id}` || name.startsWith(`tui-dev-${id}-`)

  if (verb === 'run' || verb === 'create') {
    const { values } = parse(rest, new Set(['--name']))
    const name = values.get('--name') ?? ''

    if (!name.startsWith('tui-dev-')) {
      return undefined
    }

    if (!own(name)) {
      return FOREIGN_CONTAINER
    }

    const ns = namespaces(rest)

    if (ns.get('--network') !== 'none' || [...ns.values()].includes('host') || rest.includes('--privileged')) {
      return CONTAINER_UNSAFE
    }

    if (envValues(rest).some(value => HOST_ENV.test(value)) || mountSources(rest).some(source => FORBIDDEN_SOURCE.test(source))) {
      return CONTAINER_UNSAFE
    }

    return undefined
  }

  if (CONTAINER_VERBS.has(verb)) {
    const target = rest.find(arg => !arg.startsWith('-')) ?? ''

    return target.startsWith('tui-dev-') && !own(target) ? FOREIGN_CONTAINER : undefined
  }

  return undefined
}

function refusal(run: string, id: string) {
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
    return /\s--(?:version|help)(?![\w-])/.test(words) ? undefined : DISPLAY_SERVER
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
