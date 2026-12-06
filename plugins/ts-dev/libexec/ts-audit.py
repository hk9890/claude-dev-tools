#!/usr/bin/env python3
"""Check a Bun + TypeScript project against the mechanical rules of the ts-dev standard.

Usage: ts-audit.py [--json] <project-dir>

Prints one line per rule, `<id>\t<severity>\t<status>\t<evidence>`, status one of
pass, fail, skip, n-a; with --json, an array of {id, severity, status, evidence}.
The rule ids and their reasons are in ../references/standard.md; the judgment rules
are there only.

Read only: writes no file, runs no build, reaches no network. YAML files are read
with mikefarah's `yq -o json`; without it (or with another yq) the YAML rules
report `skip`.

Exit 0 when the checks ran, whatever their results; 2 on bad usage or a directory
without package.json.
"""

from __future__ import annotations

import sys

if sys.version_info < (3, 11):
    sys.stderr.write("ts-audit.py needs Python 3.11 or later (tomllib)\n")
    sys.exit(2)

import json
import re
import shutil
import subprocess
import tomllib
from pathlib import Path

RULES = {
    "ts-bun-pin": "must",
    "ts-bun-engines": "should",
    "ts-package": "should",
    "ts-scripts": "must",
    "ts-tsconfig": "must",
    "ts-tsconfig-extra": "may",
    "ts-eslint": "must",
    "ts-eslint-floating-promises": "should",
    "ts-arch": "must",
    "ts-test-runner": "must",
    "ts-knip": "may",
    "ts-build": "should",
    "ts-ci": "should",
    "ts-audit-deps": "must",
    "ts-release-workflow": "should",
    "ts-dependabot": "should",
    "ts-gitignore": "should",
}

CI_GATE = r"\bbun\s+run\s+ci(?![\w:.-])"
REF_TYPE = r"(?:\$\{?GITHUB_REF_TYPE\}?|\$\{\{\s*github\.ref_type\s*\}\}|\bgithub\.ref_type)"
TAG_GUARD = rf"""["']?{REF_TYPE}["']?\s*(?:!=|==|=)\s*["']?tag\b"""

BUN_ONLY = {
    "ts-bun-pin", "ts-bun-engines", "ts-test-runner", "ts-build", "ts-ci",
    "ts-audit-deps", "ts-release-workflow", "ts-dependabot",
}

TSCONFIG_TRUE = [
    "strict", "noUncheckedIndexedAccess", "noImplicitOverride", "noImplicitReturns",
    "noFallthroughCasesInSwitch", "noUnusedLocals", "noUnusedParameters",
    "verbatimModuleSyntax", "isolatedModules", "noEmit",
]
TSCONFIG_EXTRA = ["exactOptionalPropertyTypes", "noPropertyAccessFromIndexSignature"]
ESLINT_ERRORS = [
    "no-explicit-any", "no-unsafe-assignment", "no-unsafe-call", "no-unsafe-member-access",
    "no-unsafe-return", "no-unsafe-argument", "no-misused-promises",
]
EXACT_VERSION = re.compile(r"^\d+\.\d+\.\d+$")
SOURCE_SUFFIXES = {".ts", ".tsx", ".mts", ".cts"}
MISE_FILES = (".mise.toml", "mise.toml", ".config/mise.toml", ".config/mise/config.toml", "mise/config.toml", ".mise/config.toml")
# `bun <name>` runs the package script <name> unless <name> is a Bun command.
BUN_COMMANDS = {
    "run", "test", "build", "install", "i", "add", "a", "remove", "rm", "update", "outdated", "upgrade",
    "x", "exec", "audit", "ci", "link", "unlink", "pm", "init", "create", "publish", "patch", "why", "info", "repl",
}
DEPENDENCY_FILES = {"package.json", "bun.lock", "bun.lockb"}


class Result:
    def __init__(self, status: str, evidence: str):
        self.status = status
        self.evidence = evidence


def ok(evidence: str) -> Result:
    return Result("pass", evidence)


def bad(evidence: str) -> Result:
    return Result("fail", evidence)


def na(evidence: str) -> Result:
    return Result("n-a", evidence)


def skip(evidence: str) -> Result:
    return Result("skip", evidence)


class YamlUnavailable(Exception):
    pass


class YamlInvalid(Exception):
    pass


class Unresolved(Exception):
    pass


class Project:
    def __init__(self, root: Path):
        self.root = root
        self.package = json.loads((root / "package.json").read_text())
        if not isinstance(self.package, dict):
            raise ValueError("package.json is not a JSON object")
        self.scripts: dict[str, str] = {
            k: v for k, v in (self.package.get("scripts") or {}).items() if isinstance(v, str)
        }
        self.bun = (root / "bun.lock").is_file() or (root / "bun.lockb").is_file()
        self._yq = shutil.which("yq")
        self._yq_problem = None if self._yq else "yq not on PATH"
        if self._yq:
            version = subprocess.run([self._yq, "--version"], capture_output=True, text=True)
            if "mikefarah" not in version.stdout + version.stderr:
                self._yq_problem = f"{self._yq} is not mikefarah's yq (github.com/mikefarah/yq)"
        self._yaml: dict[Path, object] = {}
        self.invalid_workflows: list[str] = []

    def rel(self, path: Path) -> str:
        return str(path.relative_to(self.root))

    def at(self, path: Path, pattern: str) -> str:
        """`path:line` of the first line matching the regex, else the bare path."""
        try:
            for n, line in enumerate(path.read_text().splitlines(), 1):
                if line.lstrip().startswith(("#", "//")):
                    continue
                if re.search(pattern, line):
                    return f"{self.rel(path)}:{n}"
        except OSError:
            pass
        return self.rel(path)

    def pkg_at(self, pattern: str) -> str:
        return self.at(self.root / "package.json", pattern)

    def mise_file(self) -> Path | None:
        for name in MISE_FILES:
            if (self.root / name).is_file():
                return self.root / name
        return None

    def yaml(self, path: Path) -> object:
        if path not in self._yaml:
            if self._yq_problem:
                raise YamlUnavailable(self._yq_problem)
            run = subprocess.run([self._yq, "-o", "json", str(path)], capture_output=True, text=True)
            if run.returncode != 0:
                raise YamlInvalid(f"{self.rel(path)} is not valid YAML: {run.stderr.strip()[:120]}")
            self._yaml[path] = json.loads(run.stdout or "null")
        return self._yaml[path]

    def workflows(self) -> list[tuple[Path, dict]]:
        folder = self.root / ".github" / "workflows"
        if not folder.is_dir():
            return []
        found = []
        self.invalid_workflows = []
        for path in sorted(folder.iterdir()):
            if path.suffix in (".yml", ".yaml"):
                try:
                    data = self.yaml(path)
                except YamlInvalid as err:
                    self.invalid_workflows.append(str(err))
                    continue
                if isinstance(data, dict):
                    found.append((path, data))
        return found

    def script_calls(self, text: str) -> list[str]:
        """The package scripts that `text` starts: `bun run X`, `npm run X`, or `bun X`."""
        names = [m.group(1) for m in re.finditer(r"\b(?:bun|npm|pnpm|yarn)\s+run\s+(?:-\S+\s+)*([\w:.][\w:.-]*)", text)]
        names += [
            m.group(1) for m in re.finditer(r"\bbun\s+([\w:.-]+)", text)
            if m.group(1) in self.scripts and m.group(1) not in BUN_COMMANDS
        ]
        return names

    def reachable(self, name: str) -> list[str]:
        """The scripts `name` starts, transitively, itself first."""
        seen: list[str] = []
        todo = [name]
        while todo:
            current = todo.pop(0)
            if current in seen or current not in self.scripts:
                continue
            seen.append(current)
            todo.extend(self.script_calls(self.scripts[current]))
        return seen

    def expanded(self, name: str) -> str:
        return "\n".join(self.scripts[s] for s in self.reachable(name))


def strip_jsonc(text: str) -> str:
    out = []
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1])
            i = j + 1
        elif text.startswith("//", i):
            while i < n and text[i] != "\n":
                i += 1
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end < 0 else end + 2
        else:
            out.append(c)
            i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))


def resolve_extends(path: Path, spec: str) -> Path:
    """The file an `extends` entry names: relative to `path`, else in a node_modules above it."""
    if spec.startswith("."):
        bases = [(path.parent / spec).resolve()]
    else:
        bases = [d / "node_modules" / spec for d in [path.parent, *path.parent.parents]]
    for base in bases:
        for candidate in (base, Path(f"{base}.json"), base / "tsconfig.json"):
            if candidate.is_file():
                return candidate
    hint = "" if spec.startswith(".") else " (run bun install)"
    raise Unresolved(f"extends {spec} not resolved{hint}")


def load_tsconfig(path: Path, depth: int = 0) -> tuple[dict, list[str]]:
    """compilerOptions and include of `path`, following its `extends` chain."""
    data = json.loads(strip_jsonc(path.read_text()))
    if not isinstance(data, dict):
        raise ValueError(f"{path.name} is not a JSON object")
    options: dict = {}
    include = None
    parents = data.get("extends") or []
    for parent in [parents] if isinstance(parents, str) else parents:
        if depth < 5:
            parent_options, parent_include = load_tsconfig(resolve_extends(path, parent), depth + 1)
            options.update(parent_options)
            if parent_include is not None:
                include = parent_include
    options.update(data.get("compilerOptions") or {})
    return options, data.get("include", include)


def triggers(workflow: dict) -> dict:
    on = workflow.get("on", workflow.get("true"))
    if isinstance(on, str):
        return {on: None}
    if isinstance(on, list):
        return {t: None for t in on}
    return on if isinstance(on, dict) else {}


def steps(workflow: dict) -> list[tuple[str, dict]]:
    found = []
    for job_id, job in (workflow.get("jobs") or {}).items():
        for step in (job or {}).get("steps") or []:
            if isinstance(step, dict):
                found.append((job_id, step))
    return found


def runs_text(project: Project, run: str) -> str:
    """A step's `run`, with every package script it starts expanded."""
    return "\n".join([run] + [project.expanded(name) for name in project.script_calls(run)])


def has_write(permissions: object) -> bool:
    if isinstance(permissions, str):
        return permissions in ("write-all", "write")
    if isinstance(permissions, dict):
        return any(v == "write" for v in permissions.values())
    return False


# ---- rules --------------------------------------------------------------------------


def check_bun_pin(p: Project) -> Result:
    mise = p.mise_file()
    if mise is None:
        return bad("no .mise.toml")
    tools = tomllib.loads(mise.read_text()).get("tools") or {}
    if "bun" not in tools:
        return bad(f"{p.rel(mise)}: [tools] has no bun")
    value = tools["bun"]
    if isinstance(value, dict):
        value = value.get("version", "")
    if isinstance(value, list):
        value = value[0] if value else ""
    evidence = p.at(mise, r"^\s*\"?bun\"?\s*=")
    if not EXACT_VERSION.match(str(value)):
        return bad(f"{evidence}: bun = {value!r} is not an exact version")
    return ok(f"{evidence}: bun = {value}")


def check_bun_engines(p: Project) -> Result:
    engine = (p.package.get("engines") or {}).get("bun")
    if not engine:
        return bad("package.json: engines.bun not set")
    evidence = p.pkg_at(r'"bun"\s*:')
    return ok(f"{evidence}: engines.bun = {engine}")


def check_package(p: Project) -> Result:
    problems = []
    if p.package.get("type") != "module":
        problems.append('"type" is not "module"')
    if p.bun and not (p.root / "bun.lock").is_file():
        problems.append("bun.lockb without the text bun.lock (run `bun install --save-text-lockfile`)")
    if problems:
        return bad("package.json: " + "; ".join(problems))
    return ok(p.pkg_at(r'"type"\s*:'))


def check_scripts(p: Project) -> Result:
    s = p.scripts
    problems = []
    for name in ("check:types", "lint", "check", "ci"):
        if name not in s:
            problems.append(f"no `{name}` script")
    if "check:types" in s and not re.search(r"\btsc\b.*--noEmit", s["check:types"]):
        problems.append("`check:types` does not run `tsc --noEmit`")
    arch = (p.root / ".dependency-cruiser.cjs").is_file()
    if arch and "check:boundaries" not in s:
        problems.append("`.dependency-cruiser.cjs` exists but no `check:boundaries` script")
    if "check:boundaries" in s and not re.search(r"\b(depcruise|dependency-cruiser)\b", p.expanded("check:boundaries")):
        problems.append("`check:boundaries` does not run depcruise")
    if "check" in s:
        reach = p.reachable("check")
        wanted = ["check:types", "lint"] + (["check:boundaries"] if arch and "check:boundaries" in s else [])
        missing = [w for w in wanted if w not in reach]
        if missing:
            problems.append("`check` does not run " + ", ".join(f"`{m}`" for m in missing))
    if "ci" in s:
        reach = p.reachable("ci")
        wanted = ["check"] + (["build"] if "build" in s else [])
        missing = [w for w in wanted if w not in reach]
        if missing:
            problems.append("`ci` does not run " + ", ".join(f"`{m}`" for m in missing))
        if p.bun and not re.search(r"\bbun\s+test\b", p.expanded("ci")):
            problems.append("`ci` does not run `bun test`")
    if problems:
        return bad("package.json: " + "; ".join(problems))
    return ok(p.pkg_at(r'"ci"\s*:'))


def tsconfig(p: Project) -> tuple[Path, dict, list | None] | Result:
    path = p.root / "tsconfig.json"
    if not path.is_file():
        return bad("no tsconfig.json")
    try:
        options, include = load_tsconfig(path)
    except (json.JSONDecodeError, OSError) as err:
        return bad(f"tsconfig.json does not parse: {err}")
    except Unresolved as err:
        return skip(f"tsconfig.json: {err}")
    return path, options, include


def check_tsconfig(p: Project) -> Result:
    loaded = tsconfig(p)
    if isinstance(loaded, Result):
        return loaded
    path, options, include = loaded
    problems = [f"{k} is not true" for k in TSCONFIG_TRUE if options.get(k) is not True]
    if str(options.get("moduleResolution", "")).lower() != "bundler":
        problems.append('moduleResolution is not "bundler"')
    if include is not None and not any(str(i).lstrip("./").startswith(("test", "*")) for i in include):
        problems.append("include does not cover test/")
    if problems:
        return bad(f"{p.rel(path)}: " + "; ".join(problems))
    return ok(p.at(path, r'"compilerOptions"'))


def check_tsconfig_extra(p: Project) -> Result:
    loaded = tsconfig(p)
    if isinstance(loaded, Result):
        return loaded
    path, options, _ = loaded
    missing = [k for k in TSCONFIG_EXTRA if options.get(k) is not True]
    if missing:
        return bad(f"{p.rel(path)}: not set: " + ", ".join(missing))
    return ok(p.at(path, TSCONFIG_EXTRA[0]))


def eslint_config(p: Project) -> Path | None:
    for name in ("eslint.config.js", "eslint.config.mjs", "eslint.config.ts"):
        if (p.root / name).is_file():
            return p.root / name
    return None


def eslint_error(text: str, rule: str) -> bool:
    return re.search(
        rf"""["']@typescript-eslint/{rule}["']\s*:\s*\[?\s*(["']error["']|2\b)""", text
    ) is not None


def check_eslint(p: Project) -> Result:
    path = eslint_config(p)
    if path is None:
        return bad("no eslint.config.{js,mjs,ts}")
    text = path.read_text()
    problems = []
    if "typescript-eslint" not in text:
        problems.append("does not use typescript-eslint")
    if not re.search(r"projectService\s*:\s*(true|\{)", text):
        problems.append("no `projectService` (true or an options object)")
    missing = [r for r in ESLINT_ERRORS if not eslint_error(text, r)]
    if missing:
        problems.append("not set to error: " + ", ".join(missing))
    if problems:
        return bad(f"{p.rel(path)}: " + "; ".join(problems))
    return ok(p.at(path, r"projectService\s*:"))


def check_eslint_floating(p: Project) -> Result:
    path = eslint_config(p)
    if path is None:
        return bad("no eslint.config.{js,mjs,ts}")
    if not eslint_error(path.read_text(), "no-floating-promises"):
        return bad(f"{p.rel(path)}: no-floating-promises is not set to error")
    return ok(p.at(path, r"no-floating-promises"))


def source_layers(p: Project) -> list[str]:
    src = p.root / "src"
    if not src.is_dir():
        return []
    return sorted(
        d.name for d in src.iterdir()
        if d.is_dir() and any(f.suffix in SOURCE_SUFFIXES for f in d.rglob("*") if f.is_file())
    )


def check_arch(p: Project) -> Result:
    layers = source_layers(p)
    if len(layers) < 2:
        return na(f"src/ has {len(layers)} subdirectory with source; the rule starts at 2")
    path = p.root / ".dependency-cruiser.cjs"
    if not path.is_file():
        return bad(f"src/ has {len(layers)} layers ({', '.join(layers)}) and no .dependency-cruiser.cjs")
    text = path.read_text()
    problems = [
        f"no rule named `{name}`" for name in ("no-circular", "no-unresolvable")
        if not re.search(rf"""name\s*:\s*["']{name}["']""", text)
    ]
    if not re.search(r"tsPreCompilationDeps\s*:\s*true", text):
        problems.append("no `tsPreCompilationDeps: true`")
    if "check:boundaries" not in p.scripts or "depcruise" not in p.expanded("check:boundaries"):
        problems.append("no `check:boundaries` script running depcruise")
    if problems:
        return bad(f"{p.rel(path)}: " + "; ".join(problems))
    return ok(p.at(path, r"name\s*:\s*[\"']no-circular"))


def check_test_runner(p: Project) -> Result:
    path = p.root / "bunfig.toml"
    if not path.is_file():
        return bad("no bunfig.toml")
    test = tomllib.loads(path.read_text()).get("test") or {}
    problems = [f"[test] {k} not set" for k in ("root", "preload") if not test.get(k)]
    preload = test.get("preload") or []
    for entry in [preload] if isinstance(preload, str) else preload:
        if not (p.root / entry).is_file():
            problems.append(f"preload file {entry} does not exist")
    if problems:
        return bad("bunfig.toml: " + "; ".join(problems))
    return ok(p.at(path, r"^\s*preload"))


def check_knip(p: Project) -> Result:
    configs = [n for n in ("knip.json", "knip.jsonc", ".knip.json", "knip.config.ts") if (p.root / n).is_file()]
    if not configs:
        return bad("no knip.json")
    if "knip" not in p.expanded("ci"):
        return bad(f"{configs[0]} exists but the `ci` script does not run knip")
    return ok(configs[0])


def check_build(p: Project) -> Result:
    if "build" not in p.scripts:
        return na("no `build` script")
    problems = []
    text = p.expanded("build")
    bundled = re.search(r"\bbun\s+build\b", text) is not None
    for match in re.finditer(r"\bbun\s+(?:run\s+)?([\w./-]+\.(?:ts|js|mjs))\b", text):
        script = p.root / match.group(1)
        if script.is_file() and re.search(r"Bun\.build\(|\bbun\s+build\b", script.read_text()):
            bundled = True
    if not bundled:
        problems.append("`build` does not use `bun build` (or Bun.build)")
    loaded = tsconfig(p)
    if not isinstance(loaded, Result) and loaded[1].get("noEmit") is not True:
        problems.append("tsconfig.json noEmit is not true")
    if problems:
        return bad("; ".join(problems))
    return ok(p.pkg_at(r'"build"\s*:'))


def check_ci(p: Project) -> Result:
    candidates = [(path, wf) for path, wf in p.workflows() if "pull_request" in triggers(wf)]
    problems = list(p.invalid_workflows)
    if not candidates:
        return bad("; ".join(["no workflow under .github/workflows runs on pull_request"] + problems))
    for path, wf in candidates:
        found = {"mise": False, "install": False, "ci": False}
        for _, step in steps(wf):
            found["mise"] |= str(step.get("uses", "")).startswith("jdx/mise-action")
            run = str(step.get("run", ""))
            found["install"] |= "bun install --frozen-lockfile" in run
            found["ci"] |= re.search(CI_GATE, run) is not None
        if all(found.values()):
            return ok(p.at(path, CI_GATE))
        names = {"mise": "jdx/mise-action", "install": "`bun install --frozen-lockfile`", "ci": "`bun run ci`"}
        problems.append(f"{p.rel(path)} lacks " + ", ".join(names[k] for k, v in found.items() if not v))
    return bad("; ".join(problems))


def dependency_paths_only(pull_request: object) -> bool:
    """True where a `pull_request` trigger runs only on a change to the dependencies or a workflow."""
    paths = pull_request.get("paths") if isinstance(pull_request, dict) else None
    return bool(paths) and all(
        str(entry).rsplit("/", 1)[-1] in DEPENDENCY_FILES or str(entry).startswith(".github/")
        for entry in paths
    )


def gate_problems(p: Project, path: Path, wf: dict) -> list[str]:
    """Why the workflow that runs `bun audit` can block a pull request; empty where it cannot."""
    problems = []
    on = triggers(wf)
    if "pull_request" in on and not dependency_paths_only(on["pull_request"]):
        problems.append(f"{p.rel(path)} runs `bun audit` on every pull request (limit `paths` to package.json and bun.lock)")
    if any(re.search(CI_GATE, str(s.get("run", ""))) for _, s in steps(wf)):
        problems.append(f"{p.rel(path)} runs `bun audit` beside the `bun run ci` gate (move it to its own workflow)")
    return problems


def check_audit_deps(p: Project) -> Result:
    problems = []
    if re.search(r"\bbun\s+audit\b", p.expanded("ci")):
        problems.append("the `ci` script runs `bun audit`")
    separate = None
    for path, wf in p.workflows():
        if "schedule" not in triggers(wf):
            continue
        if any(re.search(r"\bbun\s+audit\b", runs_text(p, str(s.get("run", "")))) for _, s in steps(wf)):
            blocking = gate_problems(p, path, wf)
            if not blocking:
                separate = path
                break
            problems.extend(blocking)
    if separate is None:
        problems.append("no separate workflow on `schedule` runs `bun audit`")
        problems.extend(p.invalid_workflows)
    if problems:
        return bad("; ".join(problems))
    return ok(p.at(separate, r"run:.*\bbun\b"))


def check_release_workflow(p: Project) -> Result:
    workflows = p.workflows()
    releases = [
        (path, wf) for path, wf in workflows
        if path.stem == "release"
        or "workflow_dispatch" in triggers(wf) and re.search(r"GITHUB_REF_TYPE|github\.ref_type", path.read_text())
        or isinstance(triggers(wf).get("push"), dict) and "tags" in triggers(wf)["push"]
    ]
    broken = [e for e in p.invalid_workflows if e.startswith(".github/workflows/release.")]
    if broken:
        return bad("; ".join(broken))
    if not releases:
        return na("no release workflow under .github/workflows")
    problems = []
    for path, wf in releases:
        text = path.read_text()
        local = []
        if "workflow_dispatch" not in triggers(wf):
            local.append("no workflow_dispatch trigger")
        if not re.search(TAG_GUARD, text):
            local.append("no tag guard comparing GITHUB_REF_TYPE / github.ref_type with tag")
        jobs = wf.get("jobs") or {}
        gates = [
            job_id for job_id, job in jobs.items()
            if any(re.search(CI_GATE, str(s.get("run", ""))) for s in (job or {}).get("steps") or [] if isinstance(s, dict))
        ]
        if not gates:
            local.append("no job runs `bun run ci`")
        for gate in gates:
            perms = jobs[gate].get("permissions", wf.get("permissions"))
            if perms is None or has_write(perms):
                local.append(f"gate job `{gate}` can write (set read-only permissions)")
            needs_gate = [
                j for j, job in jobs.items()
                if gate in ([job.get("needs")] if isinstance(job.get("needs"), str) else job.get("needs") or [])
            ]
            if not needs_gate:
                local.append(f"no job needs the gate job `{gate}`")
        if not local:
            return ok(p.at(path, r"workflow_dispatch"))
        problems.append(f"{p.rel(path)}: " + "; ".join(local))
    return bad("; ".join(problems))


def check_dependabot(p: Project) -> Result:
    path = next((p.root / ".github" / n for n in ("dependabot.yml", "dependabot.yaml") if (p.root / ".github" / n).is_file()), None)
    if path is None:
        return bad("no .github/dependabot.yml")
    data = p.yaml(path) or {}
    if not isinstance(data, dict):
        return bad(f"{p.rel(path)}: not a YAML mapping")
    ecosystems = [u.get("package-ecosystem") for u in data.get("updates") or [] if isinstance(u, dict)]
    if "bun" not in ecosystems:
        return bad(f"{p.rel(path)}: no `bun` package-ecosystem entry")
    return ok(p.at(path, r"package-ecosystem:\s*[\"']?bun"))


def check_gitignore(p: Project) -> Result:
    path = p.root / ".gitignore"
    if not path.is_file():
        return bad("no .gitignore")
    lines = {line.strip() for line in path.read_text().splitlines()}
    missing = [
        name for name in ("node_modules", "dist")
        if not lines & {name, f"{name}/", f"/{name}", f"/{name}/", f"**/{name}", f"**/{name}/"}
    ]
    if missing:
        return bad(".gitignore does not cover " + ", ".join(f"{m}/" for m in missing))
    return ok(p.at(path, r"node_modules"))


CHECKS = {
    "ts-bun-pin": check_bun_pin,
    "ts-bun-engines": check_bun_engines,
    "ts-package": check_package,
    "ts-scripts": check_scripts,
    "ts-tsconfig": check_tsconfig,
    "ts-tsconfig-extra": check_tsconfig_extra,
    "ts-eslint": check_eslint,
    "ts-eslint-floating-promises": check_eslint_floating,
    "ts-arch": check_arch,
    "ts-test-runner": check_test_runner,
    "ts-knip": check_knip,
    "ts-build": check_build,
    "ts-ci": check_ci,
    "ts-audit-deps": check_audit_deps,
    "ts-release-workflow": check_release_workflow,
    "ts-dependabot": check_dependabot,
    "ts-gitignore": check_gitignore,
}


def audit(project: Project) -> list[dict]:
    rows = []
    for rule_id, severity in RULES.items():
        if rule_id in BUN_ONLY and not project.bun:
            result = na("not a Bun project (no bun.lock or bun.lockb)")
        else:
            try:
                result = CHECKS[rule_id](project)
            except YamlUnavailable as err:
                result = skip(str(err))
            except YamlInvalid as err:
                result = bad(str(err))
            except (OSError, ValueError, tomllib.TOMLDecodeError) as err:
                result = bad(f"cannot read: {err}")
            except (AttributeError, TypeError) as err:
                result = bad(f"unexpected shape: {err}")
        rows.append({"id": rule_id, "severity": severity, "status": result.status, "evidence": result.evidence})
    return rows


def main(argv: list[str]) -> int:
    args = [a for a in argv if a != "--json"]
    as_json = len(args) != len(argv)
    if len(args) != 1 or args[0].startswith("-"):
        print("usage: ts-audit.py [--json] <project-dir>", file=sys.stderr)
        return 2
    root = Path(args[0]).resolve()
    if not (root / "package.json").is_file():
        print(f"ts-audit: {root} has no package.json: not a TypeScript project", file=sys.stderr)
        return 2
    try:
        project = Project(root)
    except (ValueError, OSError) as err:
        print(f"ts-audit: cannot read {root}/package.json: {err}", file=sys.stderr)
        return 2
    rows = audit(project)
    if as_json:
        print(json.dumps(rows, indent=2))
        return 0
    if not project.bun:
        print("# not a Bun project (no bun.lock or bun.lockb): the Bun rules report n-a")
    for row in rows:
        print("\t".join((row["id"], row["severity"], row["status"], row["evidence"])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
