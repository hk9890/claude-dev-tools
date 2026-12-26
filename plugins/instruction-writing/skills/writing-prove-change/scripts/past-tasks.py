#!/usr/bin/env python3
"""past-tasks.py — list the tasks of this repository's past sessions that met a changed file.

Usage: past-tasks.py <repo> <changed path>... [--patch FILE] [--limit N] [--projects-dir DIR]

Reads the transcripts Claude Code kept for the repository and each of its worktrees, under
${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects, and keeps the interactive sessions (entrypoint
"cli") only. A session met a changed path where a tool call read, edited or ran it: a Read,
Edit or Write of the file, a Bash command that names it, a Skill call or a typed
`/plugin:skill` of the skill whose SKILL.md it is, an Agent call of the agent it defines, a
typed command a commands/ file defines, or a Workflow call of the script. A file Claude
Code loads into every session meets every session at its first message: the root
CLAUDE.md, AGENTS.md and CLAUDE.local.md, .claude/CLAUDE.md, and a file under
.claude/rules/. The sessions are those of the checkout and of each worktree under its
.claude/worktrees/; each candidate's commit comes from the history of the given checkout.

Prints JSON, newest session first, at most --limit (default 40):
  {"repo", "projects_dir", "sessions_read", "candidates": [{
     "session", "date", "commit" (the repository's commit at that time, where git knows it),
     "met": [the changed paths it met], "position" (the task's index among the user messages,
     0 for the first), "task" (the user message before the first meeting, a slash command as
     `/name args`),
     "earlier" (the user messages before that one, newest last, at most 3),
     "after" (the tool calls after the task message, at most 40),
     "applies" (with --patch: whether the patch applies at "commit")}]}

Exits 0 with an empty list where the repository has no sessions; 2 on bad input.
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import tempfile

ALWAYS_LOADED = re.compile(r"^(CLAUDE\.md|AGENTS\.md|CLAUDE\.local\.md|\.claude/CLAUDE\.md)$|^\.claude/rules/")
SKILL_FILE = re.compile(r"(?:^|/)skills/([^/]+)/SKILL\.md$")
AGENT_FILE = re.compile(r"(?:^|/)agents/([^/]+)\.md$")
COMMAND_FILE = re.compile(r"(?:^|/)commands/([^/]+)\.md$")
STRIP = re.compile(r"<(system-reminder|local-command-stdout|local-command-stderr|local-command-caveat|"
                   r"bash-stdout|bash-stderr|bash-input|attachment|command-message|"
                   r"user-prompt-submit-hook|task-notification)>.*?</\1>", re.DOTALL)
COMMAND = re.compile(r"<command-name>(.*?)</command-name>", re.DOTALL)
COMMAND_ARGS = re.compile(r"<command-args>(.*?)</command-args>", re.DOTALL)
# A record the harness wrote as a user record: a subagent prompt, an injected skill body or
# reminder, a compaction summary.
HARNESS_FLAGS = ("isSidechain", "isMeta", "isCompactSummary")
# Built-in commands that set up the session and ask for no work.
SETUP_COMMANDS = {"/clear", "/compact", "/exit", "/model", "/resume", "/config", "/status", "/cost",
                  "/help", "/login", "/logout", "/permissions", "/hooks", "/agents", "/mcp", "/plugin",
                  "/memory", "/context", "/usage", "/fast", "/effort", "/theme", "/statusline", "/ide",
                  "/rewind", "/insights", "/rename", "/vim", "/terminal-setup", "/add-dir"}
TEXT_LIMIT = 1500
AFTER_LIMIT = 40


def git(repo, *args):
    try:
        done = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return ""
    return done.stdout.strip() if done.returncode == 0 else ""


def main_checkout(repo):
    common = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")
    return os.path.dirname(common.rstrip("/")) if common else os.path.abspath(repo)


def slug(path):
    return re.sub(r"[^a-zA-Z0-9]", "-", os.path.abspath(path))


def modified(path):
    """The file's modification time, 0 where Claude Code deleted it since it was listed."""
    try:
        return os.path.getmtime(path)
    except FileNotFoundError:
        return 0


def transcripts(root, projects_dir):
    prefix = slug(root)
    files = []
    if os.path.isdir(projects_dir):
        for entry in os.listdir(projects_dir):
            # A worktree Claude Code made sits under .claude/worktrees/; a bare "-" would
            # also take a sibling repository whose name starts the same way.
            if entry == prefix or entry.startswith(prefix + "--claude-worktrees-"):
                files.extend(glob.glob(os.path.join(projects_dir, entry, "*.jsonl")))
    return sorted(files, key=modified, reverse=True)


def records(path):
    """The records of a transcript: none where Claude Code deleted it during the scan."""
    try:
        fh = open(path, errors="replace")
    except FileNotFoundError:
        return
    with fh:
        for line in fh:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if isinstance(record, dict):
                yield record


def user_text(rec):
    """What the user typed in one record: a slash command as `/name args`. None for a tool
    result, a skill body or reminder Claude Code injected, a compaction summary, and a
    built-in command that only sets up the session, such as /clear."""
    if rec.get("type") != "user" or any(rec.get(flag) for flag in HARNESS_FLAGS):
        return None
    content = rec.get("message", {}).get("content")
    if not isinstance(content, str):
        return None
    command = COMMAND.search(content)
    if command:
        args = COMMAND_ARGS.search(content)
        content = "/" + command.group(1).lstrip("/") + (" " + args.group(1) if args else "")
    text = re.sub(r"\s+", " ", STRIP.sub(" ", content)).strip()
    if text.split(" ")[0] in SETUP_COMMANDS:
        return None
    return text[:TEXT_LIMIT] or None


def tool_calls(rec):
    if rec.get("type") != "assistant" or rec.get("isSidechain"):
        return []
    calls = []
    for block in rec.get("message", {}).get("content") or []:
        if isinstance(block, dict) and block.get("type") == "tool_use":
            calls.append((block.get("name") or "?", block.get("input") or {}))
    return calls


def describe(name, args):
    if name == "Bash":
        return f"Bash: {str(args.get('command', ''))[:300]}"
    if name in ("Read", "Edit", "Write", "NotebookEdit"):
        return f"{name}: {args.get('file_path') or args.get('notebook_path')}"
    if name == "Skill":
        return f"Skill: {args.get('skill')} {args.get('args', '')}".rstrip()
    if name == "Agent":
        return f"Agent: {args.get('subagent_type', '')} {str(args.get('description', ''))[:80]}".rstrip()
    return f"{name}: {json.dumps(args)[:200]}"


def meets(rel, name, args):
    """Whether one tool call met the changed path rel."""
    target = str(args.get("file_path") or args.get("notebook_path") or "")
    if name in ("Read", "Edit", "Write", "NotebookEdit") and (target == rel or target.endswith("/" + rel)):
        return True
    if name == "Bash" and rel in str(args.get("command", "")):
        return True
    skill = SKILL_FILE.search(rel)
    if skill and name == "Skill":
        called = str(args.get("skill", ""))
        return called == skill.group(1) or called.endswith(":" + skill.group(1))
    if skill and name in ("Read", "Edit", "Write") and target.endswith(f"/skills/{skill.group(1)}/SKILL.md"):
        # An installed copy reads from the plugin cache, under the plugin's name: the owner
        # of skills/ must be in the path too, so a skill of the same name elsewhere is no match.
        parts = rel.split("/")
        owner = parts[parts.index("skills") - 1] if parts.index("skills") > 0 else ""
        return not owner or f"/{owner}/" in target
    agent = AGENT_FILE.search(rel)
    if agent and name == "Agent":
        return str(args.get("subagent_type", "")).split(":")[-1] == agent.group(1)
    if name == "Workflow":
        script = str(args.get("scriptPath", ""))
        return script == rel or script.endswith("/" + rel)
    return False


def typed(rel, text):
    """Whether the user started the skill or command that rel defines: `/name` or
    `/plugin:name` as the first word of the message."""
    found = SKILL_FILE.search(rel) or COMMAND_FILE.search(rel)
    word = text.split(" ")[0]
    if not found or not word.startswith("/"):
        return False
    return word[1:] == found.group(1) or word.endswith(":" + found.group(1))


def read_session(path, changed):
    messages, events, entry, sid, stamp = [], [], None, "", ""
    first_meet, met = None, set()
    for rec in records(path):
        sid = sid or rec.get("sessionId", "")
        entry = entry or rec.get("entrypoint")
        text = user_text(rec)
        if text:
            messages.append(text)
            stamp = stamp or rec.get("timestamp", "")
            events.append(("user", len(messages) - 1, rec.get("timestamp", "")))
            continue
        for name, args in tool_calls(rec):
            events.append(("tool", describe(name, args), (name, args)))
    if entry != "cli" or not messages:
        return None
    task_index, task_time = 0, stamp
    for rel in changed:
        if ALWAYS_LOADED.search(rel):
            met.add(rel)
            if first_meet is None:
                first_meet = 0
    for pos, event in enumerate(events):
        if event[0] == "user":
            hit = [rel for rel in changed if typed(rel, messages[event[1]])]
        else:
            hit = [rel for rel in changed if meets(rel, *event[2])]
        if not hit:
            continue
        met.update(hit)
        if first_meet is None:
            first_meet = pos
    if first_meet is None:
        return None
    for event in events[:first_meet + 1] if first_meet else events[:1]:
        if event[0] == "user":
            task_index, task_time = event[1], event[2]
    start = next(i for i, e in enumerate(events) if e[0] == "user" and e[1] == task_index)
    after = [e[1] for e in events[start + 1:] if e[0] == "tool"][:AFTER_LIMIT]
    return {"session": sid, "date": task_time, "met": sorted(met), "position": task_index,
            "task": messages[task_index],
            "earlier": messages[max(0, task_index - 3):task_index], "after": after}


def applies(root, commit, patch):
    """Whether `git apply` takes the patch on the tree of commit, in a scratch index."""
    if not commit:
        return False
    with tempfile.TemporaryDirectory(prefix="past-tasks.") as scratch:
        env = dict(os.environ, GIT_INDEX_FILE=os.path.join(scratch, "index"))
        try:
            for args in (["read-tree", commit], ["apply", "--cached", "--check", patch]):
                done = subprocess.run(["git", "-C", root, *args], env=env, capture_output=True, timeout=60)
                if done.returncode != 0:
                    return False
            return True
        except (OSError, subprocess.SubprocessError):
            return False


def main(argv):
    parser = argparse.ArgumentParser(add_help=True)
    parser.add_argument("repo")
    parser.add_argument("changed", nargs="+")
    parser.add_argument("--limit", type=int, default=40)
    parser.add_argument("--patch")
    config = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")
    parser.add_argument("--projects-dir", default=os.path.join(config, "projects"))
    opts = parser.parse_args(argv)
    if not os.path.isdir(opts.repo) or opts.limit < 1 or (opts.patch and not os.path.isfile(opts.patch)):
        print("the repo must be a directory, --limit a positive number and --patch a file", file=sys.stderr)
        return 2
    root = main_checkout(opts.repo)
    files = transcripts(root, opts.projects_dir)
    found = []
    for path in files:
        if len(found) >= opts.limit:
            break
        session = read_session(path, opts.changed)
        if session:
            # The history of the given checkout, which can be a worktree on its own branch.
            session["commit"] = git(opts.repo, "rev-list", "-1", f"--before={session['date']}", "HEAD")
            if opts.patch:
                session["applies"] = applies(root, session["commit"], os.path.abspath(opts.patch))
            found.append(session)
    json.dump({"repo": root, "projects_dir": opts.projects_dir, "sessions_read": len(files),
               "candidates": found}, sys.stdout, indent=1)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
