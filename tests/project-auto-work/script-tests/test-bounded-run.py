"""Tests for plugins/project-auto-work/libexec/bounded-run.py.

Run by test-bounded-run.sh, which skips where the guard's probe fails. Every run here has a
limit of at most 300 MiB and 15 s.
"""
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

GUARD = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                     '../../../plugins/project-auto-work/libexec/bounded-run.py')
VERDICT_LINE = re.compile(r'bounded-run: verdict=(\w+) rc=(\d+) wall_s=(\d+\.\d\d) peak_mb=(\d+) '
                          r'limit_s=(\d+) limit_mb=(\d+) label=(.*)')
UNIT_NAME = re.compile(r'bounded-run-\d+-[0-9a-f]+\.scope')
MEMORY_HOG = [sys.executable, '-c', 'hog = b"x" * (400 * 2**20); import time; time.sleep(10)']
MIB_IN_KB = 1024


def guard(*args, **kw):
    return subprocess.run([sys.executable, GUARD, *args], capture_output=True, text=True, timeout=30, **kw)


def is_active(unit):
    return subprocess.run(['systemctl', '--user', 'is-active', unit],
                          capture_output=True, text=True).stdout.strip() == 'active'


def wait_until(condition, seconds=5):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.05)
    return False


def process_runs(pid):
    try:
        with open(f'/proc/{pid}/stat') as fh:
            return fh.read().rsplit(')', 1)[1].split()[0] != 'Z'
    except FileNotFoundError:
        return False


class BoundedRunTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.log = os.path.join(self.dir.name, 'runs.jsonl')
        self.addCleanup(lambda: guard('stop-all', '--log', self.log))
        # A guard that a test kills leaves its temp file behind: keep it in the test's directory.
        self.enterContext(mock.patch.dict(os.environ, TMPDIR=self.dir.name))

    def path(self, name):
        return os.path.join(self.dir.name, name)

    def run_args(self, argv, label='run', seconds=5, memory='100M'):
        return ['run', '--log', self.log, '--label', label, '--time', str(seconds), '--memory', memory,
                '--', *argv]

    def bounded(self, argv, **kw):
        env, cwd = kw.pop('env', None), kw.pop('cwd', None)
        started = time.monotonic()
        proc = guard(*self.run_args(argv, **kw), env=env, cwd=cwd)
        elapsed = time.monotonic() - started
        match = VERDICT_LINE.fullmatch(proc.stdout.splitlines()[-1])
        self.assertTrue(match, proc.stdout + proc.stderr)
        verdict, rc, wall_s, peak_mb, limit_s, limit_mb, label = match.groups()
        return proc, {'verdict': verdict, 'rc': int(rc), 'wall_s': float(wall_s), 'peak_mb': int(peak_mb),
                      'limit_s': int(limit_s), 'limit_mb': int(limit_mb), 'label': label, 'elapsed': elapsed}

    def log_records(self):
        with open(self.log) as fh:
            return [json.loads(line) for line in fh]

    def start_in_background(self, argv, seconds=15, **popen_args):
        proc = subprocess.Popen([sys.executable, GUARD, *self.run_args(argv, seconds=seconds)],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **popen_args)
        self.addCleanup(proc.wait)
        self.addCleanup(proc.kill)
        self.assertTrue(wait_until(lambda: os.path.exists(self.log) and self.log_records()))
        unit = self.log_records()[0]['unit']
        self.assertTrue(wait_until(lambda: is_active(unit)), f'{unit} never became active')
        return proc, unit

    def meminfo(self, available_mb, total_mb=16384):
        with open(self.path('meminfo'), 'w') as fh:
            fh.write(f'MemTotal: {total_mb * MIB_IN_KB} kB\nMemFree: 1 kB\n'
                     f'MemAvailable: {available_mb * MIB_IN_KB} kB\n')
        return {**os.environ, 'BOUNDED_RUN_MEMINFO': self.path('meminfo')}

    def test_probe_passes_here(self):
        proc = guard('probe')
        self.assertEqual((proc.returncode, proc.stdout), (0, 'bounded-run: ok\n'))

    def test_passing_command(self):
        proc, line = self.bounded(['true'], label='suite run')
        self.assertEqual(proc.returncode, 0)
        self.assertEqual((line['verdict'], line['rc'], line['limit_s'], line['limit_mb'], line['label']),
                         ('ok', 0, 5, 100, 'suite run'))
        self.assertGreater(line['peak_mb'], 0)
        self.assertEqual(os.listdir(self.dir.name), ['runs.jsonl'])

    def test_failing_command_keeps_its_rc(self):
        proc, line = self.bounded(['sh', '-c', 'exit 7'])
        self.assertEqual((proc.returncode, line['verdict'], line['rc']), (7, 'failed', 7))

    def test_command_that_does_not_exist_fails_with_127(self):
        proc, line = self.bounded([self.path('no-such-command')])
        self.assertEqual((proc.returncode, line['verdict'], line['rc']), (127, 'failed', 127))

    def test_command_output_comes_before_the_verdict_line(self):
        proc, _ = self.bounded(['sh', '-c', 'echo out; echo err >&2'])
        self.assertEqual(proc.stdout.splitlines()[0], 'out')
        self.assertEqual(proc.stderr, 'err\n')

    def test_memory_hog_is_oom(self):
        proc, line = self.bounded(MEMORY_HOG, seconds=15)
        self.assertEqual((proc.returncode, line['verdict']), (137, 'oom'))
        self.assertLess(line['elapsed'], 2.5)
        self.assertGreaterEqual(line['peak_mb'], 90)

    def test_oom_kill_of_a_child_ends_the_run(self):
        proc, line = self.bounded(['sh', '-c', '"$@"; sleep 10', 'sh', *MEMORY_HOG], seconds=15)
        self.assertEqual((proc.returncode, line['verdict'], line['rc']), (137, 'oom', 137))
        self.assertLess(line['elapsed'], 2.5)

    def test_command_that_kills_the_measuring_process_is_not_oom(self):
        proc, line = self.bounded(['sh', '-c', 'kill -9 $PPID; sleep 1'])
        self.assertEqual((proc.returncode, line['verdict'], line['rc']), (137, 'failed', 137))

    def test_runs_where_a_scope_takes_no_oom_policy(self):
        # systemd before 253.
        real = shutil.which('systemd-run')
        env = self.stub_systemd_run('case "$*" in *OOMPolicy*) echo "Unknown assignment: OOMPolicy=continue" >&2; exit 1;; esac\n'
                                    f'exec {real} "$@"')
        self.assertEqual(guard('probe', env=env).stdout, 'bounded-run: ok\n')
        _, line = self.bounded(['true'], env=env)
        self.assertEqual(line['verdict'], 'ok')

    def test_no_scope_ends_as_oom_kill(self):
        # GNOME shows the user a notification for each unit that ends with this result.
        seen = self.path('systemctl.out')
        self.stub('systemctl', f'{shutil.which("systemctl")} "$@" | tee -a {seen}')
        env = {**os.environ, 'PATH': f'{self.dir.name}:{os.environ["PATH"]}'}
        for argv, memory in ((MEMORY_HOG, '100M'), (['true'], '4M')):
            _, line = self.bounded(argv, memory=memory, env=env)
            self.assertEqual(line['verdict'], 'oom')
        with open(seen) as fh:
            results = fh.read()
        self.assertIn('success', results)
        self.assertNotIn('oom-kill', results)

    def test_endless_loop_is_timeout(self):
        proc, line = self.bounded(['sh', '-c', 'while :; do :; done'], seconds=1)
        self.assertEqual((proc.returncode, line['verdict']), (124, 'timeout'))
        self.assertLess(line['elapsed'], 3)
        self.assertGreater(line['peak_mb'], 0)

    def test_process_that_ignores_sigterm_is_killed(self):
        proc, line = self.bounded(['sh', '-c', 'trap "" TERM; while :; do sleep 0.1; done'], seconds=1)
        self.assertEqual((proc.returncode, line['verdict']), (124, 'timeout'))
        self.assertLess(line['elapsed'], 1 + 8)
        self.assertGreater(line['peak_mb'], 0)

    def test_child_left_behind_is_gone_after_the_run(self):
        pid_file = self.path('child.pid')
        proc, line = self.bounded(['sh', '-c', f'sleep 15 & echo $! > {pid_file}'])
        self.assertEqual((proc.returncode, line['verdict']), (0, 'ok'))
        with open(pid_file) as fh:
            child = int(fh.read())
        self.assertTrue(wait_until(lambda: not process_runs(child), 1), f'child {child} still runs')

    def test_child_that_ignores_sigterm_does_not_change_the_verdict(self):
        pid_file = self.path('child.pid')
        left_behind = f'(trap "" TERM; sleep 12) & echo $! > {pid_file}'
        for main_rc, verdict in ((1, 'failed'), (0, 'ok')):
            proc, line = self.bounded(['sh', '-c', f'{left_behind}; exit {main_rc}'], seconds=15)
            self.assertEqual((proc.returncode, line['verdict'], line['rc']), (main_rc, verdict, main_rc))
            with open(pid_file) as fh:
                child = int(fh.read())
            self.assertFalse(process_runs(child), f'child {child} still runs')

    def test_argv_reaches_the_command_intact(self):
        argv = ['two words', "it's", '', '$HOME', '--log', '--', 'a"b']
        proc, _ = self.bounded([sys.executable, '-c', 'import json, sys; print(json.dumps(sys.argv[1:]))', *argv])
        self.assertEqual(json.loads(proc.stdout.splitlines()[0]), argv)
        self.assertEqual(self.log_records()[0]['argv'][3:], argv)

    def test_environment_and_cwd_reach_the_command(self):
        cwd = os.path.realpath(self.path('work dir'))
        os.mkdir(cwd)
        proc, _ = self.bounded(['sh', '-c', 'echo "$BOUNDED_RUN_TEST|$PWD"'],
                               env={**os.environ, 'BOUNDED_RUN_TEST': 'from caller'}, cwd=cwd)
        self.assertEqual(proc.stdout.splitlines()[0], f'from caller|{cwd}')

    def test_stdin_reaches_the_command(self):
        proc = guard(*self.run_args(['cat']), input='piped\n')
        self.assertEqual(proc.stdout.splitlines()[0], 'piped')

    def test_verdict_has_its_own_line_after_output_with_no_line_break(self):
        proc, _ = self.bounded(['printf', 'abc'])
        self.assertEqual(proc.stdout.splitlines()[0], 'abc')

    def test_log_has_a_start_and_an_end_record(self):
        self.bounded(['sh', '-c', 'exit 3'], label='mutant 1', seconds=4, memory='120M')
        start, end = self.log_records()
        self.assertEqual({k: start[k] for k in ('event', 'label', 'time_s', 'memory_mb', 'argv')},
                         {'event': 'start', 'label': 'mutant 1', 'time_s': 4, 'memory_mb': 120,
                          'argv': ['sh', '-c', 'exit 3']})
        self.assertEqual({k: end[k] for k in ('event', 'label', 'unit', 'verdict', 'rc')},
                         {'event': 'end', 'label': 'mutant 1', 'unit': start['unit'], 'verdict': 'failed', 'rc': 3})
        self.assertTrue(UNIT_NAME.fullmatch(start['unit']), start['unit'])
        self.assertGreater(end['peak_mb'], 0)
        self.assertEqual(end['limit_mb'], start['memory_mb'])
        self.assertGreaterEqual(end['wall_s'], 0)
        self.assertLessEqual(start['ts'], end['ts'])

    def test_no_unit_stays_loaded_after_a_failed_scope(self):
        self.bounded(['sh', '-c', 'while :; do :; done'], seconds=1)
        unit = self.log_records()[0]['unit']
        loaded = subprocess.run(['systemctl', '--user', 'show', unit, '-p', 'LoadState', '--value'],
                                capture_output=True, text=True).stdout.strip()
        self.assertEqual(loaded, 'not-found')

    def test_memory_forms(self):
        env = self.meminfo(available_mb=400, total_mb=1000)
        for memory, limit_mb in (('auto', 200), ('25%', 250), ('1G', 1024), ('64M', 64)):
            _, line = self.bounded(['true'], memory=memory, env=env)
            self.assertEqual(line['limit_mb'], limit_mb, memory)

    def test_check_names_the_labels_with_no_end_record(self):
        self.bounded(['true'], label='m1')
        with open(self.log, 'a') as fh:
            fh.write(json.dumps({'event': 'start', 'label': 'm2', 'unit': 'bounded-run-1-ab.scope'}) + '\n')
        proc = guard('check', '--log', self.log, '--labels', 'm1,m2,m3')
        self.assertEqual((proc.returncode, json.loads(proc.stdout)), (0, {'missing': ['m2', 'm3']}))

    def test_check_without_a_log_misses_every_label(self):
        proc = guard('check', '--log', self.path('absent.jsonl'), '--labels', 'a,b')
        self.assertEqual((proc.returncode, json.loads(proc.stdout)), (0, {'missing': ['a', 'b']}))

    def test_a_cut_off_log_line_is_skipped(self):
        proc, unit = self.start_in_background(['sleep', '15'])
        proc.send_signal(signal.SIGKILL)
        proc.wait()
        with open(self.log, 'a') as fh:
            fh.write('{"event": "end", "label": "a"}\n[]\n{"event":"st')
        checked = guard('check', '--log', self.log, '--labels', 'a,b')
        self.assertEqual((checked.returncode, json.loads(checked.stdout)), (0, {'missing': ['b']}))
        stopped = guard('stop-all', '--log', self.log)
        self.assertEqual((stopped.returncode, stopped.stdout), (0, 'bounded-run: stopped 1\n'))
        self.assertFalse(is_active(unit))

    def test_stop_all_ends_the_scope_of_a_killed_guard(self):
        proc, unit = self.start_in_background(['sleep', '15'])
        proc.send_signal(signal.SIGKILL)
        proc.wait()
        self.assertTrue(is_active(unit))
        stopped = guard('stop-all', '--log', self.log)
        self.assertEqual((stopped.returncode, stopped.stdout), (0, 'bounded-run: stopped 1\n'))
        self.assertFalse(is_active(unit))
        self.assertEqual(guard('stop-all', '--log', self.log).stdout, 'bounded-run: stopped 0\n')

    def test_stop_all_stops_only_units_of_the_guard(self):
        with open(self.log, 'w') as fh:
            fh.write(json.dumps({'event': 'start', 'label': 'x', 'unit': 'app.slice'}) + '\n')
        self.assertEqual(guard('stop-all', '--log', self.log).stdout, 'bounded-run: stopped 0\n')

    def test_sigterm_to_the_guard_stops_its_scope(self):
        for stop_signal in (signal.SIGTERM, signal.SIGINT):
            if os.path.exists(self.log):
                os.unlink(self.log)
            proc, unit = self.start_in_background(['sleep', '15'])
            proc.send_signal(stop_signal)
            self.assertEqual(proc.wait(timeout=5), 128 + signal.SIGTERM)
            self.assertFalse(is_active(unit))
            self.assertEqual([r['verdict'] for r in self.log_records() if r['event'] == 'end'], ['failed'])

    def test_sigterm_to_the_guard_is_failed_where_the_command_ignores_sigterm(self):
        ready = self.path('ready')
        proc, unit = self.start_in_background(['sh', '-c', f'trap "" TERM; touch {ready}; sleep 12'])
        self.assertTrue(wait_until(lambda: os.path.exists(ready)))
        proc.send_signal(signal.SIGTERM)
        self.assertEqual(proc.wait(timeout=10), 128 + signal.SIGTERM)
        self.assertFalse(is_active(unit))
        end = self.log_records()[-1]
        self.assertEqual((end['verdict'], end['rc']), ('failed', 128 + signal.SIGTERM))

    def test_sigint_to_the_process_group_is_measured(self):
        ready = self.path('ready')
        proc, unit = self.start_in_background(['sh', '-c', f'touch {ready}; exec sleep 12'], start_new_session=True)
        self.assertTrue(wait_until(lambda: os.path.exists(ready)))
        os.killpg(proc.pid, signal.SIGINT)
        self.assertEqual(proc.wait(timeout=5), 128 + signal.SIGTERM)
        self.assertFalse(is_active(unit))
        end = self.log_records()[-1]
        self.assertEqual(end['verdict'], 'failed')
        self.assertGreater(end['peak_mb'], 0)

    def test_limits_formula(self):
        for args, expected in ((('--wall', '2', '--peak-mb', '100', '--share-mb', '4096'), 'time=20 memory_mb=1024\n'),
                               (('--wall', '0.25', '--peak-mb', '1500', '--share-mb', '4096'), 'time=12 memory_mb=3000\n'),
                               (('--wall', '1000', '--peak-mb', '2500', '--share-mb', '4096'), 'time=560 memory_mb=4096\n'),
                               (('--wall', '2', '--peak-mb', '200', '--share-mb', '512'), 'time=20 memory_mb=512\n')):
            proc = guard('limits', *args)
            self.assertEqual((proc.returncode, proc.stdout), (0, expected), args)

    def stub(self, name, body):
        with open(self.path(name), 'w') as fh:
            fh.write(f'#!/bin/sh\n{body}\n')
        os.chmod(self.path(name), 0o755)

    def stub_systemd_run(self, body):
        self.stub('systemd-run', body)
        return {**os.environ, 'PATH': f'{self.dir.name}:{os.environ["PATH"]}'}

    def test_a_run_systemd_never_started_has_no_verdict_and_no_end_record(self):
        env = self.stub_systemd_run('case "$*" in *RuntimeMaxSec*) exit 1;; esac; echo 67108864')
        proc = guard(*self.run_args(['true']), env=env)
        self.assertEqual(proc.returncode, 3)
        self.assertIn('started nothing', proc.stdout)
        self.assertNotIn('verdict=', proc.stdout)
        self.assertEqual([r['event'] for r in self.log_records()], ['start'])

    def test_a_limit_too_small_to_start_the_command_is_oom(self):
        proc, line = self.bounded(['true'], memory='4M')
        self.assertEqual((proc.returncode, line['verdict']), (137, 'oom'))
        self.assertEqual(line['peak_mb'], 4)
        self.assertEqual([r['event'] for r in self.log_records()], ['start', 'end'])

    def test_probe_fails_where_the_scope_has_no_peak_memory(self):
        # Linux before 5.19: the limit is set, but the peak of the scope is not readable.
        real = shutil.which('systemd-run')
        env = self.stub_systemd_run(f'for last; do :; done; exec {real} --user --scope --quiet -p MemoryMax=67108864 -- sh -c "$(echo "$last" | sed s/memory.peak/memory.absent/)"')
        proc = guard('probe', env=env)
        self.assertEqual(proc.returncode, 3, proc.stdout)

    def test_missing_meminfo_exits_3(self):
        env = {**os.environ, 'BOUNDED_RUN_MEMINFO': self.path('no-meminfo')}
        for args in (self.run_args(['true'], memory='25%'), self.run_args(['true'], memory='auto')):
            proc = guard(*args, env=env)
            self.assertEqual((proc.returncode, proc.stderr), (3, ''), args)
            self.assertEqual(len(proc.stdout.splitlines()), 1)
            self.assertIn('systemd user manager', proc.stdout)
        self.assertFalse(os.path.exists(self.log))

    def test_usage_errors_exit_2(self):
        run = ['run', '--log', self.log, '--label', 'x', '--time', '5', '--memory', '100M']
        for args in ([], ['bogus'], run, [*run, '--'], [*run[:-1], '100X', '--', 'true'], [*run[:-1], '0M', '--', 'true'],
                     [*run[:-3], '0', '--memory', '100M', '--', 'true'], run[:3] + ['--', 'true'],
                     [*run[:3], '--label', 'a,b', *run[5:], '--', 'true'],
                     [*run[:3], '--label', 'a\nverdict=ok', *run[5:], '--', 'true'], ['limits', '--wall', '2', '--peak-mb', '1'], ['check', '--log', self.log],
                     ['stop-all'], ['run', '--log', self.path('no-dir/runs.jsonl'), *run[3:], '--', 'true']):
            proc = guard(*args)
            self.assertEqual(proc.returncode, 2, args)
            self.assertIn('bounded-run: ', proc.stderr)
        self.assertFalse(os.path.exists(self.log))

    def test_nothing_runs_where_the_probe_fails(self):
        stub_dir, marker = self.path('bin'), self.path('ran')
        os.mkdir(stub_dir)
        run = self.run_args(['sh', '-c', f'touch {marker}'])
        for stub in (None, '#!/bin/sh\necho "Failed to connect to user scope bus" >&2\nexit 1\n',
                     '#!/bin/sh\necho max\n'):
            if stub:
                with open(os.path.join(stub_dir, 'systemd-run'), 'w') as fh:
                    fh.write(stub)
                os.chmod(os.path.join(stub_dir, 'systemd-run'), stat.S_IRWXU)
            for args in (['probe'], run):
                proc = guard(*args, env={**os.environ, 'PATH': stub_dir})
                self.assertEqual(proc.returncode, 3, stub)
                self.assertEqual(len(proc.stdout.splitlines()), 1)
                self.assertIn('systemd user manager', proc.stdout)
        self.assertFalse(os.path.exists(marker))
        self.assertFalse(os.path.exists(self.log))


if __name__ == '__main__':
    unittest.main()
