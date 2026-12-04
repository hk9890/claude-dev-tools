import { expect, test } from 'claude-code/testing'
import type { On, ToolCheckResult } from 'claude-code'

// Stands for the host: the session id is s1, and it records the toasts shown and the tool calls
// that reached the engine.
function host(on: On) {
  const seen = { toasts: [] as string[], ran: [] as string[] }

  on('session.id', () => ({ value: 's1' }))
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

const DENIED: Array<[string, string]> = [
  ['tui-test --session x run -- ./app', 'only through its wrapper'],
  ['tui-test run -- ./app', 'only through its wrapper'],
  ['tui-test --session claude-s1 text', 'only through its wrapper'],
  ['tui-test close --all', 'only through its wrapper'],
  ['tui-test skill --add', 'only through its wrapper'],
  ['~/.local/bin/tui-test --session a key press Enter', 'only through its wrapper'],
  ['mise x -- tui-test --session a text', 'only through its wrapper'],
  ['cd /tmp/s && tui-test --session a text', 'only through its wrapper'],
  ['tui-dev-tt --session claude-other run -- ./app', 'no session of this Claude session'],
  ['tui-dev-tt run -- ./app', 'no session of this Claude session'],
  ['tui-dev-tt --session claude-s10 text', 'no session of this Claude session'],
  ['tui-dev-tt --session default key press Enter', 'no session of this Claude session'],
  ['/home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-x text', 'no session of this Claude session'],
  ['kitten @ ls', "user's own kitty"],
  ['kitten @ --to unix:/run/user/1000/kitty-1 send-text x', "user's own kitty"],
  ['kitty @ send-key alt+space', "user's own kitty"],
  ['env -u DISPLAY kitty @ ls', "user's own kitty"],
  ['timeout -s KILL 5 kitty @ ls', "user's own kitty"],
  ['xargs -I {} kitten @ send-text {}', "user's own kitty"],
  ['A=$(date +%s) kitty @ ls', "user's own kitty"],
  ['kitty', "user's own kitty"],
  ['kitty -o allow_remote_control=yes ./app', "user's own kitty"],
  ['kitten panel echo hi', "user's own kitty"],
  ['kitten icat x.png', "user's own kitty"],
  ['kitten notify hi', "user's own kitty"],
  ['kitten clipboard < x', "user's own kitty"],
  ['kitten themes', "user's own kitty"],
  ['~/.local/kitty.app/bin/kitten @ ls', "user's own kitty"],
  ['KITTY_LISTEN_ON=unix:/tmp/k kitten @ ls', "user's own kitty"],
  ['Xephyr :2', 'display server'],
  ['Xvfb :99 &', 'display server'],
  ['xvfb-run ./app', 'display server'],
  ['WLR_BACKENDS=headless sway', 'display server'],
  ['gnome-shell --headless', 'display server'],
  ['xdotool key alt+space', 'display server'],
  ['wtype -M alt -k space', 'display server'],
  ['Xwayland :3 -geometry 800x600', 'display server'],
  ['podman run --rm --name tui-dev-s1 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network host tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network=none --privileged tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --pid host tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -e DISPLAY tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -e WAYLAND_DISPLAY=wayland-0 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /tmp:/tmp tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /tmp/.X11-unix:/tmp/.X11-unix tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v $HOME:/h:ro tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /run/user/1000:/r tui-dev-kitty', 'would reach the user'],
  ['docker run --rm --name tui-dev-s1 --network none -v /var/run/docker.sock:/s tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --mount type=bind,source=/run/user/1000/bus,target=/b tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --env-file host.env tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name=tui-dev-other --network none tui-dev-kitty', 'another Claude session'],
  ['tui-test --session other run -- ./app -v', 'only through its wrapper'],
  ['tui-test run --help', 'only through its wrapper'],
  ['tui-dev-tt --session claude-other type -v', 'no session of this Claude session'],
  ['bash /p/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-other text', 'no session of this Claude session'],
  ['bash /p/tui-test --session x run -- ./app', 'only through its wrapper'],
  ['tui-dev-tt --session claude-s1 run --env DISPLAY=:0 -- ./app', "user's display"],
  ['tui-dev-tt --session claude-s1 run --env=KITTY_LISTEN_ON=unix:@k -- ./app', "user's display"],
  ['tui-dev-tt --network --session claude-s1 run -- kitten @ --to unix:@mykitty send-text x', "user's own kitty"],
  ['tui-dev-tt --no-sandbox --session claude-s1 run -- xdotool key a', 'display server'],
  ['xvfb-run ./app --help', 'display server'],
  ['podman run --rm --network host -v /tmp/.X11-unix:/tmp/.X11-unix --name tui-dev-s1 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm -d --userns keep-id --name tui-dev-s1 --network host tui-dev-kitty', 'would reach the user'],
  ['podman run --network none --name tui-dev-other tui-dev-kitty', 'another Claude session'],
  ['podman run --rm --name tui-dev-s1 --network none --network host tui-dev-kitty', 'would reach the user'],
  ['podman container run --name tui-dev-s1 --network host tui-dev-kitty', 'would reach the user'],
  ['podman --log-level debug run --name tui-dev-s1 --network host tui-dev-kitty', 'would reach the user'],
  ['docker -H unix:///run/user/1000/docker.sock run --name tui-dev-s1 --network host tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /home/hans/.:/h tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v //tmp:/x tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v .:/x tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -eDISPLAY=:0 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --env-host tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --volumes-from other tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --device /dev/uinput tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --uts host tui-dev-kitty', 'would reach the user'],
  ['podman exec -u root tui-dev-other kitten @ ls', 'another Claude session'],
  ['podman stop -t 0 tui-dev-other', 'another Claude session'],
  ['podman logs --since 5m tui-dev-other', 'another Claude session'],
  ['podman rm -f tui-dev-s1 tui-dev-other', 'another Claude session'],
  ['podman container rm -f tui-dev-other', 'another Claude session'],
  ['podman cp tui-dev-other:/out/x.png /tmp/x.png', 'another Claude session'],
  ['podman rm -fa', 'every container'],
  ['tui-test --session x -- ./app', 'only through its wrapper'],
  ['podman run --rm --name tui-dev-s1 --network none --cap-add SYS_ADMIN tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --security-opt seccomp=unconfined tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --security-opt label=disable tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --pid container:other tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -itv /:/h tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -de DISPLAY=:0 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -itv/:/h tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -ieDISPLAY=:0 tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -Pv /:/h tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /proc:/p tui-dev-kitty', 'would reach the user'],
  ['docker run --rm --name tui-dev-s1 --network none -e=DISPLAY=:0 tui-dev-kitty', 'would reach the user'],
  ['docker run --rm --name tui-dev-s1 --network none -ie=DISPLAY=:0 tui-dev-kitty', 'would reach the user'],
  ['docker run -l -ab --name tui-dev-other --network host --privileged tui-dev-kitty', 'would reach the user'],
  ['podman run --rm -d --name tui-dev-s1 --network none -l -ab tui-dev-kitty:92f52be85e6a ./app', 'would reach the user'],
  ['podman run --rm -d --name tui-dev-s1 --network none -itv/home/u/app:/home/u/app:ro tui-dev-kitty ./app', 'would reach the user'],
  ['podman run --rm -d --name tui-dev-s1 --network none -v tdk:/data tui-dev-kitty:abc ./app', 'would reach the user'],
  ['podman run --rm -d --name tui-dev-s1 --network none -v $HOME/.local/kitty.app:/kitty.app:ro tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --privi\\leged tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --domainname -v --network=host tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -v $(echo /):/h tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --pid=$(echo host) tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -e "NAME*" tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -v /var/run/user/1000:/r tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --user $(id -u) tui-dev-kitty', 'would reach the user'],
  ['docker rm -f tui-dev\\-other', 'another Claude session'],
  ['podman --storage-opt x rm -f tui-dev-other', 'another Claude session'],
  ['podman --unknown-global x rm -f tui-dev-other', 'cannot read this container command'],
  ['docker run --name tui${E}-dev-other --network host img', 'cannot read this container command'],
  ['docker run --rm --privileged --network host -v /:/h --name={,tui}-dev-s1 ubuntu', 'cannot read this container command'],
  ['docker stop {tui-dev-other,tui-dev-s1}', 'cannot read this container command'],
  ['podman --out ps run --privileged --network host --name tui-dev-s1 ubuntu', 'would reach the user'],
  ['podman rm -f --filter name=tui-dev-other', 'every container'],
  ['podman stop --filter=name=tui-dev', 'every container'],
  ['podman stop --all=true', 'every container'],
  ['podman rm -f -a=true', 'every container'],
  ['podman exec -l sh -c id', 'every container'],
  ['podman kill --latest', 'every container'],
  ['docker exec $(docker ps -qf name=tui-dev-other) kill 1', 'cannot read this container command'],
  ['podman run --rm --name tui-dev-s1 --network none -e " DISPLAY" tui-dev-kitty', 'would reach the user'],
  ['podman exec --privileged tui-dev-s1 sh', 'would reach the user'],
  ['podman exec -e DISPLAY=:0 tui-dev-s1 sh', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /tmp/ssh-XYZ:/s tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name x --network host --privileged tui-dev-kitty:abc', 'would reach the user'],
  ['docker run -c 512 --name tui-dev-s1 --network host --privileged tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -c 512 --privileged tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -v $XDG_RUNTIME_DIR:/r tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none -v ${U:-/}:/h tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --mount type=bind,SRC=/,dst=/h tui-dev-kitty', 'would reach the user'],
  ['docker run --name tui-dev-s1 --network none --mount type=volume,src=v,dst=/h,volume-opt=device=/ tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v /dev/input:/i tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --mount type=bind,src=/sys,dst=/s tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --pid ns:/proc/1/ns/pid tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none --cgroupns host tui-dev-kitty', 'would reach the user'],
  ['docker run --rm --name tui-dev-s1 --network none --device-cgroup-rule "c 13:* rmw" tui-dev-kitty', 'would reach the user'],
  ['podman run --rm --name tui-dev-s1 --network none -v ~/.ssh:/s:ro tui-dev-kitty', 'would reach the user'],
  ['docker kill --all', 'every container'],
  ['podman exec tui-dev-other kitten @ ls', 'another Claude session'],
  ['docker rm -f tui-dev-other', 'another Claude session'],
]

const ALLOWED = [
  'tui-test --version',
  'tui-test usage',
  'tui-test skill',
  'tui-test agent-context',
  'tui-test --help',
  'tui-dev-tt --session claude-s1 run --cols 120 --rows 40 -- ./bin/app',
  'tui-dev-tt --writable /tmp/x --session claude-s1 run -- ./bin/app',
  'tui-dev-tt --writable=/tmp/x --session claude-s1 run -- ./bin/app',
  'tui-dev-tt --session=claude-s1 text',
  'tui-dev-tt --session claude-s1-review key press Alt+Space',
  'cd /tmp/s && tui-dev-tt --session claude-s1 screenshot /tmp/s/x.png',
  'tui-dev-tt --session claude-s1 run -- kitten show-key -m kitty',
  'tui-dev-tt --session claude-s1 run -- sh -c "kitten @ ls"',
  'tui-dev-tt sessions',
  'podman cp tui-dev-s1:/out/x.png /tmp/x.png',
  'docker run --rm -d --name tui-dev-s1 --network none --cap-drop=ALL --security-opt=no-new-privileges --user 1000:1000 -it --init -e HOME=/tmp/home -v ~/.local/share/fonts:/fonts:ro -w /home/u/app tui-dev-kitty:92f52be85e6a -- ./bin/app',
  'docker run --rm --name web --network host -p 8080:80 nginx',
  'podman image inspect tui-dev-kitty:92f52be85e6a',
  'podman build -t tui-dev-kitty:92f52be85e6a /x/assets',
  'podman ps -a --filter name=tui-dev-s1',
  'docker run --rm -v /home/u/tui-dev-notes:/n --network host alpine ls',
  'docker run --rm --name $NAME --network host alpine ls',
  'podman exec tui-dev-s1 ls -la /out',
  "printf '%s' 'a\\b' | podman exec -i tui-dev-s1 /kitty.app/bin/kitten @ --to unix:/tmp/k.sock send-text --stdin",
  'docker compose -f tui-dev.yml ps',
  'podman run --rm -d --name tui-dev-s1 --network none --cap-drop ALL --security-opt no-new-privileges --userns keep-id -e HOME=/tmp/home -e COLS=120 -v /opt/kitty.app:/kitty.app:ro -v /home/u/app:/home/u/app:ro -w /home/u/app localhost/tui-dev-kitty:92f52be85e6a ./bin/app',
  'podman run --rm -d --name tui-dev-s1 --network none -eCOLS=120 -v /home/u/devices:/d tui-dev-kitty ./app',
  'podman run --rm -d --name tui-dev-s1 --network none -v /home/u/data:/data tui-dev-kitty:abc ./app --network wifi --privileged -v ~',
  'podman run --rm -d --userns keep-id --name tui-dev-s1 --network none -e HOME=/tmp/home -e COLS=120 -w /app tui-dev-kitty:abc ./app',
  'podman start -a tui-dev-s1',
  'podman run --rm -dit --name tui-dev-s1 --network none -v /tmp/claude-1000/s/x/out:/out tui-dev-kitty:abc ./app',
  'tui-dev-tt --network --session claude-s1 run -- ./app --flag',
  'tui-dev-tt --session claude-s1 run --env HOME=/x --env TERM=xterm -- ./app',
  'tui-dev-tt --help',
  '/home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-s1 run -- ./app',
  'bash /home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-s1 text',
  'tui-dev-tt usage',
  'kitten show-key -m kitty',
  'kitty --version',
  'kitty +kitten show-key',
  'podman run --rm -d --name tui-dev-s1 --network none --cap-drop ALL --security-opt no-new-privileges -v ~/.local/kitty.app:/kitty.app:ro -v /tmp/claude-1000/s/x/out:/out tui-dev-kitty',
  'podman run --rm --name tui-dev-s1-2 --network=none tui-dev-kitty',
  'podman exec tui-dev-s1 /kitty.app/bin/kitten @ --to unix:/tmp/k.sock ls',
  'podman rm -f tui-dev-s1',
  'podman run --rm -v /tmp:/tmp alpine true',
  'docker ps',
  'cat ~/.config/kitty/kitty.conf',
  'git commit -m "deny kitten @ and Xephyr"',
  "grep -n 'xdotool' README.md",
  'echo tui-test run',
  'cat <<EOF\nkitten @ ls\nEOF',
  'ls # kitty',
  'command -v tui-test kitty bwrap',
  'Xvfb --help',
]

for (const [command, reason] of DENIED) {
  test(`denies: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(answer.deny).toContain(reason)
    expect(seen.ran).toEqual([])
    expect(seen.toasts.length).toBe(1)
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

test('denies a live-kitty command run through Monitor', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ tool: 'Monitor', description: 'watch', timeout_ms: 60_000, command: 'kitten @ ls' })

  expect(answer.deny).toContain("user's own kitty")
  expect(seen.ran).toEqual([])
})

test('a command it does not watch runs without asking for the session id', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('tool.call', ($, e) => {
    seen.ran.push(String(e.tool))

    return { result: 'ok' }
  })

  const answer = await $.tool.call({ tool: 'Bash', command: 'ls -la' })

  expect(answer.deny).toBeUndefined()
  expect(seen.ran).toEqual(['Bash'])
})

const ASK: ToolCheckResult = { decision: 'ask' }

test('the tui-dev:tui-drive skill loads without a question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-dev:tui-drive' } })

  expect(verdict.decision).toBe('allow')
})

test('another skill keeps its question', async ($, on) => {
  on('tool.check', () => ASK)

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-drive' } })

  expect(verdict.decision).toBe('ask')
})

test('an ask rule of the user on the skill stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'ask', rule: 'Skill(tui-dev:tui-drive)' }))

  const verdict = await $.tool.check({ tool: 'Skill', input: { skill: 'tui-dev:tui-drive' } })

  expect(verdict.decision).toBe('ask')
})
