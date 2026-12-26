import { expect, test } from 'claude-code/testing'
import type { On, ToolCheckResult } from 'claude-code'

// Stands for the host: records the toasts shown and the tool calls that reached the engine.
function host(on: On) {
  const seen = { toasts: [] as string[], ran: [] as string[] }

  on('ui.toast', ($, e) => {
    seen.toasts.push(e.text)

    return { value: undefined }
  })
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.tool))

    return { result: 'ok' }
  })

  return seen
}

const DENIED = [
  'revier open',
  'revier open dt-assist-cli',
  'revier open dt-assist-cli --attach',
  'revier go editor -p dt-assist-cli',
  'revier popup',
  'revier agent new -p dt-assist-cli',
  'revier agent focus dt-assist-cli:home:24',
  'X=$(echo a b) revier open demo',
  'revier shell new -p dt-assist-cli',
  'revier session restore',
  'revier session restore monday',
  'revier shutdown',
  'revier shutdown dt-assist-cli --agents',
  'revier shutdown --force --no-session-save',
  'cd /tmp && revier open demo',
  'revier status; revier popup',
  'revier popup;',
  'result=$(revier go web)',
  'echo start\nrevier agent new',
  'revier session restore --dry-run; revier session restore',
  'if revier session restore --dry-run; then revier session restore; fi',
  'for p in a b; do revier open "$p"; done',
  'timeout 30 revier open demo',
  'timeout -s KILL 30 revier open demo',
  'timeout --signal KILL 30 revier open demo',
  'env -u DISPLAY revier popup',
  'env -u -u revier popup',
  'env -C /tmp revier open demo',
  'xargs -I {} revier open {} < projects.txt',
  'KITTY_LISTEN_ON=unix:/tmp/kitty revier popup',
  'nohup revier open demo &',
  'cut -f1 projects.txt | xargs -n1 revier open',
  'revier each -- revier open',
  'echo `revier go web`',
  'echo "$(revier go web)"',
  'echo "\\\\$(revier go web)"',
  'revier \\\n  open demo',
  'revier open demo # --dry-run',
  "python3 - <<'EOF'\nprint('x')\nEOF\nrevier open demo",
  'revier agent new -p x',
  'revier agent new -p x --no-focusx',
  'revier agent new -p x --no-focus=false',
  'revier agent new -p x; echo --no-focus',
  'revier agent new -p x # --no-focus',
  'revier agent new -p x --no-focus; revier agent new -p y',
  'revier shell new -p x --no-focus',
  'revier agent focus x --no-focus',
  'revier open x --no-focus',
  'revier open x; revier agent new -p x --no-focus',
  'revier agent new -p x --no-focus $(revier open y)',
  'revier agent new --no-focus -p "$(revier agent new -p y)"',
  'revier agent new --no-focus -p `revier go web`',
  'revier session restore --dry-run $(revier open y)',
  'FREE=$(df -h /) revier open demo',
  'X=`echo --dry-run` revier open demo',
  'X=$((1+2)) revier open demo',
  'revier --on box open demo',
  'revier --on "$machine" go web -p demo',
  "revier --on 'box' open demo",
  'revier --on box agent new -p x',
  'timeout "$limit" revier open demo',
  'env "A=b c" revier open demo',
  'A="b c" revier open demo',
  'revier --on box list; revier --on box open demo',
  'revier agent close api:home:t5 --force',
  'revier agent close api:home:t5 -force',
  'revier agent close api:home:t5 --force=true',
  'revier agent close --force api:home:t5',
  'revier agent close api:home:t5 "--force"',
  "revier agent close api:home:t5 '--force'",
  'revier agent close "--force" api:home:t5',
  'revier agent close api:home:t5 \\\n  --force',
  'revier agent close api:home:t5 $FLAGS',
  'revier agent close api:home:t5 $(echo --force)',
  'revier agent close api:home:t5 &>/dev/null --force',
  'revier agent close api:home:t5 2>&1 --force',
  'revier agent close api:home:t5 >/dev/null',
  'revier agent close',
  'revier agent close api',
  'revier agent close api:home',
  'revier agent close "api:home:t5"',
  'revier agent close $agent',
  'revier agent close "$agent"',
  'revier agent close api:home:$panel',
  'revier agent close api:home:"$panel"',
  'revier agent close $(revier agent new -p api --no-focus)',
  'revier agent close `cat address`',
  'for a in x y; do revier agent close $a; done',
  'revier agent close api:home:t5 api:home:t6',
  'revier agent close api:home:{t5,t6}',
  'revier agent close api:home:t5; revier agent close api:home:t6 --force',
  'echo --force | xargs revier agent close api:home:t5',
  'xargs -n1 revier agent close < addresses.txt',
  'revier --on box agent close api:home:t5 --force',
  'revier --on box agent close "$agent"',
  'echo "$(revier agent close api:home:t5 \\-\\-force | cat)"',
  'echo "$(revier agent close api:home:t5 \\-\\-\\f\\o\\r\\c\\e | cat)"',
  'echo "$(revier \\\n  open demo)"',
  'revier --on $machine agent close api:home:t5',
  'revier --on "$machine" agent close api:home:t5',
  'revier --on $(hostname) agent close api:home:t5',
  'echo "`timeout \\"30\\" revier open demo`"',
  'echo "`revier agent close api:home:t5 \\"--force\\"`"',
  'revier --on box agent focus api:home:t5',
  'revier tab close --panel 3',
  'revier panel close --panel 3',
  'revier --on box tab close --panel 3',
  'revier --on box panel close --panel 3',
  'timeout 30 revier tab close --panel 3',
]

const ALLOWED = [
  'revier',
  'revier --help',
  'revier status',
  'revier list',
  'revier list --json dt-assist-cli',
  'revier agent --help',
  'revier agent wait dt-assist-cli --until stopped --timeout 300',
  "revier agent prompt dt-assist-cli -- 'run the tests'",
  "revier agent prompt dt-assist-cli -- 'revier open is for the user'",
  'revier agent read dt-assist-cli',
  'revier agent read dt-assist-cli:home:24 --screen --lines 40',
  'revier agent send-keys dt-assist-cli down enter',
  'revier session list',
  'revier session save --name monday',
  'revier session restore --dry-run',
  'revier session restore monday --dry-run',
  'revier shutdown --dry-run',
  'revier shutdown dt-assist-cli --targets --dry-run',
  'revier each log',
  './bin/revier open demo',
  'go run ./cmd/revier go editor -p demo',
  'grep -n "revier open" docs/RUNNING.md',
  'git commit -m "deny revier open and revier popup"',
  'echo revier; open .',
  'revier opening',
  'revier open --help',
  'revier agent new -h',
  'revier session restore monday \\\n  --dry-run',
  'plan=$(revier session restore --dry-run)',
  'git commit -m "Add the guard\n\nrevier open and revier go are denied now"',
  'git commit -m "$(cat <<\'EOF\'\nAdd the guard\n\nrevier popup is denied, and it\'s tested.\nEOF\n)"',
  'git commit -m "deny the focus movers (revier open, revier popup)"',
  'git commit -m "deny \\`revier open\\` in the guard"',
  'echo "\\$(revier open) stays text"',
  'echo "$(date) \\`revier open\\` stays text"',
  'grep -E "revier open|revier go" README.md',
  'cat > notes.md <<EOF\nrevier open demo\nEOF',
  'revier agent new --no-focus',
  'revier agent new -p x --no-focus',
  'revier agent new --no-focus -p x',
  'for p in a b; do revier agent new -p $p --no-focus; done',
  'address=$(revier agent new -p x --no-focus)',
  'timeout 30 revier agent new -p x --no-focus',
  'revier agent new -p "$(basename "$PWD")" --no-focus',
  'revier --on box list --agents --json',
  'revier --on "$machine" list go',
  'revier --on go list',
  'revier --on box; open .',
  'revier --on box open --help',
  'revier --on box agent new --no-focus -p x',
  'revier agent new --no-focus -p x --resume 6c8b5a4e-239b-4721-af05-157e3161cd36 --dir /path',
  'revier agent close api:home:t5',
  'revier --on box agent close api:home:t5',
  'revier agent close dt-assist-cli:home:t13q',
  'revier agent wait api:home:t5 --until stopped && revier agent close api:home:t5',
  'revier agent close api:home:t5; revier agent close api:home:t6',
  'timeout 30 revier agent close api:home:t5',
  'revier agent close api:home:t5 # it is at rest',
  'revier agent close --help',
  'revier agent close api:home:t5 --dry-run',
  'revier tab close --help',
  'revier panel close --help',
]

// The guard is best effort: these pass it. A change that closes a gap moves its command to DENIED.
const NOT_CHECKED = [
  "bash -c 'revier open demo'",
  'sh -c "revier open demo"',
  'eval revier open demo',
  'nice revier open demo',
  '/usr/local/bin/revier open demo',
]

for (const command of DENIED) {
  test(`denies: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('the user may be typing in')
    expect(seen.ran).toEqual([])
    expect(seen.toasts).toEqual(["blocked a revier command that is the user's to run"])
  })
}

for (const command of NOT_CHECKED) {
  test(`not checked: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

for (const command of ALLOWED) {
  test(`allows: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
    expect(seen.toasts).toEqual([])
  })
}

// A long assignment value must not backtrack exponentially in the command-position pattern.
for (const value of ['$(a)', '`a`']) {
  test(`decides a long assignment of ${value} groups quickly`, async ($, on) => {
    const seen = host(on)
    const assignment = `X=${value.repeat(30)}`
    const start = Date.now()

    const denied = await $.tool.call({ tool: 'Bash', command: `${assignment} revier open demo` })
    const allowed = await $.tool.call({ tool: 'Bash', command: `${assignment}: echo` })

    expect(Date.now() - start).toBeLessThan(100)
    expect(denied.deny).toContain('the user may be typing in')
    expect(allowed.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

// A start of a command must not scan each assignment after it to the end of the line.
for (const lead of [';x=$(a)'.repeat(3000), '(x=y'.repeat(3000)]) {
  test(`decides many assignments quickly: ${lead.slice(0, 20)}`, async ($, on) => {
    const seen = host(on)
    const start = Date.now()

    const allowed = await $.tool.call({ tool: 'Bash', command: `${lead} true` })

    expect(Date.now() - start).toBeLessThan(100)
    expect(allowed.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

const WATCH = { tool: 'Monitor', description: 'watch', timeout_ms: 60_000 } as const

test('denies a focus mover run through Monitor', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ ...WATCH, command: 'revier open demo' })

  expect(answer.deny).toContain('the user may be typing in')
  expect(seen.ran).toEqual([])
  expect(seen.toasts).toEqual(["blocked a revier command that is the user's to run"])
})

test('allows a Monitor command that moves no window', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ ...WATCH, command: 'revier agent wait demo --until stopped' })

  expect(answer.deny).toBeUndefined()
  expect(seen.ran).toEqual(['Monitor'])
  expect(seen.toasts).toEqual([])
})

test('allows a Monitor that watches a socket and runs no command', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ ...WATCH, ws: { url: 'wss://example.test/events' } })

  expect(answer.deny).toBeUndefined()
  expect(seen.ran).toEqual(['Monitor'])
  expect(seen.toasts).toEqual([])
})

const ASK: ToolCheckResult = { decision: 'ask' }

test('the revier:revier skill loads where nobody can answer its question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'revier:revier' } })

  expect(verdict.decision).toBe('allow')
})

test('another skill keeps its question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'revier' } })

  expect(verdict.decision).toBe('ask')
})

test('an ask rule of the user on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', rule: 'Skill(revier:revier)' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'revier:revier' } })

  expect(verdict.decision).toBe('ask')
})

for (const approver of ['person', 'host'] as const) {
  test(`the ${approver} who can answer gets the question of the skill`, async ($, on) => {
    on('tool.check', () => ASK)

    const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'revier:revier' }, approver })

    expect(verdict.decision).toBe('ask')
  })
}

test('the question of another mod on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', plugin: 'guard@inline' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'revier:revier' } })

  expect(verdict.decision).toBe('ask')
})
