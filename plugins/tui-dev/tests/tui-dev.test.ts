import { expect, test } from 'claude-code/testing'
import type { On, ToolCheckResult } from 'claude-code'

// Stands for the host: the session id is s1, the mode allows every tool, and it records the tool
// calls that reached the engine.
function host(on: On) {
  const seen = { ran: [] as string[] }

  on('session.id', () => ({ value: 's1' }))
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.tool))

    return { result: 'ok' }
  })

  return seen
}

const OWN_KITTY = "user's own kitty"
const OTHER_SESSION = 'no session of this Claude session'
const INPUT = 'types or clicks'
const UNSAFE = "would reach the user's desktop"
const FOREIGN = 'another Claude session'
const EVERY = 'every container'
const AROUND_WRAPPER = 'runs outside tui-dev'
const HOST_ENV = 'hands the app'
const WINDOW = 'opens a window'
const DISPLAY = 'display server'
const UNREAD = 'cannot read this container command'

const ASKED: Array<[string, string]> = [
  ['tui-dev-tt --session claude-other run -- ./app', OTHER_SESSION],
  ['tui-dev-tt run -- ./app', OTHER_SESSION],
  ['tui-dev-tt --session claude-s10 text', OTHER_SESSION],
  ['tui-dev-tt --session default key press Enter', OTHER_SESSION],
  ['/home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-x text', OTHER_SESSION],
  ['tui-dev-tt --session claude-other type -v', OTHER_SESSION],
  ['bash /p/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-other text', OTHER_SESSION],
  ['kitten @ ls', OWN_KITTY],
  ['kitty @ --to unix:@tui-live-s1.sock ls', OWN_KITTY],
  ['kitten @ --to unix:/tmp/tui-live/tui-live-s1.sock ls', OWN_KITTY],
  ['kitten @ --to unix:/run/user/1000/tui-live/tui-live-s1.sock --to unix:/run/user/1000/kitty-1 send-text x', OWN_KITTY],
  ['kitty --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock --listen-on unix:@k ./app', WINDOW],
  ['kitty -1 --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock ./app', WINDOW],
  ['kitty --single-instance --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock ./app', WINDOW],
  ['podman run --rm --name tui-dev-s1 --network pasta:-T,6000 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network pasta:--tcp-ns=6000 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 $(cat flags) tui-dev-kitty', UNREAD],
  ['podman run --rm --name tui-dev-s1 $FLAGS tui-dev-kitty', UNREAD],
  ['docker run --rm --name tui-dev-s1 --net${X}work=host tui-dev-kitty', UNREAD],
  ['podman run --rm -d tui-dev-kitty ./app', UNREAD],
  ['kitten @ --to unix:/run/user/1000/kitty-1 send-text x', OWN_KITTY],
  ['kitten @ --to unix:/run/user/1000/tui-live/tui-live-s2.sock send-text x', OWN_KITTY],
  ['kitten @ --to unix:/run/user/1000/tui-live/tui-live-s1.sock.bak ls', OWN_KITTY],
  ['kitty @ send-key alt+space', OWN_KITTY],
  ['env -u DISPLAY kitty @ ls', OWN_KITTY],
  ['timeout -s KILL 5 kitty @ ls', OWN_KITTY],
  ['xargs -I {} kitten @ send-text {}', OWN_KITTY],
  ['A=$(date +%s) kitty @ ls', OWN_KITTY],
  ['~/.local/kitty.app/bin/kitten @ ls', OWN_KITTY],
  ['KITTY_LISTEN_ON=unix:/tmp/k kitten @ ls', OWN_KITTY],
  ['kitty +kitten @ ls', OWN_KITTY],
  ['kitten @ --help ls', OWN_KITTY],
  ['kitten icat --help image.png', WINDOW],
  ['kitten panel > --help', WINDOW],
  ['kitty +kitten themes 2> -h', 'changes the user\'s own kitty'],
  ['kitty @ > -h', OWN_KITTY],
  ['kitten @ < --help', OWN_KITTY],
  ["kitten panel '>' --help", WINDOW],
  ['kitty +kitten ./x.py --help', WINDOW],
  ['kitten ~/kittens/x.py -h', WINDOW],
  ['kitty +kitten mykitten --help', WINDOW],
  ['kitten * --help', WINDOW],
  ['kitty +kitten $K --help', WINDOW],
  ['kitten panel <(true) --help', WINDOW],
  ['kitten @ --help 2>&1 ls', OWN_KITTY],
  ['kitten icat --help 2>&1 image.png', WINDOW],
  ['kitten icat --help &> /dev/null image.png', WINDOW],
  ['kitten @ --to unix:/run/user/1000/tui-live/tui-live-s1.sock 2>&1 --to unix:/run/user/1000/kitty-1 send-text hi', OWN_KITTY],
  ['kitten @ send-text -- --to unix:/run/user/1000/tui-live/tui-live-s1.sock', OWN_KITTY],
  ['kitten @ send-text hi --to unix:/run/user/1000/tui-live/tui-live-s1.sock', OWN_KITTY],
  ['tui-dev-tt --network --session claude-s1 run --env DISPLAY=:0 -- kitten @ ls', "user's display"],
  ['tui-dev-tt --network --session claude-s1 run --env HOME=/x -- kitten @ ls', OWN_KITTY],
  ['tui-dev-tt --network --session claude-s1 run --env KITTY_LISTEN_ON=unix:@k -- ./app', "user's display"],
  ['kitten themes --reload-in=all Solarized', 'changes the user\'s own kitty'],
  ['kitten themes', 'changes the user\'s own kitty'],
  ['kitten broadcast', 'changes the user\'s own kitty'],
  ['tui-dev-tt --network --session claude-s1 run -- kitten @ --to unix:@mykitty send-text x', OWN_KITTY],
  ['xdotool key alt+space', INPUT],
  ['wtype -M alt -k space', INPUT],
  ['ydotool type x', INPUT],
  ['tui-dev-tt --no-sandbox --session claude-s1 run -- xdotool key a', INPUT],
  ['podman run --rm --name tui-dev-s1 --network host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --net=host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network container:x tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network ns:/proc/1/ns/net tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network pasta --network host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network=none --privileged tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --pid host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --uts host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --pid container:other tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --pid ns:/proc/1/ns/pid tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --cgroupns host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -e DISPLAY tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -e WAYLAND_DISPLAY=wayland-0 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -e " DISPLAY" tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -eDISPLAY=:0 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -de DISPLAY=:0 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -ieDISPLAY=:0 tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 -e=DISPLAY=:0 tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 -ie=DISPLAY=:0 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --env-host tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /tmp:/tmp tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /tmp/.X11-unix:/tmp/.X11-unix tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /run/user/1000:/r tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 -v /var/run/docker.sock:/s tui-dev-kitty', UNSAFE],
  ['docker run --name tui-dev-s1 -v /var/run/user/1000:/r tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /home/hans/.:/h tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v //tmp:/x tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /proc:/p tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /dev/input:/i tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v ~/.ssh:/s:ro tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /tmp/ssh-XYZ:/s tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -itv /:/h tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -itv/:/h tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -Pv /:/h tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --mount type=bind,source=/run/user/1000/bus,target=/b tui-dev-kitty', UNSAFE],
  ['docker run --name tui-dev-s1 --mount type=bind,SRC=/,dst=/h tui-dev-kitty', UNSAFE],
  ['docker run --name tui-dev-s1 --mount type=volume,src=v,dst=/h,volume-opt=device=/ tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --mount type=bind,src=/sys,dst=/s tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --device /dev/uinput tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 --device-cgroup-rule "c 13:* rmw" tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --cap-add SYS_ADMIN tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --security-opt seccomp=unconfined tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --security-opt label=disable tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --security-opt unmask=ALL tui-dev-kitty', UNSAFE],
  ['docker run --name tui-dev-s1 --privi\\leged tui-dev-kitty', UNSAFE],
  ['podman run --rm --network host -v /tmp/.X11-unix:/tmp/.X11-unix --name tui-dev-s1 tui-dev-kitty', UNSAFE],
  ['podman container run --name tui-dev-s1 --network host tui-dev-kitty', UNSAFE],
  ['podman --log-level debug run --name tui-dev-s1 --network host tui-dev-kitty', UNSAFE],
  ['docker -H unix:///run/user/1000/docker.sock run --name tui-dev-s1 --network host tui-dev-kitty', UNSAFE],
  ['podman --out ps run --privileged --network host --name tui-dev-s1 ubuntu', UNSAFE],
  ['podman run --rm --name x --network host --privileged tui-dev-kitty:abc', UNSAFE],
  ['docker run -c 512 --name tui-dev-s1 --network host --privileged tui-dev-kitty', UNSAFE],
  ['docker run --name tui-dev-s1 -c 512 --privileged tui-dev-kitty', UNSAFE],
  ['podman exec --privileged tui-dev-s1 sh', UNSAFE],
  ['podman exec -e DISPLAY=:0 tui-dev-s1 sh', UNSAFE],
  ['podman exec -eDISPLAY=:0 tui-dev-s1 sh', UNSAFE],
  ['podman exec -ie DISPLAY=:0 tui-dev-s1 sh', UNSAFE],
  ['docker run --name tui${E}-dev-other --network host img', UNSAFE],
  ['docker run --rm --privileged --network host -v /:/h --name={,tui}-dev-s1 ubuntu', UNSAFE],
  ['podman exec -iu root tui-dev-other sh', FOREIGN],
  ['podman exec --env-file x tui-dev-other sh', FOREIGN],
  ['podman exec --env-file x --privileged tui-dev-s1 sh', UNSAFE],
  ['docker run --name tui-dev-$ID --privileged tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --privileged=True tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 --privileged=1 tui-dev-kitty', UNSAFE],
  ['docker run --rm --name tui-dev-s1 --gpus all tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --rootfs / sh', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --security-opt label=type:spc_t tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network slirp4netns:allow_host_loopback=true tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 --network pasta:--map-host-loopback,10.0.2.2 tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /var/home/hans:/h tui-dev-kitty', UNSAFE],
  ['podman run --rm --name tui-dev-s1 -v /var/home/hans/.ssh:/s tui-dev-kitty', UNSAFE],
  ['podman run --rm --name=tui-dev-other tui-dev-kitty', FOREIGN],
  ['podman run --network none --name tui-dev-other tui-dev-kitty', FOREIGN],
  ['docker run -l -ab --name tui-dev-other --network host --privileged tui-dev-kitty', FOREIGN],
  ['podman exec -u root tui-dev-other kitten @ ls', FOREIGN],
  ['podman stop -t 0 tui-dev-other', FOREIGN],
  ['podman logs --since 5m tui-dev-other', FOREIGN],
  ['podman rm -f tui-dev-s1 tui-dev-other', FOREIGN],
  ['podman container rm -f tui-dev-other', FOREIGN],
  ['podman cp tui-dev-other:/out/x.png /tmp/x.png', FOREIGN],
  ['docker rm -f tui-dev\\-other', FOREIGN],
  ['podman --storage-opt x rm -f tui-dev-other', FOREIGN],
  ['podman exec tui-dev-other kitten @ ls', FOREIGN],
  ['docker rm -f tui-dev-other', FOREIGN],
  ['podman rm -fa', EVERY],
  ['podman rm -f --filter name=tui-dev-other', EVERY],
  ['podman stop --filter=name=tui-dev', EVERY],
  ['podman stop --all=true', EVERY],
  ['podman rm -f -a=true', EVERY],
  ['podman exec -l sh -c id', EVERY],
  ['podman kill --latest', EVERY],
  ['docker kill --all', EVERY],
  ['tui-test --session x run -- ./app', AROUND_WRAPPER],
  ['tui-test run -- ./app', AROUND_WRAPPER],
  ['tui-test --session claude-s1 text', AROUND_WRAPPER],
  ['tui-test close --all', AROUND_WRAPPER],
  ['tui-test skill --add', AROUND_WRAPPER],
  ['~/.local/bin/tui-test --session a key press Enter', AROUND_WRAPPER],
  ['mise x -- tui-test --session a text', AROUND_WRAPPER],
  ['cd /tmp/s && tui-test --session a text', AROUND_WRAPPER],
  ['tui-test --session other run -- ./app -v', AROUND_WRAPPER],
  ['tui-test run --help', AROUND_WRAPPER],
  ['bash /p/tui-test --session x run -- ./app', AROUND_WRAPPER],
  ['tui-test --session x -- ./app', AROUND_WRAPPER],
  ['tui-dev-tt --session claude-s1 run --env DISPLAY=:0 -- ./app', HOST_ENV],
  ['tui-dev-tt --session claude-s1 run --env=KITTY_LISTEN_ON=unix:@k -- ./app', HOST_ENV],
  ['kitty', WINDOW],
  ['kitty -o allow_remote_control=yes ./app', WINDOW],
  ['kitty --listen-on unix:/tmp/tui-live-s2.sock ./app', WINDOW],
  ['kitten panel echo hi', WINDOW],
  ['kitten icat x.png', WINDOW],
  ['kitten notify hi', WINDOW],
  ['kitten clipboard < x', WINDOW],
  ['kitty ./app --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock', WINDOW],
  ['Xephyr :2', DISPLAY],
  ['Xvfb :99 &', DISPLAY],
  ['xvfb-run ./app', DISPLAY],
  ['xvfb-run ./app --help', DISPLAY],
  ['WLR_BACKENDS=headless sway', DISPLAY],
  ['gnome-shell --headless', DISPLAY],
  ['Xwayland :3 -geometry 800x600', DISPLAY],
  ['podman run --rm --name tui-dev-s1 -v $HOME:/h:ro tui-dev-kitty', UNREAD],
  ['podman run --rm --name tui-dev-s1 -v .:/x tui-dev-kitty', UNREAD],
  ['podman run --rm --name tui-dev-s1 --env-file host.env tui-dev-kitty', UNREAD],
  ['podman run --rm --name tui-dev-s1 --volumes-from other tui-dev-kitty', UNREAD],
  ['podman run --rm -d --name tui-dev-s1 -v $HOME/.local/kitty.app:/kitty.app:ro tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 --domainname -v --network=host tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 -v $(echo /):/h tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 --pid=$(echo host) tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 -e "NAME*" tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 --user $(id -u) tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 -v $XDG_RUNTIME_DIR:/r tui-dev-kitty', UNREAD],
  ['docker run --name tui-dev-s1 -v ${U:-/}:/h tui-dev-kitty', UNREAD],
  ['podman --unknown-global x rm -f tui-dev-other', UNREAD],
  ['docker run --name tui${E}-dev-other img', UNREAD],
  ['docker run --rm --name={,tui}-dev-s1 ubuntu', UNREAD],
  ['docker stop {tui-dev-other,tui-dev-s1}', UNREAD],
  ['docker exec $(docker ps -qf name=tui-dev-other) kill 1', UNREAD],
  ['podman exec --env-file host.env tui-dev-s1 sh', UNREAD],
  ['podman run --rm --name web tui-dev-kitty', UNREAD],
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
  'tui-dev-tt --network --session claude-s1 run -- ./app --flag',
  'tui-dev-tt --session claude-s1 run --env HOME=/x --env TERM=xterm -- ./app',
  'tui-dev-tt --help',
  '/home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-s1 run -- ./app',
  'bash /home/u/.claude/plugins/cache/m/tui-dev/1.58.0/skills/tui-drive/scripts/tui-dev-tt.sh --session claude-s1 text',
  'tui-dev-tt usage',
  'kitten show-key -m kitty',
  'kitty --version',
  'kitty +kitten show-key',
  'kitten @ --help',
  'kitty @ --help',
  'kitty +kitten @ -h',
  'kitty +kitten icat --help',
  'kitten icat --help',
  'kitten @ --help 2>&1 | head -n 1',
  'kitty +kitten icat --help >/dev/null',
  'kitten @ --help > /dev/null',
  'kitten show-key --help',
  'kitty +kitten hyperlinked-grep -h',
  'kitten icat --help &>/dev/null',
  'kitten @ --to unix:/run/user/1000/tui-live/tui-live-s1.sock send-text hi',
  'kitten @ --to=unix:/run/user/1000/tui-live/tui-live-s1-2.sock get-text --ansi',
  '~/.local/kitty.app/bin/kitten @ --to unix:/run/user/1000/tui-live/tui-live-s1.sock screenshot /tmp/x/a.png',
  'kitty --detach --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock -o allow_remote_control=socket-only --hold ./app',
  'kitty --listen-on=unix:/run/user/1000/tui-live/tui-live-s1-2.sock ./app',
  'Xvfb --help',
  'xdotool --version',
  'podman cp tui-dev-s1:/out/x.png /tmp/x.png',
  'podman run --rm --name tui-dev-s1 tui-dev-kitty',
  'podman run --rm --name tui-dev-s1 --network pasta tui-dev-kitty',
  'podman run --rm --name tui-dev-s1 --network pasta:-T,none,-U,none tui-dev-kitty',
  'podman run --rm --name tui-dev-s1 tui-dev-kitty ./app --name bob',
  'podman exec -iu 1000 tui-dev-s1 sh',
  'kitty --detach --detached-log /tmp/x/kitty.log --listen-on unix:/run/user/1000/tui-live/tui-live-s1.sock -o allow_remote_control=socket-only --title tui-live --directory /etc env A=1 less /etc/os-release',
  'docker run --rm --name tui-dev-s1 --network=bridge tui-dev-kitty',
  'podman run --rm --name tui-dev-s1 --privileged=false tui-dev-kitty',
  'podman run --rm --name tui-dev-s1 --security-opt no-new-privileges --cap-drop ALL tui-dev-kitty',
  'podman run --rm -d --name tui-dev-s1 -l -ab tui-dev-kitty:92f52be85e6a ./app',
  'podman run --rm -d --name tui-dev-s1 -itv/home/u/app:/home/u/app:ro tui-dev-kitty ./app',
  'podman run --rm -d --name tui-dev-s1 -v tdk:/data tui-dev-kitty:abc ./app',
  'podman run --rm -d --name tui-dev-s1 --mount type=bind,src=/home/u/app,dst=/app tui-dev-kitty ./app',
  'podman run --rm -d --name tui-dev-s1 --add-host op.local:192.168.0.40 -p 8080:80 tui-dev-kitty ./app',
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
  'podman start -a tui-dev-s1',
  'podman run --rm -dit --name tui-dev-s1 --network none -v /tmp/claude-1000/s/x/out:/out tui-dev-kitty:abc ./app',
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
]

for (const [command, reason] of ASKED) {
  test(`asks: ${command}`, async ($, on) => {
    const seen = host(on)

    const verdict = await $.tool.check({ tool: 'Bash', input: { command } })

    expect(verdict.decision).toBe('ask')
    expect(verdict.reason).toContain(reason)
  })
}

for (const command of ALLOWED) {
  test(`allows: ${command}`, async ($, on) => {
    const seen = host(on)

    const verdict = await $.tool.check({ tool: 'Bash', input: { command } })
    const answer = await $.tool.call({ tool: 'Bash', command })

    expect(verdict.decision).toBe('allow')
    expect(answer.deny).toBeUndefined()
    expect(seen.ran).toEqual(['Bash'])
  })
}

test('asks before a live-kitty command run through Monitor', async ($, on) => {
  host(on)

  const verdict = await $.tool.check({ tool: 'Monitor', input: { description: 'watch', timeout_ms: 60_000, command: 'kitten @ ls' } })

  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toContain(OWN_KITTY)
})

test('the question names every risk of the command, each once', async ($, on) => {
  host(on)

  const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'Xvfb :99 & kitten @ ls; kitten @ ls' } })

  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toContain(DISPLAY)
  expect(verdict.reason?.split(OWN_KITTY).length).toBe(2)
})

test('an ask keeps a deny the mode or a rule gave', async ($, on) => {
  on('session.id', () => ({ value: 's1' }))
  on('tool.check', () => ({ decision: 'deny', reason: 'a rule of the user', rule: 'Bash(Xvfb:*)' }))

  const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'Xvfb :99' } })

  expect(verdict.decision).toBe('deny')
  expect(verdict.reason).toBe('a rule of the user')
})

test('where the guard fails, it asks, and a deny of the user\'s rules stands', async ($, on) => {
  on('session.id', () => {
    throw new Error('no session')
  })
  on('tool.check', ($, e) => ((e.input as { command?: string }).command === 'Xvfb :99' ? { decision: 'deny', reason: 'a rule of the user' } : { decision: 'allow' }))

  const failed = await $.tool.check({ tool: 'Bash', input: { command: 'kitten @ ls' } })
  const denied = await $.tool.check({ tool: 'Bash', input: { command: 'Xvfb :99' } })

  expect(failed.decision).toBe('ask')
  expect(failed.reason).toContain('failed to read')
  expect(denied.decision).toBe('deny')
})

test('a command it does not watch runs without asking for the session id', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.tool))

    return { result: 'ok' }
  })

  const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'ls -la' } })
  const answer = await $.tool.call({ tool: 'Bash', command: 'ls -la' })

  expect(verdict.decision).toBe('allow')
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
