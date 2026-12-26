"""Whether a directory is the private layout of the checkout around it.

The standard's private layout keeps AGENTS.md and docs/ in a folder the user names, inside
a checkout the user cannot commit to. The checkout's CLAUDE.local.md imports that folder's
AGENTS.md, and the import, not the folder's name, marks the folder as private.
"""

import os

LOCAL_FILE = "CLAUDE.local.md"


def _imports(parent, target):
    """The path of each @-line in the parent's CLAUDE.local.md that imports the target file,
    as written: absolute, home-relative, or relative to the parent."""
    try:
        with open(os.path.join(parent, LOCAL_FILE), encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        return []
    target = os.path.realpath(target)
    found = []
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("@"):
            path = line[1:]
            if os.path.realpath(os.path.join(parent, os.path.expanduser(path))) == target:
                found.append(path)
    return found


def imports_of(root):
    """The imports of root/AGENTS.md in the parent's CLAUDE.local.md."""
    root = os.path.abspath(root)
    return _imports(os.path.dirname(root), os.path.join(root, "AGENTS.md"))


def hidden_agents_md(root):
    """Each AGENTS.md of the parent that its CLAUDE.local.md keeps Claude Code from reading:
    the parent has no CLAUDE.md, and CLAUDE.local.md does not import the file."""
    parent = os.path.dirname(os.path.abspath(root))
    if any(os.path.exists(os.path.join(parent, p)) for p in ("CLAUDE.md", ".claude/CLAUDE.md")):
        return []
    return [p for p in ("AGENTS.md", ".claude/AGENTS.md")
            if os.path.isfile(os.path.join(parent, p)) and not _imports(parent, os.path.join(parent, p))]


def is_private(root):
    return bool(imports_of(root))


def is_absolute(path):
    """An import a git worktree's copy of CLAUDE.local.md still resolves to the checkout."""
    return os.path.isabs(os.path.expanduser(path))
