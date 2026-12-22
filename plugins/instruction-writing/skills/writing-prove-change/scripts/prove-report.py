#!/usr/bin/env python3
"""prove-report.py — read the runs prove-run.sh made, for a grader that must not know which
copy a run belongs to.

  prove-report.py blind <out>                       write <out>/blind/R<k>.md, one per run,
                                                    in a random order, with each run
                                                    directory masked, and the key to
                                                    <out>/blind-key.json
  prove-report.py tally <out> <checks> <answers>    count, per check and copy, the runs whose
                                                    answer is the check's good answer

<checks> is a JSON list of {"id", "question", "good"}, good being "yes" or "no".
<answers> is a JSON object {"R<k>": {"<check id>": "yes" | "no" | "unclear"}}, one entry
per run. tally prints JSON and exits 2 where an answer is missing or not one of the three.
Its "failed" lists each run whose `end` is failed or missing; "ends" counts each copy's
runs by how they ended (done, budget, time, failed).
"""
import json
import random
import subprocess
import sys
from pathlib import Path

# Per command, written text or final message: the first limit that keeps a run's summary within
# SUMMARY_LIMIT, else the last, so that the grader can read every summary of a task in full.
TEXT_LIMITS = (20000, 4000, 600)
SUMMARY_LIMIT = 60000
ENDS = {
    "done": "it finished",
    "budget": "it reached its cost limit, so the log stops there",
    "time": "it reached its time limit, so the log stops there",
    "failed": "it failed",
}


def cut(text, limit):
    text = text or ""
    return text if len(text) <= limit else text[:limit] + f"\n[... {len(text) - limit} more characters]"


def run_dirs(out):
    dirs = sorted(d for d in out.iterdir() if d.is_dir() and d.name.split("-")[0] in ("old", "new"))
    if not dirs:
        sys.exit(f"no run directories (old-<n>, new-<n>) in {out}")
    return dirs


def end_of(run):
    end = run / "end"
    return end.read_text().strip() if end.exists() else "failed"


def git(args, cwd):
    try:
        done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return done.stdout.strip()


def summarize_session(path, changed, limit):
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
                    lines.append(f"- Bash: `{cut(args.get('command', ''), limit)}`")
                elif name in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
                    path = args.get("file_path") or args.get("notebook_path")
                    text = {k: v for k, v in args.items() if k not in ("file_path", "notebook_path")}
                    # The text of a file the patch changes would tell the copies apart.
                    if any(str(path).endswith("/" + file) for file in changed):
                        lines.append(f"- {name}: {path} (a file the change is in: text left out)")
                    else:
                        lines.append(f"- {name}: {path}: {cut(json.dumps(text, ensure_ascii=False), limit)}")
                elif name == "Read":
                    lines.append(f"- Read: {args.get('file_path')}")
                elif name == "Skill":
                    lines.append(f"- Skill: {args.get('skill')} {args.get('args', '')}".rstrip())
                else:
                    lines.append(f"- {name}: {cut(json.dumps(args), limit)}")
        elif event.get("type") == "result":
            final = event
    if final is not None:
        lines += ["", f"Final message ({final.get('num_turns')} turns):", "", cut(final.get("result", ""), limit)]
    return lines


def summarize_run(run, changed, limit):
    end = end_of(run)
    lines = ["", f"## The session ({ENDS.get(end, end)})", "", "Tool calls:"]
    lines += summarize_session(run / "session.jsonl", changed, limit)
    work = run / "run"
    repo = work / "repo"
    if repo.is_dir():
        lines += ["", "## The repository after the run", "", "```",
                  "$ git status --short", git(["status", "--short"], repo),
                  "$ git log --format=%s -5", git(["log", "--format=%s", "-5"], repo), "```"]
    return lines


def masks(out):
    """The paths that name a copy, longest first: each run directory, as given and with its
    symlinks resolved, the way prove-run.sh wrote it into the session logs."""
    paths = {str(p): "<run>" for d in run_dirs(out) for p in (d, d.resolve())}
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
    changed = (out / "changed").read_text().split("\n")[:-1] if (out / "changed").exists() else []
    for k, run in enumerate(dirs, 1):
        label = f"R{k}"
        key[label] = run.name
        for limit in TEXT_LIMITS:
            text = mask("\n".join([f"# {label}", *summarize_run(run, changed, limit)]), pairs) + "\n"
            if len(text) <= SUMMARY_LIMIT:
                break
        (target / f"{label}.md").write_text(text, encoding="utf-8", errors="replace")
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
    ends = {arm: {} for arm in arms}
    failed = []
    for run in key.values():
        end = end_of(out / run)
        ends[run.split("-")[0]][end] = ends[run.split("-")[0]].get(end, 0) + 1
        if end == "failed":
            failed.append(run)
    result = {"runs": {arm: len(labels) for arm, labels in arms.items()}, "ends": ends,
              "failed": sorted(failed), "checks": []}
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
