import { expect, test } from 'claude-code/testing'
import type { On, ToolCheckResult } from 'claude-code'

// Stands for the host on a platform: records the toasts shown and the tool calls that reached the
// engine.
function host(on: On, platform: 'linux' | 'wsl' | 'macos' = 'linux') {
  const seen = { toasts: [] as string[], ran: [] as string[], platformReads: 0 }

  on('session.info', () => {
    seen.platformReads++

    return { value: { transcriptPath: '', platform } }
  })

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

const OPENS_WINDOW = [
  'playwright-cli open --headed https://example.com',
  'playwright-cli -s=claude-s1 open --headed=true https://example.com',
  'playwright-cli -s=claude-s1 open https://example.com --browser=chrome --headed',
  'playwright-cli show',
  'playwright-cli -s=claude-s1 show --annotate',
  'cd /tmp/x && playwright-cli -s=claude-s1 show',
  'npx playwright cli open --headed https://example.com',
  'npx -y @playwright/cli show',
  'xdg-open http://localhost:5173',
  'gio open http://localhost:5173',
  'sensible-browser http://localhost:5173',
  'npm run dev & xdg-open http://localhost:5173',
  'timeout 5 xdg-open index.html',
  'result=$(xdg-open x)',
  'echo "$(xdg-open x)"',
  'chrome-devtools start --headless=false',
  'chrome-devtools start --headless false --isolated',
  'chrome-devtools start --no-headless',
  'chrome-devtools start --autoConnect',
  'playwright-cli -s=a close; playwright-cli -s=a open --headed',
  'lighthouse http://localhost:4173 --output=json',
  'npm run build && lighthouse http://localhost:4173',
  'chrome-devtools start --headless --isolated && lighthouse http://localhost:4173',
  'lighthouse http://localhost:4173 --output=json; echo --help',
  'lighthouse http://localhost:4173 --chrome-flags="--headless=false"',
  'chrome-devtools start --browserUrl http://127.0.0.1:9222',
  'chrome-devtools start --wsEndpoint=ws://127.0.0.1:9222/devtools/browser/x',
  'chrome-devtools start -u http://127.0.0.1:9222',
  'playwright-cli -s claude-s1 show',
  'playwright-cli --session claude-s1 open --headed',
  'chrome-devtools start --browser-url http://127.0.0.1:9222',
  'chrome-devtools start --ws-endpoint=ws://127.0.0.1:9222/devtools/browser/x',
  'chrome-devtools start --auto-connect',
  'lighthouse http://localhost:4173 --output=json # --headless',
  'lighthouse http://localhost:4173 # --help',
  'lighthouse http://x/--headless',
  'lighthouse http://localhost:4173 --chrome-flags="--headless=new" --view',
  'npx lighthouse http://localhost:4173',
  'npx -y lighthouse@13 http://localhost:4173',
  'npx playwright-cli show',
  'pnpm dlx @playwright/cli show',
  'bunx @playwright/cli show',
  'npx @playwright/cli@latest show',
  '/home/u/.local/bin/playwright-cli show',
  'for i in 1 2 3; do echo "Run #$i"; lighthouse http://localhost:4173 --output=json; done',
  "git commit -m 'fix #12' && lighthouse http://localhost:4173",
  'lighthouse http://localhost:4173 --output=json --headless --quiet',
  '/usr/bin/xdg-open http://localhost:5173',
  './node_modules/.bin/chrome-devtools start --no-headless',
  '$HOME/.local/bin/playwright-cli -s=a show',
  'mise exec -- playwright-cli -s=a show',
  'pnpm exec playwright-cli -s=a show',
  'npm exec lighthouse http://localhost:4173',
  'yarn dlx @playwright/cli -s=a show',
  'npx -p lighthouse lighthouse http://localhost:4173',
  'chrome-devtools start --headless "false" --isolated',
  "chrome-devtools start --headless='false'",
  'x-www-browser http://localhost:5173',
  'python3 -m webbrowser http://localhost:5173',
  'sensible-browser --help',
  'sensible-browser http://localhost:5173 --help',
  'xdg-open --version',
  'xdg-open http://localhost:5173 --helpx',
  'env -u DISPLAY xdg-open http://x',
  'env -C /tmp xdg-open http://x',
  'env --unset DISPLAY xdg-open http://x',
  'env -u DISPLAY -u WAYLAND_DISPLAY playwright-cli -s=a open --headed',
  'open http://localhost:5173 --help',
  '(cd /tmp/s && playwright-cli -s=a open --headed)',
  '(cd /tmp/s && playwright-cli -s=a show)',
  'chrome-devtools start --headless=new --isolated',
  'npx --no playwright-cli show',
  'playwright-cli -s=a --host 127.0.0.1 show',
  'wslview http://localhost:5173',
  'google-chrome http://localhost:5173',
  'firefox http://localhost:5173',
  'open http://localhost:5173',
  'open dist/index.html',
  'chrome-devtools start --isolated --userDataDir=$(mktemp -d) --no-headless',
  'playwright-cli -s=a open "$(cat url.txt)" --headed',
  'lighthouse http://localhost:4173 --chrome-flags "--headless=new" --output=json',
  'lighthouse http://x --chrome-flags="--headless=new" --output-path=/x/lh-$(date +%s).json --view',
  'playwright-cli -s open show',
  'PLAYWRIGHT_MCP_HEADLESS=false playwright-cli -s=a open',
  'playwright-cli -s=x open --headed -- -h',
  'lighthouse http://x --view -- -h',
  'chrome-devtools start --autoConnect -- -h',
  'chrome-devtools start --autoConnect --help',
  'timeout -s KILL 5 xdg-open http://x',
  'timeout --signal KILL 5 xdg-open http://x',
  'xargs -I {} xdg-open {}',
  'xargs -a urls.txt xdg-open',
  'exec -a foo xdg-open http://x',
  'X=$(echo a b) xdg-open http://x',
  'X=`echo a b` xdg-open http://x',
  'env -S xdg-open http://x',
  'cat u | xargs --replace xdg-open {}',
  'xargs --eof xdg-open http://x',
  'X=$((1+2)) xdg-open http://x',
  'lighthouse http://localhost:4173 --view -h',
  'playwright-cli -s=a open --headed > -h',
  'playwright-cli -s=a open --headed http://x 2> --help',
  'PLAYWRIGHT_MCP_HEADLESS=false playwright-cli -s=a open > -h',
  'playwright-cli -s=a show > -h',
  'lighthouse http://localhost:4173 --view > --help',
  'lighthouse http://x --view 2> -h',
  'npx lighthouse http://x --view >> --version',
  'lighthouse http://x --view >--help',
  'env -u -u xdg-open http://x',
  'env -u -C xdg-open http://x',
  'env -u --unset xdg-open http://x',
  'env -u -s xdg-open http://x',
  'env -u -u google-chrome http://x',
  'env -u -u chrome-devtools start --autoConnect',
  'env -u -u playwright-cli -s=a open --headed',
  'env -u -C lighthouse http://x --view',
  'echo http://x | xargs -I -I xdg-open -I',
]

const TEST_WINDOWS = [
  'npx playwright test',
  'npx playwright test --ui',
  '(cd web && npx playwright show-report)',
  '(cd web && npx playwright codegen)',
  '(CI=1 npx playwright test --ui)',
  'pnpm playwright test --ui',
  'pnpm playwright show-report',
  'npm x playwright test --ui',
  'bun x playwright test --ui',
  'npx --no-install playwright test --ui',
  'npx @playwright/test show-report',
  'CI=1 npx playwright test --ui-port=0',
  'CI=1 npx playwright test --ui-host=127.0.0.1',
  'PWDEBUG=1 CI=1 npx playwright test',
  'CI=1 npx playwright test --debug',
  'CI=1 npx playwright test --output=$(mktemp -d) --headed',
  'npx playwright test CI=1',
  'CI=1 npx playwright test --headed',
  'CI=1 npx playwright test --debug e2e/login.spec.ts',
  'CI=0 npx playwright test',
  'npx playwright show-report',
  'npx playwright codegen http://localhost:5173',
  'pnpm exec playwright show-trace trace.zip',
  'playwright open http://localhost:5173',
  './node_modules/.bin/playwright test',
  'DISPLAY= npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= npx playwright test',
  'DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test -c e2e/mocked/playwright.config.ts',
  'WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY=:0 WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY=wayland-0 PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=always npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test --headed',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test --ui',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright show-report',
  'PWDEBUG=1 DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'npx playwright test DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never',
  'unset DISPLAY WAYLAND_DISPLAY; PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'env -u DISPLAY -u WAYLAND_DISPLAY PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'export DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never && npx playwright test',
  'npx playwright test --list --ui',
  'npx playwright test --ui -- -h',
  'npx playwright test --headed --grep -h',
  'CI=1 npx playwright test --headed -g -h',
  'npx playwright show-trace -- -h',
  'npx playwright test --grep --list',
  'npx playwright test -- --list',
  'timeout -s INT 600 npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never env -u WAYLAND_DISPLAY npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never env --unset=WAYLAND_DISPLAY npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never env -uWAYLAND_DISPLAY npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never env -i npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= DISPLAY=:0 PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= WAYLAND_DISPLAY=wayland-0 PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never env DISPLAY=:0 npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never PLAYWRIGHT_HTML_OPEN=always npx playwright test',
  'DISPLAY=$(echo :0) WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'X=$(echo CI=1) npx playwright test',
  'X=`echo CI=1` npx playwright test',
  'X=$(echo DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never) npx playwright test',
  'npx playwright test --grep --list',
  'npx playwright test --project --list',
  'npx playwright test > --list',
  'npx playwright test 2> --list',
  'npx playwright test <<< --list',
]

const ATTACHES = [
  'playwright-cli -s=claude-s1 open --extension',
  'playwright-cli -s=claude-s1 open --cdp=http://127.0.0.1:9222',
  'playwright-cli -s=claude-s1 open --cdp',
  'playwright-cli -s=a attach --endpoint=ws://127.0.0.1:3000/x',
  'playwright-cli -s=a attach --cdp=http://localhost:9333 --help-less',
  'PLAYWRIGHT_MCP_CDP_ENDPOINT=http://127.0.0.1:9222 playwright-cli -s=a open',
  'PLAYWRIGHT_MCP_EXTENSION=1 playwright-cli -s=a open',
  'cd /tmp/s && S=claude-1; playwright-cli -s=$S attach --cdp=http://localhost:9333 2>&1 | grep -E "URL"',
  'playwright-cli -s=x attach --cdp=http://127.0.0.1:9222 -- -h',
  'playwright-cli attach --extension -- -h',
  'PLAYWRIGHT_MCP_CDP_ENDPOINT=http://127.0.0.1:9222 playwright-cli -s=x open -- -h',
  'playwright-cli -s=a attach --cdp=http://localhost:9222 > -h',
  'playwright-cli -s=a open --extension > --help',
]

const NO_SESSION = [
  'playwright-cli close',
  'playwright-cli goto http://localhost:5173',
  'cd /tmp && playwright-cli delete-data',
  'X=$(echo PLAYWRIGHT_CLI_SESSION=a) playwright-cli goto http://localhost:5173',
]

const CLOSES_OTHERS = ['x=$(playwright-cli -s=a kill-all)', 'playwright-cli --session close close-all', 'playwright-cli close-all', 'playwright-cli -s=claude-s1 kill-all', 'cd /tmp && playwright-cli close-all', 'timeout -s KILL 5 playwright-cli close-all', 'X=$(echo a b) playwright-cli kill-all', 'playwright-cli kill-all > -h', 'playwright-cli kill-all <<< -h', 'playwright-cli kill-all < -h', 'playwright-cli kill-all << -h', 'playwright-cli close-all 2>-h']

const ALLOWED = [
  'playwright-cli -s=claude-s1 open --browser=chrome http://localhost:5173',
  'playwright-cli -s=claude-s1 open --headed=false http://localhost:5173',
  'playwright-cli -s=claude-s1 close',
  'playwright-cli -s=claude-s1 fill e3 "show"',
  'playwright-cli -s=claude-s1 video-start demo.webm --size=1280x720',
  'playwright-cli --help',
  'playwright-cli list',
  'chrome-devtools start --sessionId=0b9f6c1e-1c1d-4c39-9a55-3f1f0a6f2f11 --headless --isolated --performanceCrux=false',
  'chrome-devtools start --autoConnect=false',
  'chrome-devtools navigate_page 1 --url http://localhost:4173',
  'lighthouse http://localhost:4173 --only-categories=performance --chrome-flags="--headless=new" --output=json',
  "lighthouse http://localhost:4173 --chrome-flags='--headless'",
  'lighthouse --version',
  'chrome-devtools stop && lighthouse http://localhost:4173 --chrome-flags="--headless=new"',
  'playwright-cli -s claude-s1 fill e3 show',
  "cat <<EOF\nlighthouse x\nEOF\nlighthouse http://localhost:4173 --chrome-flags='--headless=new'",
  'npx lighthouse http://localhost:4173 --chrome-flags=--headless',
  'chrome-devtools start --auto-connect=false',
  'lighthouse http://localhost:4173 --only-categories=performance \\\n  --chrome-flags="--headless=new" --output=json',
  'lighthouse "http://localhost:4173/?a=1&b=2" --chrome-flags="--headless=new"',
  'lighthouse http://localhost:4173 --chrome-flags="--headless=new" --view=false',
  'lighthouse http://localhost:4173 --chrome-flags="--no-sandbox --headless=new"',
  'PLAYWRIGHT_CLI_SESSION=claude-s1 playwright-cli close',
  'playwright-cli -s=claude-s1 fill e3 "show me"',
  'playwright-cli install-browser ffmpeg',
  'CI=1 npx playwright test',
  'CI=true npx playwright test e2e/x.spec.ts --reporter=line',
  'cd web && CI=1 npx playwright test --headed=false',
  'npx playwright install chromium',
  'npx playwright --version',
  'npx playwright cli -s=claude-s1 snapshot',
  'CI=1 npx playwright test --debug=cli',
  'cd web &&CI=1 npx playwright test',
  '(PLAYWRIGHT_CLI_SESSION=a playwright-cli close)',
  '(cd /tmp/s && playwright-cli -s=a snapshot)',
  'chrome-devtools start --headless=true',
  'google-chrome --headless=new --dump-dom http://localhost:5173',
  'lighthouse http://localhost:4173 --port=0 --chrome-flags="--headless=new"',
  'open -a Calculator',
  'lighthouse http://x --output-path=$(pwd)/out.json --chrome-flags="--headless=new"',
  'lighthouse "$(cat url)" --chrome-flags="--headless=new"',
  './scripts/lighthouse.sh',
  './lighthouse/run.sh --ci',
  './chrome/build.sh',
  'command -v lighthouse',
  'command -v xdg-open',
  'playwright-cli -s=a fill e3 "--headed"',
  'playwright-cli -s=a type "--headed"',
  "chrome-devtools start --headless='true'",
  'git commit -m "playwright-cli close; xdg-open x"',
  'playwright-cli -s=claude-s1 attach claude-s1-2',
  'git commit -m "deny playwright-cli --headed and xdg-open"',
  "grep -n 'xdg-open' README.md",
  'echo playwright-cli show',
  'cat <<EOF\nplaywright-cli show\nEOF',
  'ls # xdg-open',
  './bin/xdg-open-wrapper',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'CI=1 DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test',
  'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test -c e2e/mocked/playwright.config.ts',
  "DISPLAY='' WAYLAND_DISPLAY=\"\" PLAYWRIGHT_HTML_OPEN='never' npx playwright test",
  'cd web && CI= DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test --project=perf --reporter=list 2>&1 | tail -40',
  'timeout 590 env DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test -c e2e/mocked/playwright.config.ts --reporter=list',
  'npx playwright test --list',
  'npx playwright test -c e2e/mocked/playwright.config.ts --list',
  'npx playwright test --help',
  'npx playwright test -h',
  'npx playwright show-report --help',
  'npx playwright codegen --help',
  'playwright-cli -s=a show --help',
  'playwright-cli kill-all --help',
  'playwright-cli -s=a open --help',
  'npx playwright test --list --project=chromium',
  '(DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test)',
  'chrome-devtools --version',
  'lighthouse --help',
  'env -u DISPLAY playwright-cli -s=a snapshot',
  'env -C /tmp/s playwright-cli -s=a snapshot',
  'lighthouse http://localhost:4173 --help',
  'npx lighthouse http://localhost:4173 --view --version',
  'playwright-cli goto http://x --help',
  'playwright-cli -s=a open --headed --help',
  'npx playwright test --quiet --list',
  'npx playwright test -x --list',
  'npx playwright test --debug=cli --list',
  'npx playwright test --list > tests.txt',
  'playwright-cli -s=a snapshot > snapshot.yml',
  'lighthouse http://x --view --help > help.txt',
  'env -u -u playwright-cli -s=a snapshot',
]

for (const command of OPENS_WINDOW) {
  test(`denies a window: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain("on the user's screen")
    expect(seen.ran).toEqual([])
    expect(seen.toasts.length).toBe(1)
  })
}

for (const command of TEST_WINDOWS) {
  test(`denies a Playwright Test window: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('Playwright Test command')
    expect(seen.ran).toEqual([])
  })
}

for (const command of ATTACHES) {
  test(`denies attaching to a running browser: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('attaches to a browser that already runs')
    expect(answer.deny).toContain('chrome-devtools MCP tools')
    expect(seen.ran).toEqual([])
  })
}

for (const command of NO_SESSION) {
  test(`denies a command on the shared default session: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('names no session')
    expect(seen.ran).toEqual([])
  })
}

for (const command of CLOSES_OTHERS) {
  test(`denies stopping other sessions: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('every session on this machine')
    expect(seen.ran).toEqual([])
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

for (const command of [
  'lighthouse http://x --port=9222 --chrome-flags="--headless=new"',
  'npx lighthouse http://localhost:4173 --port 9222 -h',
  'lighthouse http://localhost:4173 --hostname 10.0.0.5 -h',
]) {
  test(`denies a Lighthouse run that attaches to a running Chrome: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain('already runs')
    expect(seen.ran).toEqual([])
  })
}

test('a denied window points to the user\'s Chrome, not to a hand-off', async ($, on) => {
  host(on)

  const answer = await $.tool.call({ tool: 'Bash', command: 'playwright-cli -s=a open --headed' })

  expect(answer.deny).toContain('chrome-devtools MCP tools')
  expect(answer.deny).not.toContain('state-save')
})

const EMPTY_DISPLAY_RUN = 'DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test -c e2e/mocked/playwright.config.ts'

test('the Playwright Test deny on Linux offers CI=1 first where the project uses CI, and the display form else', async ($, on) => {
  host(on)

  const answer = await $.tool.call({ tool: 'Bash', command: 'npx playwright test' })
  const deny = answer.deny ?? ''

  expect(deny).toContain("Where the project's scripts or docs run the tests with `CI=1`, or its Playwright config reads `process.env.CI`, run them as `CI=1 DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test`")
  expect(deny).toContain('Say in the report that CI can change the retries and projects of the config.')
  expect(deny).toContain('Else, on Linux (not WSL), run them as `DISPLAY= WAYLAND_DISPLAY= PLAYWRIGHT_HTML_OPEN=never npx playwright test`')
  expect(deny.indexOf('CI=1')).toBeLessThan(deny.indexOf('DISPLAY='))
})

test('the Playwright Test deny on WSL offers CI=1 first and the display form for Linux alone', async ($, on) => {
  const seen = host(on, 'wsl')

  const display = await $.tool.call({ tool: 'Bash', command: EMPTY_DISPLAY_RUN })
  const answer = await $.tool.call({ tool: 'Bash', command: 'npx playwright test' })
  const deny = answer.deny ?? ''

  expect(display.deny).toContain('Playwright Test command')
  expect(deny).toContain('Run tests as `CI=1 npx playwright test`')
  expect(deny).toContain('on Linux (not WSL)')
  expect(deny.indexOf('CI=1')).toBeLessThan(deny.indexOf('DISPLAY='))
  expect(seen.ran).toEqual([])
})

test('reads the platform only for a Playwright Test run', async ($, on) => {
  const seen = host(on)

  await $.tool.call({ tool: 'Bash', command: 'ls -la' })
  await $.tool.call({ tool: 'Bash', command: 'xdg-open http://localhost:5173' })
  await $.tool.call({ tool: 'Bash', command: 'CI=1 npx playwright test' })
  expect(seen.platformReads).toBe(0)

  await $.tool.call({ tool: 'Bash', command: EMPTY_DISPLAY_RUN })
  expect(seen.platformReads).toBe(1)
})

// A long assignment value must not backtrack exponentially in the command-position pattern.
for (const value of ['$(a)', '`a`']) {
  test(`decides a long assignment of ${value} groups quickly`, async ($, on) => {
    const seen = host(on)
    const assignment = `X=${value.repeat(30)}`
    const start = Date.now()

    const denied = await $.tool.call({ tool: 'Bash', command: `${assignment} xdg-open http://x` })
    const allowed = await $.tool.call({ tool: 'Bash', command: `${assignment}: echo` })

    expect(Date.now() - start).toBeLessThan(100)
    expect(denied.deny).toContain("on the user's screen")
    expect(allowed.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

// A long lead of wrapper options or of commands must not backtrack exponentially or scan each
// command to the end of the line.
for (const lead of [
  `timeout${' -s 9'.repeat(30)}`,
  `xargs${' -s 100'.repeat(30)}`,
  `env${' -u a=b env'.repeat(30)}`,
  `timeout${' -s timeout'.repeat(30)} 5`,
  ';x=$(a)'.repeat(3000),
  ';x=`a`'.repeat(3000),
  '(x=y'.repeat(3000),
]) {
  test(`decides a long lead quickly: ${lead.slice(0, 20)}`, async ($, on) => {
    const seen = host(on)
    const start = Date.now()

    const allowed = await $.tool.call({ tool: 'Bash', command: `${lead} true` })

    expect(Date.now() - start).toBeLessThan(100)
    expect(allowed.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

test('denies a Playwright Test run with empty display variables on macOS', async ($, on) => {
  const seen = host(on, 'macos')

  const answer = await $.tool.call({ tool: 'Bash', command: EMPTY_DISPLAY_RUN })

  expect(answer.deny).toContain('Playwright Test command')
  expect(seen.ran).toEqual([])
})

test('allows a Playwright Test run with CI=1 on macOS', async ($, on) => {
  const seen = host(on, 'macos')

  const answer = await $.tool.call({ tool: 'Bash', command: 'CI=1 npx playwright test' })

  expect(answer.deny).toBeUndefined()
  expect(seen.ran).toEqual(['Bash'])
})

test('denies a Playwright Test run with empty display variables where the platform cannot be read', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('session.info', () => {
    throw new Error('no session')
  })
  on('ui.toast', () => ({ value: undefined }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.tool))

    return { result: 'ok' }
  })

  const answer = await $.tool.call({ tool: 'Bash', command: EMPTY_DISPLAY_RUN })

  expect(answer.deny).toContain('Playwright Test command')
  expect(seen.ran).toEqual([])
})

test('denies a window opened through Monitor', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ tool: 'Monitor', description: 'watch', timeout_ms: 60_000, command: 'xdg-open http://localhost:5173' })

  expect(answer.deny).toContain("on the user's screen")
  expect(seen.ran).toEqual([])
})

const ASK: ToolCheckResult = { decision: 'ask' }

test('the web-dev:web-drive skill loads without a question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'web-dev:web-drive' } })

  expect(verdict.decision).toBe('allow')
})

test('another skill keeps its question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'web-drive' } })

  expect(verdict.decision).toBe('ask')
})

test('an ask rule of the user on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', rule: 'Skill(web-dev:web-drive)' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'web-dev:web-drive' } })

  expect(verdict.decision).toBe('ask')
})

test('the question of another mod on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', plugin: 'guard@inline' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'web-dev:web-drive' } })

  expect(verdict.decision).toBe('ask')
})

const NETWORK_LIST = 'mcp__plugin_web-dev_chrome-devtools__list_network_requests'

// The calls of a real session. The first two overflowed the tool result. The third fit only
// because that page had made 7 requests; without a pageSize nothing bounds it.
for (const input of [
  { pageId: 108 },
  { pageId: 5, resourceTypes: ['fetch', 'xhr', 'document', 'script'], pageSize: 200 },
  { pageId: 44, resourceTypes: ['fetch', 'xhr'] },
]) {
  test(`denies a network list that can overflow: ${JSON.stringify(input)}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: NETWORK_LIST, ...input })

    expect(answer.deny).toContain('Pass a `pageSize` of at most 100')
    expect(seen.ran).toEqual([])
    expect(seen.toasts.length).toBe(1)
  })
}

for (const input of [
  { pageId: 77, resourceTypes: ['fetch', 'xhr', 'image', 'script', 'other'], pageSize: 100 },
  { pageId: 89, resourceTypes: ['fetch', 'xhr', 'document', 'script'], pageSize: 40 },
]) {
  test(`allows a bounded network list: ${JSON.stringify(input)}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: NETWORK_LIST, ...input })

    expect(answer.deny).toBeUndefined()
    expect(seen.ran).toEqual([NETWORK_LIST])
    expect(seen.toasts).toEqual([])
  })
}
