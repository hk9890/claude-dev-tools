#!/usr/bin/env python3
"""Check a Go project against the mechanical rules of the go-dev standard.

usage: go-audit.py [--json] <project-dir>

references/standard.md holds every rule id, its severity and its reason; this script
checks the rules that a file read can decide, and leaves the judgment rules to the agent.
Prints one line per rule, `<id>\t<severity>\t<status>\t<evidence>` (status pass, fail,
skip or n-a), or with --json an array of {id, severity, status, evidence}.
Reads only: it writes no file, runs no build and uses no network. YAML files are read
through mikefarah's `yq`; without it, or with another yq, the YAML rules report skip.
Exit 0 when it ran, 2 on bad usage or a directory with no go.mod.
"""
import sys

if sys.version_info < (3, 11):
    sys.stderr.write('go-audit.py needs Python 3.11 or later (tomllib)\n')
    sys.exit(2)

import json
import os
import re
import shutil
import subprocess
import tomllib
from pathlib import Path

GO_TOOLS = {
    'go:gotest.tools/gotestsum': 'gotestsum',
    'go:golang.org/x/tools/cmd/goimports': 'goimports',
    'go:github.com/golangci/golangci-lint/v2/cmd/golangci-lint': 'golangci-lint v2',
    'go:golang.org/x/vuln/cmd/govulncheck': 'govulncheck',
}
REQUIRED_TASKS = ['build', 'fmt', 'fmt:check', 'vet', 'lint', 'tidy:check', 'vuln', 'test', 'quality']
QUALITY_PARTS = ['fmt:check', 'vet', 'lint', 'tidy:check', 'build', 'test']
BASE_LINTERS = {'staticcheck', 'errcheck', 'ineffassign', 'unused', 'govet'}
TIER_TAGS = ('integration', 'live')
DEPGUARD_FILE_PREFIXES = ('${base-path}', '!${base-path}', '$all', '$test', '!$test')
EXACT_VERSION = re.compile(r'^v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$')
# Build constraint words that select a platform or toolchain, not a test tier.
PLATFORM_TAGS = {
    'aix', 'android', 'darwin', 'dragonfly', 'freebsd', 'hurd', 'illumos', 'ios', 'js', 'linux',
    'nacl', 'netbsd', 'openbsd', 'plan9', 'solaris', 'wasip1', 'windows', 'zos', 'unix',
    '386', 'amd64', 'amd64p32', 'arm', 'arm64', 'arm64be', 'armbe', 'loong64', 'mips', 'mipsle',
    'mips64', 'mips64le', 'mips64p32', 'mips64p32le', 'ppc', 'ppc64', 'ppc64le', 'riscv',
    'riscv64', 's390', 's390x', 'sparc', 'sparc64', 'wasm', 'cgo', 'gc', 'gccgo', 'ignore',
    'race', 'msan', 'asan', 'purego', 'netgo', 'osusergo',
}
MISE_FILES = ('.mise.toml', 'mise.toml', '.config/mise.toml', '.config/mise/config.toml',
              'mise/config.toml', '.mise/config.toml')
# A task that a run line starts: `mise run [flags] <task>`, `mise r <task>` or `mise <task>`.
MISE_CALL = re.compile(r'mise\s+(?:run\s+|r\s+)?(?:-[\w-]+(?:=\S+)?\s+)*([A-Za-z0-9_:.][A-Za-z0-9_:.-]*)')
SKIP_DIRS = {'vendor', 'testdata', 'node_modules'}
YQ_MISSING = 'yq not on PATH'


class NoYq(Exception):
    pass


class BrokenYaml(Exception):
    pass


class Project:
    def __init__(self, root: Path):
        self.root = root
        self.module, self.go_line, self.toolchain_line = self._read_go_mod()
        self.mise_path = next((root / f for f in MISE_FILES if (root / f).is_file()), None)
        self.mise, self.mise_error = self._read_mise()
        self.tasks = self.mise.get('tasks', {}) if isinstance(self.mise.get('tasks'), dict) else {}
        self.goreleaser_path = next(
            (p for p in (root / '.goreleaser.yaml', root / '.goreleaser.yml') if p.is_file()), None)
        self.golangci_path = next(
            (p for p in (root / '.golangci.yml', root / '.golangci.yaml') if p.is_file()), None)
        self.yq, self.yq_missing = self._find_yq()
        self.invalid_workflows: list[str] = []
        self.go_files = list(self._walk_go_files())
        self.packages = self._packages()

    # ---- readers ---------------------------------------------------------------------

    def rel(self, path: Path) -> str:
        return str(path.relative_to(self.root))

    def _read_go_mod(self):
        text = (self.root / 'go.mod').read_text(errors='replace')
        module = re.search(r'^module\s+(\S+)', text, re.M)
        go_line = None
        toolchain_line = None
        for n, line in enumerate(text.splitlines(), 1):
            if re.match(r'^go\s+\S+', line):
                go_line = (n, line.split()[1])
            if re.match(r'^toolchain\s+\S+', line):
                toolchain_line = (n, line.split()[1])
        return (module.group(1) if module else ''), go_line, toolchain_line

    @staticmethod
    def _find_yq():
        """(path, None) for mikefarah's yq; (None, why) where yq is missing or another one."""
        path = shutil.which('yq')
        if not path:
            return None, YQ_MISSING
        proc = subprocess.run([path, '--version'], capture_output=True, text=True)
        version = (proc.stdout + proc.stderr).strip()
        if 'mikefarah' not in version:
            return None, f'{path} is not mikefarah/yq ({version.splitlines()[0] if version else "no version"})'
        return path, None

    def _read_mise(self):
        if self.mise_path is None:
            return {}, 'no .mise.toml'
        try:
            return tomllib.loads(self.mise_path.read_text()), None
        except tomllib.TOMLDecodeError as e:
            return {}, f'{self.rel(self.mise_path)}: cannot parse: {e}'

    def yaml(self, path: Path):
        """The parsed YAML file; raises NoYq where yq is missing, BrokenYaml where it cannot parse it."""
        if not self.yq:
            raise NoYq(self.yq_missing)
        proc = subprocess.run([self.yq, '-p', 'yaml', '-o', 'json', '.', str(path)],
                              capture_output=True, text=True)
        if proc.returncode != 0:
            raise BrokenYaml(f'{self.rel(path)}: yq cannot parse it: {proc.stderr.strip()}')
        data = json.loads(proc.stdout or 'null')
        if data is not None and not isinstance(data, dict):
            raise BrokenYaml(f'{self.rel(path)}: top level is not a mapping')
        return data

    def workflows(self):
        """[(path, parsed)] for every workflow file that parses; the others go to invalid_workflows.
        Raises NoYq as yaml() does."""
        self.invalid_workflows = []
        wf_dir = self.root / '.github' / 'workflows'
        if not wf_dir.is_dir():
            return []
        found = []
        for path in sorted(p for p in wf_dir.iterdir() if p.suffix in ('.yml', '.yaml')):
            try:
                found.append((path, self.yaml(path) or {}))
            except BrokenYaml as e:
                self.invalid_workflows.append(str(e))
        return found

    def line_of(self, path: Path, pattern: str) -> str:
        """`path:N` of the first line matching pattern, else `path`."""
        try:
            for n, line in enumerate(path.read_text(errors='replace').splitlines(), 1):
                if re.search(pattern, line):
                    return f'{self.rel(path)}:{n}'
        except OSError:
            pass
        return self.rel(path)

    def task_ref(self, name: str) -> str:
        if self.mise_path is None:
            return '.mise.toml'
        quoted = re.escape(name) if re.fullmatch(r'[A-Za-z0-9_-]+', name) else '"' + re.escape(name) + '"'
        return self.line_of(self.mise_path, r'^\[tasks\.' + quoted + r'\]')

    def files_named(self, pattern: str):
        """The files under root whose name matches the glob, without git-ignored and hidden
        directories, vendor, testdata and node_modules."""
        proc = subprocess.run(['git', '-C', str(self.root), 'ls-files', '-co', '--exclude-standard', '-z'],
                              capture_output=True, text=True) if shutil.which('git') else None
        if proc and proc.returncode == 0:
            paths = [self.root / f for f in proc.stdout.split('\0') if f]
        else:
            paths = [Path(d) / f for d, _, names in os.walk(self.root) for f in names]
        for path in paths:
            parts = path.relative_to(self.root).parts
            if any(d in SKIP_DIRS or d.startswith(('.', '_')) for d in parts[:-1]):
                continue
            if path.match(pattern) and path.is_file():
                yield path

    def _walk_go_files(self):
        """The .go files of this module: none under a directory with its own go.mod."""
        nested = [d.parent for d in self.files_named('go.mod') if d.parent != self.root]
        for f in self.files_named('*.go'):
            if not any(n in f.parents for n in nested):
                yield f

    def _packages(self):
        """{import path: set of first-party import paths its non-test files import}."""
        pkgs = {}
        for f in self.go_files:
            rel_dir = f.parent.relative_to(self.root).as_posix()
            path = self.module if rel_dir == '.' else f'{self.module}/{rel_dir}'
            imports = pkgs.setdefault(path, set())
            if not f.name.endswith('_test.go'):
                imports.update(i for i in go_imports(f)
                               if i == self.module or i.startswith(self.module + '/'))
        return pkgs

    # ---- task helpers ----------------------------------------------------------------

    def task_run(self, name: str) -> str:
        task = self.tasks.get(name)
        if not isinstance(task, dict):
            return task if isinstance(task, str) else ''
        run = task.get('run', '')
        if isinstance(run, list):
            run = '\n'.join(r for r in run if isinstance(r, str))
        return run if isinstance(run, str) else ''

    def task_depends(self, name: str):
        task = self.tasks.get(name)
        deps = task.get('depends', []) if isinstance(task, dict) else []
        deps = [deps] if isinstance(deps, str) else deps
        called = MISE_CALL.findall(self.task_run(name))
        return [d.split()[0] for d in deps if isinstance(d, str)] + called

    def closure(self, name: str):
        seen = []
        stack = [name]
        while stack:
            t = stack.pop()
            if t in seen or t not in self.tasks:
                continue
            seen.append(t)
            stack.extend(self.task_depends(t))
        return seen


def go_imports(path: Path):
    text = path.read_text(errors='replace')
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    text = re.sub(r'//[^\n]*', '', text)
    found = re.findall(r'^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"', text, re.M)
    for block in re.findall(r'^\s*import\s*\((.*?)\)', text, re.M | re.S):
        found += re.findall(r'"([^"]+)"', block)
    return found


def build_tags(path: Path):
    """The tag words of a file's //go:build line that no negation covers, without platform
    and toolchain words."""
    for line in path.read_text(errors='replace').splitlines():
        if line.startswith('package '):
            return set()
        if line.startswith('//go:build '):
            return {w for w in positive_words(line[len('//go:build '):])
                    if w not in PLATFORM_TAGS and not w.startswith('goexperiment.')
                    and not re.fullmatch(r'go1\.\d+', w)}
    return set()


def positive_words(expr: str):
    """The words of a build constraint under an even number of `!`, counting the `!` before
    each enclosing parenthesized group."""
    groups = [False]
    negated = False
    for token in re.findall(r'!|\(|\)|[A-Za-z0-9_.]+', expr):
        if token == '!':
            negated = not negated
        elif token == '(':
            groups.append(groups[-1] != negated)
            negated = False
        elif token == ')':
            if len(groups) > 1:
                groups.pop()
        else:
            if groups[-1] == negated:
                yield token
            negated = False


def version_of(value):
    if isinstance(value, dict):
        value = value.get('version')
    if isinstance(value, list):
        value = value[0] if value else None
    return value if isinstance(value, str) else None


def as_list(value):
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def events(workflow):
    on = workflow.get('on', workflow.get(True))
    if isinstance(on, str):
        return {on}
    if isinstance(on, list):
        return set(on)
    return set(on) if isinstance(on, dict) else set()


def steps(workflow):
    for job in (workflow.get('jobs') or {}).values():
        for step in (job or {}).get('steps') or []:
            if isinstance(step, dict):
                yield step


def has_write(permissions) -> bool:
    if permissions == 'write-all':
        return True
    return isinstance(permissions, dict) and 'write' in permissions.values()


# ---- rules -------------------------------------------------------------------------------
# Each rule returns (status, evidence). A YAML rule raises NoYq, which check() turns into skip,
# or BrokenYaml, which it turns into fail. A workflow rule judges the workflow files that parse,
# and check() names the others in its evidence.

def r_mise_tools(p: Project):
    if p.mise_error:
        return 'fail', p.mise_error
    tools = p.mise.get('tools', {}) or {}
    problems = []
    go_work = p.root / 'go.work'
    work_toolchain = go_work.is_file() and re.search(r'^toolchain\s', go_work.read_text(), re.M)
    wanted = dict(GO_TOOLS)
    if not work_toolchain:
        wanted = {'go': 'go', **wanted}
    if p.goreleaser_path:
        key = next((k for k in tools if k == 'goreleaser' or k.endswith('/goreleaser')), 'goreleaser')
        wanted[key] = 'goreleaser'
    for key, label in wanted.items():
        if key not in tools:
            problems.append(f'{label} not pinned ({key})')
            continue
        version = version_of(tools[key])
        if not version or not EXACT_VERSION.match(version):
            problems.append(f'{label} = {version!r} is not an exact version')
    if problems:
        return 'fail', p.line_of(p.mise_path, r'^\[tools\]') + ': ' + '; '.join(problems)
    return 'pass', f'{p.rel(p.mise_path)} [tools] pins ' + ', '.join(wanted.values())


def r_mise_cgo(p: Project):
    if p.mise_error:
        return 'fail', p.mise_error
    problems = []
    env = p.mise.get('env', {}) or {}
    if str(env.get('CGO_ENABLED')) != '0':
        problems.append(f'[env] CGO_ENABLED is {env.get("CGO_ENABLED")!r}, not "0"')
    for name in p.tasks:
        if '-race' in p.task_run(name):
            task_env = p.tasks[name].get('env', {}) if isinstance(p.tasks[name], dict) else {}
            if str((task_env or {}).get('CGO_ENABLED')) != '1':
                problems.append(f'{p.task_ref(name)}: runs -race without env CGO_ENABLED = "1"')
    if problems:
        return 'fail', '; '.join(problems)
    return 'pass', f'{p.rel(p.mise_path)}: CGO_ENABLED 0, 1 in each -race task'


def r_mod_no_toolchain(p: Project):
    problems = []
    if p.toolchain_line:
        problems.append(f'go.mod:{p.toolchain_line[0]}: toolchain {p.toolchain_line[1]}')
    mise_go = version_of((p.mise.get('tools', {}) or {}).get('go'))
    if p.go_line and mise_go:
        mod_minor = '.'.join(p.go_line[1].split('.')[:2])
        mise_minor = '.'.join(mise_go.lstrip('v').split('.')[:2])
        if mod_minor != mise_minor:
            problems.append(f'go.mod:{p.go_line[0]}: go {p.go_line[1]} is not the mise go minor {mise_minor}')
    elif not p.go_line:
        problems.append('go.mod: no go line')
    if problems:
        return 'fail', '; '.join(problems)
    return 'pass', f'go.mod:{p.go_line[0]}: go {p.go_line[1]}, no toolchain line'


def r_tasks(p: Project):
    if p.mise_error:
        return 'fail', p.mise_error
    missing = [t for t in REQUIRED_TASKS if t not in p.tasks]
    if missing:
        return 'fail', f'{p.rel(p.mise_path)}: missing tasks ' + ', '.join(missing)
    return 'pass', f'{p.rel(p.mise_path)}: ' + ', '.join(REQUIRED_TASKS)


def tier_files(p: Project):
    return {f: build_tags(f) for f in p.go_files if f.name.endswith('_test.go')}


def r_quality_full(p: Project):
    tiers = sorted({t for tags in tier_files(p).values() for t in tags})
    if not tiers:
        return 'n-a', 'no test file carries a build tag'
    if 'quality:full' not in p.tasks:
        return 'fail', f'{p.rel(p.mise_path) if p.mise_path else ".mise.toml"}: tagged tiers ' \
                       f'{", ".join(tiers)} but no quality:full task'
    return 'pass', p.task_ref('quality:full')


def r_quality_gate(p: Project):
    if 'quality' not in p.tasks:
        return 'fail', 'no quality task'
    reached = p.closure('quality')
    missing = [t for t in QUALITY_PARTS if t not in reached]
    if missing:
        return 'fail', f'{p.task_ref("quality")}: does not reach ' + ', '.join(missing)
    return 'pass', f'{p.task_ref("quality")}: reaches ' + ', '.join(QUALITY_PARTS)


def r_fmt(p: Project):
    problems = []
    run = p.task_run('fmt:check')
    if not run:
        problems.append('no fmt:check task')
    else:
        if 'goimports' not in run:
            problems.append('fmt:check does not run goimports')
        if not re.search(r'-local[ =]' + re.escape(p.module) + r'(\s|$|,)', run):
            problems.append(f'fmt:check lacks -local {p.module}')
        if not re.search(r'(^|\s)-l(\s|$)', run):
            problems.append('fmt:check lacks -l')
        commands = [line for line in run.splitlines() if not line.lstrip().startswith('#')]
        if not any('goimports' in line and '2>&1' in line for line in commands):
            problems.append('fmt:check does not fold stderr (2>&1)')
        if not re.search(r'exit 1|test -z|\[\[? -z', run):
            problems.append('fmt:check does not fail on output')
    if p.golangci_path and re.search(r'^formatters\s*:', p.golangci_path.read_text(), re.M):
        problems.append(p.line_of(p.golangci_path, r'^formatters\s*:') + ': formatters section')
    if problems:
        where = p.task_ref('fmt:check') if run else (p.rel(p.mise_path) if p.mise_path else '.mise.toml')
        return 'fail', f'{where}: ' + '; '.join(problems)
    return 'pass', p.task_ref('fmt:check')


def r_tidy_check(p: Project):
    if 'go mod tidy -diff' in p.task_run('tidy:check'):
        return 'pass', p.task_ref('tidy:check')
    return 'fail', ('tidy:check does not run go mod tidy -diff' if 'tidy:check' in p.tasks
                    else 'no tidy:check task')


def golangci(p: Project):
    if not p.golangci_path:
        return None
    return p.yaml(p.golangci_path) or {}


def r_lint_base(p: Project):
    cfg = golangci(p)
    if cfg is None:
        return 'fail', 'no .golangci.yml'
    problems = []
    if str(cfg.get('version')) != '2':
        problems.append(f'version is {cfg.get("version")!r}, not "2"')
    linters = cfg.get('linters') or {}
    if linters.get('default') != 'none':
        problems.append(f'linters.default is {linters.get("default")!r}, not none')
    missing = BASE_LINTERS - set(linters.get('enable') or [])
    if missing:
        problems.append('linters.enable lacks ' + ', '.join(sorted(missing)))
    if (cfg.get('run') or {}).get('tests') is False:
        problems.append('run.tests is false')
    if problems:
        return 'fail', f'{p.rel(p.golangci_path)}: ' + '; '.join(problems)
    return 'pass', f'{p.rel(p.golangci_path)}: v2, default none, base linters enabled'


def r_lint_timeout(p: Project):
    cfg = golangci(p)
    if cfg is None:
        return 'fail', 'no .golangci.yml'
    timeout = (cfg.get('run') or {}).get('timeout')
    if timeout != '5m':
        return 'fail', f'{p.rel(p.golangci_path)}: run.timeout is {timeout!r}, not 5m'
    return 'pass', p.line_of(p.golangci_path, r'^\s+timeout\s*:')


def r_lint_tags(p: Project):
    tagged = {}
    for f in p.go_files:
        if f.name.endswith('_test.go'):
            for tag in build_tags(f):
                tagged.setdefault(tag, p.rel(f))
    if not tagged:
        return 'pass', 'no test file carries a build tag'
    cfg = golangci(p)
    problems = []
    if cfg is None:
        problems.append('no .golangci.yml')
    else:
        have = set(as_list((cfg.get('run') or {}).get('build-tags')))
        missing = sorted(set(tagged) - have)
        if missing:
            problems.append(f'{p.rel(p.golangci_path)}: run.build-tags lacks ' +
                            ', '.join(f'{t} ({tagged[t]})' for t in missing))
    vet = p.task_run('vet')
    unvetted = sorted(t for t in tagged if not re.search(r'-tags[= ]\S*\b' + re.escape(t) + r'\b', vet))
    if unvetted:
        problems.append(f'{p.task_ref("vet")}: vet does not pass -tags for ' + ', '.join(unvetted))
    if problems:
        return 'fail', '; '.join(problems)
    return 'pass', 'build-tags and vet cover ' + ', '.join(sorted(tagged))


def r_depguard(p: Project):
    edges = sorted((src, dst) for src, dsts in p.packages.items() for dst in dsts if dst != src)
    if not edges:
        return 'n-a', 'no first-party package imports another'
    cfg = golangci(p)
    if cfg is None:
        return 'fail', f'{edges[0][0]} imports {edges[0][1]} but there is no .golangci.yml'
    linters = cfg.get('linters') or {}
    where = p.rel(p.golangci_path)
    if 'depguard' not in (linters.get('enable') or []):
        return 'fail', f'{where}: depguard is not enabled ({len(edges)} first-party imports)'
    rules = ((linters.get('settings') or {}).get('depguard') or {}).get('rules') or {}
    if not rules:
        return 'fail', f'{where}: depguard has no rules'
    problems = []
    for rule_name, rule in rules.items():
        rule = rule or {}
        for entry in as_list(rule.get('files')):
            if not str(entry).startswith(DEPGUARD_FILE_PREFIXES):
                problems.append(f'rule {rule_name}: files entry {entry!r} does not start with '
                                '${base-path}, $all or $test')
        deny = rule.get('deny') or []
        if isinstance(deny, dict):
            deny = [{'pkg': k, 'desc': v} for k, v in deny.items()]
        for item in deny:
            pkg = str(item.get('pkg', ''))
            if not str(item.get('desc') or '').strip():
                problems.append(f'rule {rule_name}: deny {pkg} has no desc')
            if pkg.endswith(('$', '/')):
                continue
            siblings = [q for q in p.packages
                        if q != pkg and q.startswith(pkg) and q[len(pkg)] != '/']
            if siblings:
                problems.append(f'rule {rule_name}: deny {pkg} also matches {siblings[0]}; '
                                'end it with $ for one exact package')
    if problems:
        return 'fail', f'{where}: ' + '; '.join(problems)
    return 'pass', f'{where}: depguard rules ' + ', '.join(rules)


def r_test_tiers(p: Project):
    files = {f: tags for f, tags in tier_files(p).items() if tags}
    if not files:
        return 'n-a', 'no test file carries a build tag'
    problems = []
    for f, tags in sorted(files.items()):
        for tag in sorted(tags):
            if tag not in TIER_TAGS:
                problems.append(f'{p.rel(f)}: tag {tag} is not integration or live')
            elif not f.name.endswith(f'{tag}_test.go'):
                problems.append(f'{p.rel(f)}: //go:build {tag} but the name does not end {tag}_test.go')
    if problems:
        return 'fail', '; '.join(problems)
    return 'pass', f'{len(files)} tagged test files, each named for its tier'


def r_test_race(p: Project):
    if 'quality' not in p.tasks:
        return 'fail', 'no quality task'
    test_tasks = [t for t in p.closure('quality')
                  if (t == 'test' or t.startswith('test:')) and p.task_run(t)]
    if not test_tasks:
        return 'fail', f'{p.task_ref("quality")}: runs no test task'
    missing = [t for t in test_tasks if '-race' not in p.task_run(t)]
    if missing:
        return 'fail', '; '.join(f'{p.task_ref(t)}: no -race' for t in missing)
    return 'pass', 'quality runs ' + ', '.join(test_tasks) + ' with -race'


def r_coverage(p: Project):
    if 'test:coverage:summary' in p.tasks:
        return 'pass', p.task_ref('test:coverage:summary')
    return 'fail', 'no test:coverage:summary task'


def r_vuln(p: Project):
    problems = []
    if not re.search(r'govulncheck\s+\./\.\.\.', p.task_run('vuln')):
        problems.append('the vuln task does not run govulncheck ./...')
    if 'vuln' in p.closure('quality'):
        problems.append(f'{p.task_ref("quality")}: quality reaches vuln')
    scheduled = [(path, wf) for path, wf in p.workflows()
                 if 'schedule' in events(wf)
                 and any('mise run vuln' in str(s.get('run', '')) for s in steps(wf))]
    if not scheduled:
        problems.append('no workflow runs mise run vuln on schedule')
    elif all(any('mise run quality' in str(s.get('run', '')) for s in steps(wf)) for _, wf in scheduled):
        problems.append(f'{p.rel(scheduled[0][0])}: vuln runs in the quality workflow, not a separate one')
    if problems:
        return 'fail', '; '.join(problems)
    return 'pass', f'{p.rel(scheduled[0][0])}: scheduled mise run vuln'


def r_ci(p: Project):
    candidates = [(path, wf) for path, wf in p.workflows() if 'pull_request' in events(wf)
                  and any('mise run quality' in str(s.get('run', '')) for s in steps(wf))]
    if not candidates:
        return 'fail', 'no workflow on pull_request runs mise run quality'
    path, wf = candidates[0]
    problems = []
    if not any(str(s.get('uses', '')).startswith('jdx/mise-action') for s in steps(wf)):
        problems.append('does not use jdx/mise-action')
    for s in steps(wf):
        run = str(s.get('run', ''))
        if re.search(r'\bgo (test|vet)\b|golangci-lint', run) or 'golangci-lint-action' in str(s.get('uses', '')):
            label = s.get('name') or (run.splitlines()[0] if run else s.get('uses'))
            problems.append(f'step {label!r} re-spells a gate outside mise run')
    if problems:
        return 'fail', f'{p.rel(path)}: ' + '; '.join(problems)
    return 'pass', f'{p.rel(path)}: mise-action, mise run quality'


def x_targets(text: str):
    assigned = dict(re.findall(r'^\s*([A-Za-z_]\w*)=([^\s$`"\']+)\s*$', text, re.M))
    for name, value in assigned.items():
        text = re.sub(r'\$\{?' + name + r'\b\}?', value, text)
    return set(re.findall(r'-X\s+([^=\s"\']+)=', text))


def r_build_stamp(p: Project):
    if not p.goreleaser_path:
        return 'n-a', 'no .goreleaser.yaml'
    cfg = p.yaml(p.goreleaser_path) or {}
    release = set()
    for build in as_list(cfg.get('builds')):
        ldflags = ' '.join(str(x) for x in as_list((build or {}).get('ldflags')))
        release |= x_targets(re.sub(r'\{\{\s*\.ModulePath\s*\}\}', p.module, ldflags))
    local = x_targets(p.task_run('build'))
    problems = []
    if local != release:
        problems.append(f'build task sets {sorted(local)}, goreleaser sets {sorted(release)}')
    for field in ('Version', 'Commit', 'Date'):
        if not any(t.endswith('.' + field) for t in local | release):
            problems.append(f'no -X target for {field}')
    if problems:
        return 'fail', f'{p.task_ref("build")}: ' + '; '.join(problems)
    return 'pass', f'{p.task_ref("build")} and {p.rel(p.goreleaser_path)} set ' + ', '.join(sorted(local))


def r_goreleaser(p: Project):
    if not p.goreleaser_path:
        return 'n-a', 'no .goreleaser.yaml'
    cfg = p.yaml(p.goreleaser_path) or {}
    problems = []
    if str(cfg.get('version')) != '2':
        problems.append(f'version is {cfg.get("version")!r}, not 2')
    builds = as_list(cfg.get('builds'))
    if not builds:
        problems.append('no builds')
    for build in builds:
        build = build or {}
        bid = build.get('id', build.get('binary', '?'))
        if 'CGO_ENABLED=0' not in as_list(build.get('env')):
            problems.append(f'build {bid}: env lacks CGO_ENABLED=0')
        if '-trimpath' not in as_list(build.get('flags')):
            problems.append(f'build {bid}: flags lack -trimpath')
        ldflags = ' '.join(str(x) for x in as_list(build.get('ldflags'))).split()
        if '-s' not in ldflags or '-w' not in ldflags:
            problems.append(f'build {bid}: ldflags lack -s -w')
    signs = [s for s in as_list(cfg.get('signs')) if (s or {}).get('cmd') == 'cosign']
    if not any(any('--bundle' in str(a) for a in as_list(s.get('args'))) for s in signs):
        problems.append('no cosign sign with --bundle')
    if not as_list(cfg.get('sboms')):
        problems.append('no sboms')
    if problems:
        return 'fail', f'{p.rel(p.goreleaser_path)}: ' + '; '.join(problems)
    return 'pass', f'{p.rel(p.goreleaser_path)}: v2, cgo off, trimpath, -s -w, cosign bundle, sboms'


def r_release_check(p: Project):
    if not p.goreleaser_path:
        return 'n-a', 'no .goreleaser.yaml'
    check = re.compile(r'goreleaser\s+(check|release\s+[^\n]*--snapshot)')
    for path, wf in p.workflows():
        if 'pull_request' not in events(wf):
            continue
        for s in steps(wf):
            run = str(s.get('run', ''))
            runs = [run] + [p.task_run(t) for name in MISE_CALL.findall(run)
                            for t in p.closure(name)]
            if 'goreleaser/goreleaser-action' in str(s.get('uses', '')):
                runs.append('goreleaser ' + str((s.get('with') or {}).get('args', '')))
            if any(check.search(r) for r in runs):
                return 'pass', f'{p.rel(path)}: runs goreleaser check or a snapshot'
    return 'fail', 'no pull_request workflow runs goreleaser check or goreleaser release --snapshot'


PUBLISH = re.compile(r'goreleaser\s+release(?![^\n]*--snapshot)')


def publishes(job) -> bool:
    """Whether a job runs `goreleaser release` without --snapshot."""
    for step in (job or {}).get('steps') or []:
        if not isinstance(step, dict):
            continue
        if PUBLISH.search(str(step.get('run', ''))):
            return True
        if 'goreleaser/goreleaser-action' in str(step.get('uses', '')):
            args = str((step.get('with') or {}).get('args', ''))
            if args.startswith('release') and '--snapshot' not in args:
                return True
    return False


def release_workflow(p: Project):
    """The workflow that publishes a release; else the one named release.yml or release.yaml."""
    found = p.workflows()
    for path, wf in found:
        if any(publishes(job) for job in (wf.get('jobs') or {}).values()):
            return path, wf, path.read_text(errors='replace')
    for path, wf in found:
        if path.stem == 'release':
            return path, wf, path.read_text(errors='replace')
    return None


def r_release_workflow(p: Project):
    found = release_workflow(p)
    if any(e.startswith(('.github/workflows/release.yml:', '.github/workflows/release.yaml:'))
           for e in p.invalid_workflows):
        return 'fail', 'the release workflow file does not parse'
    if not found:
        if p.goreleaser_path:
            return 'fail', '.goreleaser.yaml exists but no release workflow does'
        return 'n-a', 'no release workflow and no .goreleaser.yaml'
    path, wf, text = found
    problems = []
    if 'workflow_dispatch' not in events(wf):
        problems.append('not on workflow_dispatch')
    if not re.search(r"""(GITHUB_REF_TYPE|github\.ref_type)\s*(\}\})?\}?["']?\s*!?=+\s*["']?tag\b""", text):
        problems.append('no guard that the ref is a tag')
    jobs = wf.get('jobs') or {}
    gated = False
    for job in jobs.values():
        job = job or {}
        if not (publishes(job) or has_write(job.get('permissions'))):
            continue
        for need in as_list(job.get('needs')):
            gate = jobs.get(need) or {}
            perms = gate['permissions'] if 'permissions' in gate else wf.get('permissions')
            if perms is not None and not has_write(perms):
                gated = True
    if not gated:
        problems.append('no gate job with read-only permissions before the job that publishes')
    if problems:
        return 'fail', f'{p.rel(path)}: ' + '; '.join(problems)
    return 'pass', f'{p.rel(path)}: dispatch, tag guard, read-only gate job'


def r_licenses(p: Project):
    if not p.goreleaser_path:
        return 'n-a', 'no .goreleaser.yaml'
    cfg = p.yaml(p.goreleaser_path) or {}
    hooks = ' '.join(str(h) for h in as_list((cfg.get('before') or {}).get('hooks')))
    files = ' '.join(str(f) for a in as_list(cfg.get('archives')) for f in as_list((a or {}).get('files')))
    if 'licenses' in hooks or 'THIRD_PARTY' in files.upper():
        return 'pass', f'{p.rel(p.goreleaser_path)}: bundles third-party licences'
    return 'fail', f'{p.rel(p.goreleaser_path)}: no go-licenses before-hook and no third-party licence file in the archives'


def r_dependabot(p: Project):
    path = next((q for q in (p.root / '.github' / 'dependabot.yml', p.root / '.github' / 'dependabot.yaml')
                 if q.is_file()), None)
    if not path:
        return 'fail', 'no .github/dependabot.yml'
    cfg = p.yaml(path) or {}
    covered = set()
    for update in as_list(cfg.get('updates')):
        update = update or {}
        if update.get('package-ecosystem') == 'gomod':
            for d in as_list(update.get('directory')) + as_list(update.get('directories')):
                covered.add('/' + str(d).strip('/'))
    mod_dirs = set()
    for mod in p.files_named('go.mod'):
        rel = mod.parent.relative_to(p.root).as_posix()
        mod_dirs.add('/' if rel == '.' else '/' + rel)
    missing = sorted(d for d in mod_dirs if d not in covered and '/**' not in covered)
    if missing:
        return 'fail', f'{p.rel(path)}: no gomod entry for ' + ', '.join(missing)
    return 'pass', f'{p.rel(path)}: gomod for ' + ', '.join(sorted(mod_dirs))


def r_gitignore(p: Project):
    path = p.root / '.gitignore'
    if not path.is_file():
        return 'fail', 'no .gitignore'
    lines = {line.strip() for line in path.read_text(errors='replace').splitlines()}
    wanted = {
        '/bin/': {'/bin/', '/bin', 'bin/', 'bin'},
        '/dist/': {'/dist/', '/dist', 'dist/', 'dist'},
        'coverage.out': {'coverage.out', '/coverage.out', '*.out'},
        '*.test': {'*.test'},
    }
    missing = [name for name, forms in wanted.items() if not lines & forms]
    if missing:
        return 'fail', '.gitignore lacks ' + ', '.join(missing)
    return 'pass', '.gitignore covers ' + ', '.join(wanted)


RULES = [
    ('go-mise-tools', 'must', r_mise_tools),
    ('go-mise-cgo', 'must', r_mise_cgo),
    ('go-mod-no-toolchain', 'should', r_mod_no_toolchain),
    ('go-tasks', 'must', r_tasks),
    ('go-quality-full', 'should', r_quality_full),
    ('go-quality-gate', 'must', r_quality_gate),
    ('go-fmt', 'must', r_fmt),
    ('go-tidy-check', 'should', r_tidy_check),
    ('go-lint-base', 'must', r_lint_base),
    ('go-lint-timeout', 'should', r_lint_timeout),
    ('go-lint-tags', 'must', r_lint_tags),
    ('go-depguard', 'must', r_depguard),
    ('go-test-tiers', 'should', r_test_tiers),
    ('go-test-race', 'must', r_test_race),
    ('go-coverage', 'may', r_coverage),
    ('go-vuln', 'must', r_vuln),
    ('go-ci', 'should', r_ci),
    ('go-build-stamp', 'should', r_build_stamp),
    ('go-goreleaser', 'must', r_goreleaser),
    ('go-release-check', 'should', r_release_check),
    ('go-release-workflow', 'should', r_release_workflow),
    ('go-licenses', 'may', r_licenses),
    ('go-dependabot', 'should', r_dependabot),
    ('go-gitignore', 'should', r_gitignore),
]

WORKFLOW_RULES = {r_vuln, r_ci, r_release_check, r_release_workflow}


def check(project: Project):
    results = []
    for rule_id, severity, rule in RULES:
        project.invalid_workflows = []
        try:
            status, evidence = rule(project)
            if rule in WORKFLOW_RULES and project.invalid_workflows:
                evidence += '; not judged: ' + '; '.join(project.invalid_workflows)
        except NoYq as e:
            status, evidence = 'skip', str(e)
        except BrokenYaml as e:
            status, evidence = 'fail', str(e)
        except Exception as e:
            status, evidence = 'fail', f'{type(e).__name__}: {e}'
        results.append({'id': rule_id, 'severity': severity, 'status': status, 'evidence': evidence})
    return results


def main(argv):
    as_json = '--json' in argv
    args = [a for a in argv if a != '--json']
    if len(args) != 1 or args[0].startswith('-'):
        sys.stderr.write('usage: go-audit.py [--json] <project-dir>\n')
        return 2
    root = Path(args[0]).resolve()
    if not (root / 'go.mod').is_file():
        sys.stderr.write(f'{root}: no go.mod, so not a Go module root\n')
        return 2
    results = check(Project(root))
    if as_json:
        print(json.dumps(results, indent=2))
    else:
        for r in results:
            print('\t'.join((r['id'], r['severity'], r['status'], r['evidence'])))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
