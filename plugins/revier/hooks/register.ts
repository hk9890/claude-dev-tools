// Check by hand (docs/RUNNING.md has the launch): with `--output-format stream-json --verbose`, ask
// for `revier agent focus no-such-project`. Its `tool_result` starts with DENY_REASON, in the
// default mode too; the command moves nothing where the guard fails.

import type { Register, ToolCheckResult } from 'claude-code'

const DENY_REASON =
  'This revier command opens, raises or closes a window, a tab or a panel the user may be typing in: give the user the exact command to run, unless the project documents a run that moves no window. With --dry-run or --help it runs here. To close an agent at rest, run `revier agent close <project>:<target>:<panel>`, with `--on <machine>` before `agent` for another machine: the address written out, unquoted, and nothing after it.'

// The guard is best effort, not complete: it reads the command line as written. A command that
// another program runs passes, such as `bash -c '...'`, `sh -c '...'`, `eval`, or a wrapper not in
// WRAPPER (`nice`, `stdbuf`, `flock`, `watch`), and so does revier run by a path.

// Text the shell does not run, so a commit message, a heredoc or a grep pattern that mentions the
// command passes: a heredoc body, then a comment or a quoted string. An escaped character is
// matched too, so `\'` opens no string.
const HEREDOC_BODY = /((?<!<)<<-?[ \t]*(["']?)([\w-]+)\2.*\n)[\s\S]*?^[ \t]*\3$/gm
const NOT_RUN = /\\(?:\r?\n|[\s\S])|(?<=^|\s)#.*|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/gm
const ESCAPED = /\\[\s\S]/g
const SUBSTITUTION = /\$\(|`/

// Stands for a quoted string, so the word it is keeps its place. A digit first, which WRAPPER takes
// as an argument (`timeout "$limit" revier`), then a quote, which keeps CLOSES_ONE_AGENT from
// reading it as part of a written-out address (`a:home:"$panel"`).
const QUOTED = '0"'

// `revier` must sit in command position: first on a line or after `;`, `&`, `|`, `(` or a
// backtick, then past any assignment (`A=b revier`, `A=$(date +%s) revier`), keyword (`do
// revier`) or wrapper that runs its arguments, with the values of its options (`timeout -s KILL 30
// revier`, `env -u DISPLAY revier`). A development build run by path (`./bin/revier`) passes. The
// match ends at a `;`, `&` or `|`, so it holds the arguments of that one command; the `&` of `&>` is
// a redirect, and arguments can follow it. Lead and command are captured apart, in a lookahead: a
// command substitution in those arguments is a match of its own. No two alternatives of ASSIGNMENT
// or of WRAPPER match the same text, so a long lead takes no exponential backtracking. An unquoted
// `;`, `&`, `|` or `(` ends an assignment, so a start of a command does not scan past the next.
const ASSIGNMENT = String.raw`\w+=(?:\$\(\([^()]*\)\)|\$\([^()]*\)|\`[^\`]*\`|[^\s$\`;&|(]|\$(?!\([^()]*\))|\`(?![^\`]*\`))*`
const KEYWORD = String.raw`if|then|elif|else|while|until|do|time|!|\{`
// Like getopt, a wrapper option that takes a value takes the next word, a dash-led one too
// (`env -u -u revier`, `xargs -I -I revier`).
const WRAPPER_VALUE_OPTION = String.raw`(?:-[uCsIadE]|--unset|--chdir|--signal|--kill-after|--arg-file|--delimiter)(?!\S)`
const WRAPPER = String.raw`(?:command|exec|env|nohup|setsid|timeout|xargs|revier\s+each\s+--)(?:\s+(?:${WRAPPER_VALUE_OPTION}\s+\S+|(?!${WRAPPER_VALUE_OPTION})-\S+|\d\S*))*`
const LEAD = String.raw`(?:^|[;&|(\`])\s*(?:(?:${ASSIGNMENT}|${KEYWORD}|${WRAPPER})\s+)*`
const SUBCOMMAND = String.raw`(?:open|go|popup|shutdown|agent\s+(?:new|focus|close)|(?:tab|panel)\s+close|shell\s+new|session\s+restore)`
// `--on <machine>` runs the command on another machine and opens its windows on this desktop.
const REVIER = String.raw`revier\s+(?:--on\s+[^\s;&|]+\s+)?`
const FOCUS_MOVER = new RegExp(String.raw`(?=(${LEAD})(${REVIER}${SUBCOMMAND}(?![\w-])(?:[^;&|]|&>)*))`, 'g')

// revier reads its flags before it acts: with one of these it prints and changes no window. They
// are read from `revier` on, so an assignment's value is no flag of it.
const CHANGES_NO_WINDOW = /\s(?:--dry-run|--help|-h)(?![\w=-])/

// `agent new` alone has `--no-focus`: with it the tab opens and nothing is focused or raised.
const OPENS_UNFOCUSED = new RegExp(String.raw`^${REVIER}agent\s+new\s(?:.*\s)?--no-focus(?![\w=-])`)

// Without `--force`, `agent close` refuses an agent that revier sees work or wait for an answer; one of
// status `unknown` it closes. So it runs with one full address, its machine too, written out, and
// nothing after it: no flag can hide in a quote or a variable.
const NAME = String.raw`\w[\w.@+-]*`
const CLOSES_ONE_AGENT = new RegExp(String.raw`^revier\s+(?:--on\s+${NAME}\s+)?agent\s+close\s+${NAME}:${NAME}:${NAME}\s*$`)

// xargs adds arguments that the command line does not show.
const ADDS_ARGUMENTS = /\bxargs\s/

// A line that ends in `\` continues on the next. A double-quoted string still runs its command
// substitutions, so it stays from the first one on. Its escaped characters are masked first: an
// escaped `$(` or backtick is text and starts none. The mask is quotes, so an escaped `\-\-force`
// stays visible after an address; it is spaces for a `\"`, which in backticks quotes a word, and for a
// continued line.
function runnable(command: string) {
  return command.replace(HEREDOC_BODY, '$1').replace(NOT_RUN, text => {
    if (text.startsWith('\\')) {
      return text.endsWith('\n') ? ' ' : text
    }

    if (text.startsWith('#')) {
      return ' '
    }

    if (text.startsWith("'")) {
      return QUOTED
    }

    const unescaped = text.replace(ESCAPED, escaped => (/[\n"]$/.test(escaped) ? '  ' : '""'))
    const substitution = unescaped.search(SUBSTITUTION)

    return substitution < 0 ? QUOTED : unescaped.slice(substitution)
  })
}

function movesFocus(command: string) {
  const runs = runnable(command)
    .split(/\r?\n/)
    .flatMap(line => Array.from(line.matchAll(FOCUS_MOVER), ([, lead = '', run = '']) => ({ lead, run })))

  return runs.some(({ lead, run }) => {
    const closesOneAgent = CLOSES_ONE_AGENT.test(run) && !ADDS_ARGUMENTS.test(lead)

    return !CHANGES_NO_WINDOW.test(run) && !OPENS_UNFOCUSED.test(run) && !closesOneAgent
  })
}

// The mode's own question, which the mod may answer; one from a rule, a hook or a setting of the
// user, or from another mod, stays.
const isModeAsk = (verdict: ToolCheckResult) => verdict.decision === 'ask' && !verdict.rule && !verdict.hook && !verdict.setting && !verdict.plugin

export const register: Register = on => {
  // No .catch: where the guard fails, the engine skips it, so the command runs, and reports the failure.
  on('tool.call', { tool: ['Bash', 'Monitor'] }, ($, e, next) => {
    if (movesFocus(e.command ?? '')) {
      $.ui.toast('blocked a revier command that is the user\'s to run')

      return { deny: DENY_REASON }
    }

    return next(e)
  })

  // The skill's allowed-tools make the engine ask before it loads the skill. Where nobody can answer,
  // in a headless run, the skill never loads. Where somebody can (`approver`), the question is theirs:
  // the load approves commands that prompt and close other agents.
  on('tool.check', { tool: 'Skill' }, async ($, e, next) => {
    const verdict = await next(e)
    const { skill } = e.input as { skill?: string }

    return isModeAsk(verdict) && !e.approver && skill === 'revier:revier' ? { decision: 'allow' } : verdict
  }).catch(($, e, next) => next(e))
}
