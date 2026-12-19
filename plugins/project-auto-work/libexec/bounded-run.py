#!/usr/bin/env python3
"""Run a command in a transient systemd user scope with a memory limit and a time limit.

usage: bounded-run.py probe
       bounded-run.py run --log <file> --label <text> --time <seconds>
                          --memory <N>M|<N>G|auto|<N>% -- <argv...>
       bounded-run.py limits --wall <seconds> --peak-mb <n> --share-mb <n>
       bounded-run.py check --log <file> --labels a,b,c
       bounded-run.py stop-all --log <file>

probe     exit 0 where a scope with a memory limit works here, else exit 3 with the reason.
run       runs argv, without a shell, with the caller's environment, cwd and stdio. Appends a
          start and an end record to --log. The last line on stdout is
          "bounded-run: verdict=<ok|failed|timeout|oom> rc=.. wall_s=.. peak_mb=.. limit_s=..
          limit_mb=.. label=..". Exit: the command's rc, 124 for timeout, 137 for oom,
          3 with no verdict line where nothing was started. "--memory auto" is half of
          MemAvailable, "<N>%" that share of MemTotal. A label holds no comma and no line break.
limits    prints "time=<s> memory_mb=<n>" for a run that took --wall seconds and --peak-mb MiB
          when it was measured, and may take --share-mb MiB at most.
check     prints {"missing": [...]}: the labels with no end record in the log.
stop-all  stops every unit of a start record in the log that is still active.

Usage errors exit 2. BOUNDED_RUN_MEMINFO names a file to read in place of /proc/meminfo.
"""
import argparse
import json
import math
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time

REQUIREMENT = 'Linux with a systemd user manager and a delegated memory controller is required'
UNIT_NAME = re.compile(r'bounded-run-\d+-[0-9a-f]+\.scope')
MIB = 1024 * 1024
PROBE_LIMIT = 64 * MIB
STOP_TIMEOUT_S = 5
TASKS_MAX = 4096
OOM_POLL_S = 0.1
MAX_TIME_S = 560
MIN_MEMORY_MB = 1024
EXIT_USAGE, EXIT_NO_SCOPE, EXIT_TIMEOUT, EXIT_OOM = 2, 3, 124, 137
EXIT_STOPPED = 128 + signal.SIGTERM
# With the default policy a scope ends as "oom-kill", and GNOME shows the user a notification for
# each one. The guard stops the run after a kill itself. Before systemd 253 a scope has no policy:
# it refuses the property, and does not end as "oom-kill" either.
QUIET_OOM = ('-p', 'OOMPolicy=continue')
# memory.peak needs Linux 5.19.
READ_OWN_MEMORY_MAX = 'cd "/sys/fs/cgroup$(sed -n s/^0:://p /proc/self/cgroup)" && cat memory.peak >/dev/null && cat memory.max'


def usage_error(message):
    print(f'bounded-run: {message}', file=sys.stderr)
    sys.exit(EXIT_USAGE)


def meminfo_mb(field):
    path = os.environ.get('BOUNDED_RUN_MEMINFO', '/proc/meminfo')
    try:
        with open(path) as fh:
            for line in fh:
                name, _, rest = line.partition(':')
                if name == field:
                    return int(rest.split()[0]) // 1024
    except OSError:
        print(f'bounded-run: cannot read {path}. {REQUIREMENT}.')
        sys.exit(EXIT_NO_SCOPE)
    usage_error(f'{path} has no {field}')


def memory_limit_mb(spec):
    if spec == 'auto':
        return meminfo_mb('MemAvailable') // 2
    match = re.fullmatch(r'([1-9]\d*)([MG%])', spec)
    if not match:
        usage_error(f'--memory takes <N>M, <N>G, auto or <N>%, not {spec!r}')
    number, unit = int(match[1]), match[2]
    if unit == '%':
        return meminfo_mb('MemTotal') * number // 100
    return number * (1024 if unit == 'G' else 1)


def systemctl(*args):
    return subprocess.run(['systemctl', '--user', *args], capture_output=True, text=True)


def unit_property(unit, name):
    return systemctl('show', unit, '-p', name, '--value').stdout.strip()


def scope_failure(options):
    if shutil.which('systemd-run') is None:
        return f'systemd-run is not on PATH. {REQUIREMENT}.'
    proc = subprocess.run(['systemd-run', '--user', '--scope', '--quiet', *options,
                           '-p', f'MemoryMax={PROBE_LIMIT}', '--', 'sh', '-c', READ_OWN_MEMORY_MAX],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if proc.returncode != 0:
        reason = (proc.stderr.strip().splitlines() or [f'exit {proc.returncode}'])[-1]
        return f'"systemd-run --user --scope" does not work here ({reason}). {REQUIREMENT}.'
    if proc.stdout.strip() != str(PROBE_LIMIT):
        return f'a user scope gets no memory limit here. {REQUIREMENT}.'
    return None


def probed_scope():
    """The options a scope takes here beside its limits, and why no scope works, if none does."""
    for options in (QUIET_OOM, ()):
        failure = scope_failure(options)
        if not failure:
            break
    return options, failure


def probe(_args):
    _, failure = probed_scope()
    if failure:
        print(f'bounded-run: {failure}')
        return EXIT_NO_SCOPE
    print('bounded-run: ok')
    return 0


def append_record(log, **record):
    with open(log, 'a') as fh:
        fh.write(json.dumps({**record, 'ts': time.time()}) + '\n')


def parsed_record(line):
    # A writer that was killed leaves a line that is cut off.
    try:
        record = json.loads(line)
    except ValueError:
        return {}
    return record if isinstance(record, dict) else {}


def records(log, event):
    if not os.path.exists(log):
        return []
    with open(log) as fh:
        return [record for record in map(parsed_record, fh) if record.get('event') == event]


def own_cgroup():
    with open('/proc/self/cgroup') as fh:
        return next(line.split('::', 1)[1].strip() for line in fh if line.startswith('0::'))


def oom_kills(cgroup):
    with open(f'/sys/fs/cgroup{cgroup}/memory.events') as fh:
        return int(re.search(r'^oom_kill (\d+)$', fh.read(), re.M)[1])


def rc_or_oom(argv):
    """The command's rc, or EXIT_OOM as soon as the kernel killed any process of the scope."""
    command = subprocess.Popen(argv)
    while oom_kills(own_cgroup()) == 0:
        try:
            return command.wait(OOM_POLL_S)
        except subprocess.TimeoutExpired:
            pass
    return EXIT_OOM


def measure(args):
    """Runs inside the scope: the scope's peak memory is readable only from there, and only
    while the scope lives."""
    # A handler that is a function goes back to the default in the command. With it this
    # process outlives the SIGTERM of a stopped scope and the SIGINT of a Ctrl-C, and records
    # what the command did.
    signal.signal(signal.SIGTERM, lambda *_: None)
    signal.signal(signal.SIGINT, lambda *_: None)
    with open(args.handover) as fh:
        argv = json.load(fh)
    # From here on the handover no longer holds argv, which tells run() that the run started.
    with open(args.handover, 'w') as fh:
        json.dump({}, fh)
    try:
        rc = rc_or_oom(argv)
    except OSError as error:
        print(f'bounded-run: cannot start {argv[0]}: {error.strerror}', file=sys.stderr)
        rc = 127
    rc = 128 - rc if rc < 0 else rc
    with open(f'/sys/fs/cgroup{own_cgroup()}/memory.peak') as fh:
        measurement = {'rc': rc, 'peak_bytes': int(fh.read()), 'oom_kills': oom_kills(own_cgroup())}
    with open(args.handover, 'w') as fh:
        json.dump(measurement, fh)
    return rc


def run(args):
    if not args.argv:
        usage_error('run needs a command after --')
    if ',' in args.label or '\n' in args.label or '\r' in args.label:
        usage_error('--label takes no comma and no line break')
    if args.time < 1:
        usage_error('--time takes a whole number of at least 1')
    limit_mb = memory_limit_mb(args.memory)
    if limit_mb < 1:
        usage_error(f'--memory {args.memory} gives a limit below 1 MiB')
    options, failure = probed_scope()
    if failure:
        print(f'bounded-run: {failure}')
        return EXIT_NO_SCOPE

    unit = f'bounded-run-{os.getpid()}-{secrets.token_hex(4)}.scope'
    try:
        append_record(args.log, event='start', label=args.label, unit=unit, time_s=args.time,
                      memory_mb=limit_mb, argv=args.argv)
    except OSError as error:
        usage_error(f'cannot write --log {args.log}: {error.strerror}')
    # systemd-run expands $VAR in the arguments it is given, so argv goes through a file. The
    # same file brings the measurement back.
    with tempfile.NamedTemporaryFile('w', prefix='bounded-run-', delete=False) as fh:
        json.dump(args.argv, fh)
    handover = fh.name
    sys.stdout.flush()
    # The count of the user manager covers every scope below it, and outlives them.
    manager_cgroup = systemctl('show', '-p', 'ControlGroup', '--value').stdout.strip()
    kills_before = oom_kills(manager_cgroup)
    started = time.monotonic()
    scope = subprocess.Popen(
        ['systemd-run', '--user', '--scope', '--quiet', f'--unit={unit}', *options,
         '-p', f'MemoryMax={limit_mb}M', '-p', 'MemorySwapMax=0', '-p', f'RuntimeMaxSec={args.time}',
         '-p', f'TasksMax={TASKS_MAX}', '-p', f'TimeoutStopSec={STOP_TIMEOUT_S}',
         '--', sys.executable, os.path.abspath(__file__), 'measure', handover])

    stopped_by_signal = False

    def stop_scope(*_):
        nonlocal stopped_by_signal
        stopped_by_signal = True
        # Before systemd-run made the scope there is no unit to stop, only systemd-run.
        scope.terminate()
        systemctl('stop', unit)

    signal.signal(signal.SIGTERM, stop_scope)
    signal.signal(signal.SIGINT, stop_scope)
    scope_rc = scope.wait()
    wall_s = time.monotonic() - started
    stopped_during_run = stopped_by_signal
    # A stop that has to kill a process which ignores SIGTERM sets Result=timeout too. Only
    # the result from before the guard's own stop shows that the run hit its time limit.
    result_of_run = unit_property(unit, 'Result')
    systemctl('stop', unit)
    # The command can kill the measuring process too: only the kernel's count tells the two apart.
    measure_oom_killed = (scope_rc == -signal.SIGKILL and not stopped_during_run and result_of_run != 'timeout'
                          and oom_kills(manager_cgroup) > kills_before)
    with open(handover) as fh:
        handed_back = fh.read()
    os.unlink(handover)
    if handed_back == json.dumps(args.argv) and not stopped_during_run and not measure_oom_killed:
        systemctl('reset-failed', unit)
        print(f'bounded-run: systemd-run started nothing (exit {scope_rc}). {REQUIREMENT}.')
        return EXIT_NO_SCOPE
    measured = parsed_record(handed_back)
    if not measured:
        # Nothing measured: the measuring process was killed. systemd keeps the peak of a failed
        # unit only; an OOM kill does not fail the unit, and comes at the limit.
        peak = unit_property(unit, 'MemoryPeak')
        peak_bytes = limit_mb * MIB if measure_oom_killed else int(peak) if peak.isdigit() else 0
        measured = {'rc': 128 - scope_rc if scope_rc < 0 else scope_rc, 'peak_bytes': peak_bytes, 'oom_kills': 0}
    systemctl('reset-failed', unit)

    rc = measured['rc']
    if measure_oom_killed or measured['oom_kills'] > 0:
        verdict, exit_code = 'oom', EXIT_OOM
    elif stopped_during_run:
        verdict, exit_code = 'failed', EXIT_STOPPED
        rc = EXIT_STOPPED
    elif result_of_run == 'timeout':
        verdict, exit_code = 'timeout', EXIT_TIMEOUT
    else:
        verdict, exit_code = ('ok' if rc == 0 else 'failed'), rc
    peak_mb = math.ceil(measured['peak_bytes'] / MIB)
    append_record(args.log, event='end', label=args.label, unit=unit, verdict=verdict, rc=rc,
                  wall_s=round(wall_s, 2), peak_mb=peak_mb, limit_mb=limit_mb)
    # The command's output can end with no line break.
    print(f'\nbounded-run: verdict={verdict} rc={rc} wall_s={wall_s:.2f} peak_mb={peak_mb} '
          f'limit_s={args.time} limit_mb={limit_mb} label={args.label}')
    return exit_code


def limits(args):
    if args.wall < 0 or args.peak_mb < 0 or args.share_mb < 1:
        usage_error('--wall and --peak-mb take a number of at least 0, --share-mb of at least 1')
    time_s = min(MAX_TIME_S, math.ceil(5 * args.wall + 10))
    print(f'time={time_s} memory_mb={min(args.share_mb, max(MIN_MEMORY_MB, 2 * args.peak_mb))}')
    return 0


def check(args):
    ended = {record.get('label') for record in records(args.log, 'end')}
    print(json.dumps({'missing': [label for label in args.labels.split(',') if label and label not in ended]}))
    return 0


def stop_all(args):
    units = {record.get('unit', '') for record in records(args.log, 'start')}
    stopped = 0
    for unit in sorted(units):
        # The log is a plain file: only a unit this guard names is stopped.
        if UNIT_NAME.fullmatch(unit) and systemctl('is-active', unit).stdout.strip() in ('active', 'deactivating'):
            systemctl('stop', unit)
            systemctl('reset-failed', unit)
            stopped += 1
    print(f'bounded-run: stopped {stopped}')
    return 0


class Parser(argparse.ArgumentParser):
    def error(self, message):
        usage_error(message)


def main():
    parser = Parser(usage=__doc__.split('usage: ', 1)[1].split('\n\n', 1)[0].replace('%', '%%'))
    commands = parser.add_subparsers(dest='command', required=True, parser_class=Parser)

    commands.add_parser('probe').set_defaults(handler=probe)

    run_parser = commands.add_parser('run')
    run_parser.add_argument('--log', required=True)
    run_parser.add_argument('--label', required=True)
    run_parser.add_argument('--time', required=True, type=int)
    run_parser.add_argument('--memory', required=True)
    run_parser.add_argument('argv', nargs=argparse.REMAINDER)
    run_parser.set_defaults(handler=run)

    measure_parser = commands.add_parser('measure')
    measure_parser.add_argument('handover')
    measure_parser.set_defaults(handler=measure)

    limits_parser = commands.add_parser('limits')
    limits_parser.add_argument('--wall', required=True, type=float)
    limits_parser.add_argument('--peak-mb', required=True, type=int)
    limits_parser.add_argument('--share-mb', required=True, type=int)
    limits_parser.set_defaults(handler=limits)

    check_parser = commands.add_parser('check')
    check_parser.add_argument('--log', required=True)
    check_parser.add_argument('--labels', required=True)
    check_parser.set_defaults(handler=check)

    stop_parser = commands.add_parser('stop-all')
    stop_parser.add_argument('--log', required=True)
    stop_parser.set_defaults(handler=stop_all)

    args = parser.parse_args()
    if getattr(args, 'argv', None) and args.argv[0] == '--':
        args.argv = args.argv[1:]
    return args.handler(args)


if __name__ == '__main__':
    sys.exit(main())
