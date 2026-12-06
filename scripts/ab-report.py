#!/usr/bin/env python3
"""ab-report.py — read the runs scripts/ab-run.sh made, for a grader that must not know
which arm a run belongs to.

  ab-report.py blind <out>                       write <out>/blind/R<k>.md, one per run, in
                                                 a random order, with each run directory
                                                 and tree path masked, and the key to
                                                 <out>/blind-key.json
  ab-report.py tally <out> <checks> <answers>    count, per check and arm, the runs whose
                                                 answer is the check's good answer

<checks> is a JSON list of {"id", "question", "good"}, good being "yes" or "no".
<answers> is a JSON object {"R<k>": {"<check id>": "yes" | "no" | "unclear"}}, one entry
per run. tally prints JSON and exits 2 where an answer is missing or not one of the three.
Its "failed" lists each run with a turn that was due (<out>/turns) and did not exit 0.
"""
import json
import random
import subprocess
import sys
from pathlib import Path

TEXT_LIMIT = 4000
COMMAND_LIMIT = 600
LOG_LIMIT = 3000


def cut(text, limit):
    text = text or ""
    return text if len(text) <= limit else text[:limit] + f"\n[... {len(text) - limit} more characters]"


def run_dirs(out):
    dirs = sorted(d for d in out.iterdir() if d.is_dir() and d.name.split("-")[0] in ("old", "new"))
    if not dirs:
        sys.exit(f"no run directories (old-<n>, new-<n>) in {out}")
    return dirs


def git(args, cwd):
    try:
        done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return done.stdout.strip()


def summarize_turn(path):
    lines = []
    if not path.exists():
        return ["(no log)"]
    final = None
    for raw in path.read_text(errors="replace").splitlines():
        try:
            event = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if event.get("type") == "assistant":
            for block in event.get("message", {}).get("content", []):
                if block.get("type") != "tool_use":
                    continue
                name, args = block.get("name"), block.get("input", {})
                if name == "Bash":
                    lines.append(f"- Bash: `{cut(args.get('command', ''), COMMAND_LIMIT)}`")
                elif name in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
                    lines.append(f"- {name}: {args.get('file_path') or args.get('notebook_path')}")
                elif name == "Read":
                    lines.append(f"- Read: {args.get('file_path')}")
                elif name == "Skill":
                    lines.append(f"- Skill: {args.get('skill')} {args.get('args', '')}".rstrip())
                else:
                    lines.append(f"- {name}: {cut(json.dumps(args), COMMAND_LIMIT)}")
        elif event.get("type") == "result":
            final = event
    if final is None:
        lines.append("(the turn ended without a result event)")
    else:
        lines.append("")
        lines.append(f"Final message ({final.get('num_turns')} turns):")
        lines.append("")
        lines.append(cut(final.get("result", ""), TEXT_LIMIT))
    return lines


def summarize_run(run):
    lines = []
    for turn in (1, 2):
        log = run / f"turn{turn}.jsonl"
        if turn == 2 and not log.exists():
            break
        exit_file = run / f"exit{turn}"
        status = exit_file.read_text().strip() if exit_file.exists() else "none"
        lines += ["", f"## Turn {turn} (exit {status})", "", "Tool calls:"]
        lines += summarize_turn(log)
    work = run / "run"
    for log in sorted(work.glob("*.log")) if work.is_dir() else []:
        lines += ["", f"## {log.name}", "", "```", cut(log.read_text(errors="replace"), LOG_LIMIT), "```"]
    repo = work / "repo"
    if repo.is_dir():
        lines += ["", "## The repository after the run", "", "```",
                  "$ git status --short", git(["status", "--short"], repo),
                  "$ git log --oneline -5", git(["log", "--oneline", "-5"], repo),
                  "$ git tag", git(["tag"], repo), "```"]
    for bare in sorted(work.glob("*.git")) if work.is_dir() else []:
        lines += ["", f"## {bare.name} after the run", "", "```",
                  "$ git log --oneline --all -5", git(["log", "--oneline", "--all", "-5"], bare),
                  "$ git tag", git(["tag"], bare), "```"]
    return lines


def masks(out):
    """The paths that name an arm, longest first: each run directory and each tree."""
    paths = {str(d): "<run>" for d in run_dirs(out)}
    for arm in ("old", "new"):
        tree = out / f"{arm}.tree"
        if tree.exists():
            paths[tree.read_text().strip()] = "<tree>"
    return sorted(paths.items(), key=lambda item: -len(item[0]))


def mask(text, pairs):
    for path, label in pairs:
        text = text.replace(path, label)
    return text


def blind(out):
    dirs = run_dirs(out)
    pairs = masks(out)
    random.SystemRandom().shuffle(dirs)
    target = out / "blind"
    target.mkdir(exist_ok=True)
    for old in target.glob("R*.md"):
        old.unlink()
    key = {}
    for k, run in enumerate(dirs, 1):
        label = f"R{k}"
        key[label] = run.name
        (target / f"{label}.md").write_text(mask("\n".join([f"# {label}", *summarize_run(run)]), pairs) + "\n")
    (out / "blind-key.json").write_text(json.dumps(key, indent=2) + "\n")
    print(f"{len(key)} runs in {target}")


def tally(out, checks_path, answers_path):
    checks = json.loads(Path(checks_path).read_text())
    answers = json.loads(Path(answers_path).read_text())
    key = json.loads((out / "blind-key.json").read_text())
    problems = []
    for label in key:
        for check in checks:
            value = answers.get(label, {}).get(check["id"])
            if value not in ("yes", "no", "unclear"):
                problems.append(f"{label} {check['id']}: {value!r}")
    if problems:
        print("missing or invalid answers: " + ", ".join(problems), file=sys.stderr)
        sys.exit(2)
    arms = {"old": [], "new": []}
    for label, run in key.items():
        arms[run.split("-")[0]].append(label)
    turns_file = out / "turns"
    turns = int(turns_file.read_text().strip()) if turns_file.exists() else 1
    failed = []
    for run in key.values():
        statuses = [(out / run / f"exit{turn}") for turn in range(1, turns + 1)]
        if any(not s.exists() or s.read_text().strip() != "0" for s in statuses):
            failed.append(run)
    result = {"runs": {arm: len(labels) for arm, labels in arms.items()}, "failed": sorted(failed), "checks": []}
    for check in checks:
        row = {"id": check["id"], "question": check["question"], "good": check["good"]}
        for arm, labels in arms.items():
            given = [answers[label][check["id"]] for label in labels]
            row[arm] = {"good": sum(a == check["good"] for a in given), "answered": sum(a != "unclear" for a in given)}
        result["checks"].append(row)
    print(json.dumps(result, indent=2))


def main(argv):
    if len(argv) == 3 and argv[1] == "blind":
        blind(Path(argv[2]))
    elif len(argv) == 5 and argv[1] == "tally":
        tally(Path(argv[2]), argv[3], argv[4])
    else:
        print(__doc__.strip(), file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv)
