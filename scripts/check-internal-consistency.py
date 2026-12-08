#!/usr/bin/env python3
"""check-internal-consistency.py — validate internal cross-references and version mirrors.

Usage:
    check-internal-consistency.py [--repo-root <dir>]
                                   [--check-sections <file> [<file> ...]]
                                   [--check-versions <plugin-json> [<plugin-json> ...]]
                                   [--marketplace <marketplace-json>]

Exits 0 if all checks pass, non-zero if any check fails.

Check A — section references:
    Scans the markdown files git lists, tracked or untracked and not ignored, for
    anchored prose patterns of the form
    "<Phrase> section in <file>.md" or "<file>.md's <Phrase> section". For each
    match, resolves <file>.md relative to the referencing file (then falls back to
    repo root) and checks whether <Phrase> matches a heading in that file by:
      (a) GitHub heading-slug equality, or
      (b) case-insensitive substring match of <Phrase> against heading text.
    Unresolved reference => FAIL with file:line. Skips content inside fenced code
    blocks and inline code spans. Skips any file whose path below the repo root
    contains an examples/ or notes/ directory segment. Where --repo-root is not
    the top of a git checkout, walks the tree instead, skipping .git, .tasks,
    node_modules and output directories.

    The heading-scan, inline-code, and GitHub heading-slug helpers are imported
    from validate-routes.py (not copied) via importlib.

Check B — version mirror:
    Compares each plugins/*/.claude-plugin/plugin.json "version" against the
    matching entry in .claude-plugin/marketplace.json. Any mismatch or missing
    entry => FAIL.

Check C — description mirror:
    Compares each plugins/*/.claude-plugin/plugin.json "description" against the
    matching entry in .claude-plugin/marketplace.json. Any mismatch or missing
    entry => FAIL. On mismatch, shows a one-line diff of the two values.

Check D — version uniformity:
    Enforces the single-version lockstep documented in docs/RELEASING.md: the
    marketplace metadata.version and every plugin *entry* version in
    marketplace.json must be the identical string. More than one distinct value
    => FAIL. This is marketplace-only by design; combined with Check B (each
    plugin.json mirrors its entry) it transitively guarantees every plugin.json
    also shares that one version. It catches a lone plugin bumped out of lockstep
    even when its own plugin.json and marketplace entry agree — the gap Check B
    alone cannot see.

Check E — skill and agent references:
    Scans markdown for `plugin:name` references whose *plugin* half is a plugin
    directory in this repo, and resolves each to plugins/<plugin>/skills/<name>/
    or plugins/<plugin>/agents/<name>.md. Unresolved => FAIL with file:line.

    Only locally-owned prefixes are checked: a reference to an external plugin
    (commit-commands:commit, plugin-dev:skill-reviewer) names something this repo
    does not ship and cannot resolve, and non-reference colon pairs (display:none,
    test:integration, github:hk9890) never match a plugin directory. Lines
    carrying the counter-example marker U+274C are skipped — docs/REVIEWING.md marks
    deliberately-wrong names that way, and they must stay wrong. A full scan skips
    examples/ and notes/ segments for the same reason Check A does; an explicit
    --check-skill-refs reads whatever it is given, which is how the fixtures there
    are tested.

    validate-routes.py treats these references as opaque by design, so nothing
    else in the repo resolves them: renaming a skill leaves every sibling that
    loads it by name pointing at nothing, with all other checks still green.

Check F — plugin-root layout:
    Fails on each folder at a plugin's root (plugins/<plugin>/<folder>/) that the
    "Plugin directory layout" code block of docs/OVERVIEW.md does not list, so a
    new kind of plugin-root folder lands in the layout doc first. Reads the
    folders that hold a file git lists, or every folder where git does not track
    the tree. A tree with no plugins/ folder has nothing to check.

Check G — Claude Code config path:
    Fails on each line of a file under plugins/ that names ~/.claude. Claude Code
    keeps its files under $CLAUDE_CONFIG_DIR where that is set, so a plugin builds
    the path from ${CLAUDE_CONFIG_DIR:-$HOME/.claude} (docs/CODING.md, Portability).
    Reads the files git lists, or every file where git does not track the tree.

Check H — calls of another plugin's skill:
    In each paragraph or list item of a markdown file under plugins/ that names a
    skill of another plugin of this repo, fails on "its step <n>" and on a
    double-quoted phrase found word for word in that skill's folder. A call says in
    plain words what it wants, because the other plugin renames its steps and words
    without notice (docs/CODING.md, Portability). Reads the files Check E reads.

All checks run regardless of each other; all failures are reported before exit.

Fixture override flags (used by negative tests):
    --check-sections <file>...   scan only these specific markdown files
    --check-versions <pj>...     check only these plugin.json files
    --marketplace <file>         use this marketplace.json instead of the default
    --skip-sections              skip Check A entirely (useful for version-only tests)
    --skip-versions              skip Check B entirely (useful for section-only tests)
    --skip-descriptions          skip Check C entirely
    --skip-uniformity            skip Check D entirely
    --check-skill-refs <file>... scan only these specific markdown files for Check E
    --skip-skill-refs            skip Check E entirely
    --skip-layout                skip Check F entirely
    --skip-config-path           skip Check G entirely
    --skip-cross-plugin-calls    skip Check H entirely

Path resolution for --check-sections: target .md files referenced inside a
fixture are resolved relative to the fixture file first, then relative to
--repo-root (defaulting to the nearest .git parent of CWD).
"""

import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys

# ---------------------------------------------------------------------------
# Import the heading-slug utilities from validate-routes.py
# ---------------------------------------------------------------------------

# This script lives in <repo-root>/scripts/, so the repo root is one level up. Defined
# here rather than beside _parse_args because _load_validate_routes below depends on it.
_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))


def _load_validate_routes():
    """Import the validate_routes module from the project-review plugin script.

    Resolved from THIS script's own location, never from the tree being audited. The
    module is a dependency of the checker, not an artifact of the subject: keying it to
    --repo-root meant any tree without a vendored copy of project-review died here on a
    load error before a single check ran, so `--repo-root <other-project>` — an
    advertised, first-class flag — could never work. manifest.py already resolves the
    same module from its own directory; this brings the two consumers into agreement.
    """
    vr_path = os.path.join(
        _REPO_ROOT,
        "plugins", "project-review", "skills", "project-review-docs", "scripts", "validate-routes.py",
    )
    spec = importlib.util.spec_from_file_location("validate_routes", vr_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load validate-routes.py from {vr_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------------------
# Section-reference scanner — Check A
# ---------------------------------------------------------------------------

# Forward pattern: "<Phrase> section in <file>.md"
# Phrase = 1–6 words immediately before " section in"; the phrase itself must not
# contain the word "section" (to avoid matching "foo section section in bar.md").
# Using a repeated word group bounded to 6 to keep the phrase compact.
_SECTION_FWD_RE = re.compile(
    r"""
    \b
    (                             # capture group 1: the phrase
      (?:[\w'`\-]+\s+){0,5}      # up to 5 leading words (each followed by a space)
      [\w'`\-]+                   # final word of phrase (no trailing space)
    )
    \s+section\s+in\s+            # " section in "
    ([\w][\w./\-]*)               # capture group 2: filename stem
    \.md\b                        # must end with .md
    """,
    re.VERBOSE | re.IGNORECASE,
)

# Possessive pattern: "<file>.md's <Phrase> section"
_SECTION_POSS_RE = re.compile(
    r"""
    \b([\w][\w./\-]*)             # capture group 1: filename stem
    \.md's\s+                     # ".md's "
    (                             # capture group 2: the phrase
      (?:[\w'`\-]+\s+){0,5}
      [\w'`\-]+
    )
    \s+section\b
    """,
    re.VERBOSE | re.IGNORECASE,
)


def _path_has_excluded_segment(path):
    """Return True if any path component is 'examples' or 'notes'."""
    parts = path.replace("\\", "/").split("/")
    return any(p in ("examples", "notes") for p in parts)


def _find_target_file(filename, source_dir, repo_root):
    """Resolve <filename>: try source_dir-relative first, then repo-root-relative."""
    rel_path = os.path.normpath(os.path.join(source_dir, filename))
    if os.path.isfile(rel_path):
        return rel_path
    root_path = os.path.normpath(os.path.join(repo_root, filename))
    if os.path.isfile(root_path):
        return root_path
    return None


_STOP_WORDS = frozenset({
    "a", "an", "the", "this", "that", "these", "those",
    "see", "read", "check", "load", "follow", "use", "find",
    "refer", "consult", "visit",
})


def _candidate_subphrases(phrase):
    """Yield candidate subphrases to try against a heading.

    Progressively strips leading stop-words so "See the Script tests" also
    tries "Script tests". Requires at least 2 words in each candidate to avoid
    single-word fragments accidentally matching unrelated headings.

    Example: "See the Script tests" yields
      "See the Script tests", "the Script tests", "Script tests"
    """
    words = phrase.split()
    seen = set()
    for begin in range(len(words)):
        remaining = words[begin:]
        if len(remaining) < 2:
            break
        sub = " ".join(remaining)
        if sub not in seen:
            seen.add(sub)
            yield sub


def _phrase_matches_heading(phrase, heading_text, heading_slug, vr_mod):
    """Return True if phrase (or any right-aligned subphrase after stripping
    leading stop-words) resolves to the given heading by slug or substring.

    This handles prose like "See the Script tests section in TESTING.md"
    where the intended phrase is "Script tests", not "See the Script tests".
    """
    for sub in _candidate_subphrases(phrase):
        # (a) GitHub slug equality
        if vr_mod.heading_to_slug(sub) == heading_slug:
            return True
        # (b) Case-insensitive substring
        if sub.lower() in heading_text.lower():
            return True
    return False


def _scan_file_for_section_refs(filepath, vr_mod, repo_root):
    """Scan one markdown file for anchored section references.

    Returns list of (lineno, phrase, target_filename, ok, reason).
    """
    try:
        with open(filepath, encoding="utf-8", errors="replace") as fh:
            content = fh.read()
    except OSError as exc:
        return [(0, "", filepath, False, f"cannot read file: {exc}")]

    source_dir = os.path.dirname(os.path.abspath(filepath))
    results = []
    in_fence = False

    for lineno, raw_line in enumerate(content.splitlines(), 1):
        stripped = raw_line.strip()

        # Track fenced code blocks
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue

        # Strip inline code spans before scanning
        line = vr_mod.strip_inline_code(raw_line)

        # Collect all (phrase, filename) candidates from this line
        candidates = []
        for m in _SECTION_FWD_RE.finditer(line):
            candidates.append((m.group(1).strip(), m.group(2) + ".md"))
        for m in _SECTION_POSS_RE.finditer(line):
            candidates.append((m.group(2).strip(), m.group(1) + ".md"))

        for phrase, filename in candidates:
            target_path = _find_target_file(filename, source_dir, repo_root)
            if target_path is None:
                results.append(
                    (lineno, phrase, filename, False,
                     f"target file not found: {filename!r} "
                     f"(tried relative to {source_dir} and {repo_root})")
                )
                continue

            try:
                with open(target_path, encoding="utf-8", errors="replace") as fh:
                    target_content = fh.read()
            except OSError as exc:
                results.append(
                    (lineno, phrase, filename, False,
                     f"cannot read {target_path}: {exc}")
                )
                continue

            headings = list(vr_mod.iter_headings(target_content))
            if any(_phrase_matches_heading(phrase, ht, slug, vr_mod) for ht, slug in headings):
                results.append((lineno, phrase, filename, True, "ok"))
            else:
                heading_texts = [ht for ht, _ in headings]
                results.append(
                    (lineno, phrase, filename, False,
                     f"phrase {phrase!r} not found in headings of {target_path}; "
                     f"headings: {heading_texts[:10]}")
                )

    return results


def run_section_check(repo_root, vr_mod, target_files=None):
    """Run Check A — section references.

    If target_files is given, scan only those files. Otherwise scan
    _repo_markdown(repo_root).

    Returns (failures, total_refs_checked).
    """
    if target_files is None:
        md_files = _repo_markdown(repo_root)
    else:
        md_files = list(target_files)

    failures = []
    total = 0

    for filepath in sorted(md_files):
        refs = _scan_file_for_section_refs(filepath, vr_mod, repo_root)
        total += len(refs)
        for lineno, phrase, filename, ok, reason in refs:
            if not ok:
                failures.append(
                    f"{filepath}:{lineno}: phrase {phrase!r} section in {filename!r} — {reason}"
                )

    return failures, total


# ---------------------------------------------------------------------------
# Mirror checks — Checks B (version) and C (description)
# ---------------------------------------------------------------------------

def _load_marketplace(marketplace_path):
    """Parse marketplace.json once. Returns (manifest_dict, error) — exactly one is None."""
    try:
        with open(marketplace_path, encoding="utf-8") as fh:
            return json.load(fh), None
    except (OSError, json.JSONDecodeError) as exc:
        return None, f"cannot load marketplace.json at {marketplace_path}: {exc}"


def _discover_plugin_jsons(repo_root):
    """Return every plugins/*/.claude-plugin/plugin.json path, sorted by plugin name."""
    plugin_json_files = []
    plugins_dir = os.path.join(repo_root, "plugins")
    if os.path.isdir(plugins_dir):
        for plugin_name in sorted(os.listdir(plugins_dir)):
            pj = os.path.join(plugins_dir, plugin_name, ".claude-plugin", "plugin.json")
            if os.path.isfile(pj):
                plugin_json_files.append(pj)
    return plugin_json_files


def _version_mismatch(pj_path, name, pj_value, market_value):
    return (
        f"{pj_path}: version mismatch for {name!r} — "
        f"plugin.json={pj_value!r}, marketplace.json={market_value!r}"
    )


def _description_mismatch(pj_path, name, pj_value, market_value):
    return (
        f"{pj_path}: description mismatch for {name!r}\n"
        f"  - plugin.json:    {pj_value!r}\n"
        f"  + marketplace.json: {market_value!r}"
    )


def run_mirror_check(field, marketplace, marketplace_path, plugin_json_files,
                     format_mismatch):
    """Shared engine for Checks B and C.

    Compares each plugin.json *field* against the matching entry in the
    already-parsed *marketplace* manifest. Any mismatch or missing entry =>
    FAIL, formatted by *format_mismatch*.

    Returns list of failure strings.
    """
    market_values = {
        entry.get("name"): entry.get(field)
        for entry in marketplace.get("plugins", [])
        if entry.get("name")
    }

    failures = []

    for pj_path in sorted(plugin_json_files):
        try:
            with open(pj_path, encoding="utf-8") as fh:
                pj = json.load(fh)
        except (OSError, json.JSONDecodeError) as exc:
            failures.append(f"cannot load {pj_path}: {exc}")
            continue

        name = pj.get("name")

        if not name:
            failures.append(f"{pj_path}: missing 'name' field")
            continue

        if name not in market_values:
            failures.append(
                f"{pj_path}: plugin {name!r} not found in marketplace.json "
                f"({marketplace_path})"
            )
        elif pj.get(field) != market_values[name]:
            failures.append(
                format_mismatch(pj_path, name, pj.get(field), market_values[name])
            )

    return failures


# ---------------------------------------------------------------------------
# Version-uniformity check — Check D
# ---------------------------------------------------------------------------

def run_version_uniformity_check(marketplace):
    """Run Check D — version uniformity.

    Asserts the single-version lockstep from docs/RELEASING.md: marketplace
    metadata.version and every plugin-entry version in the already-parsed
    *marketplace* manifest must be the identical string. Marketplace-only by
    design — Check B already pins each plugin.json to its entry, so B + D
    together enforce full lockstep while D stays cleanly testable with a
    --marketplace override.

    Returns list of failure strings.
    """
    # Collect (source label, version) across every version field in the manifest.
    seen = []

    meta_version = marketplace.get("metadata", {}).get("version")
    if meta_version is not None:
        seen.append(("marketplace.json metadata.version", meta_version))

    for entry in marketplace.get("plugins", []):
        name = entry.get("name")
        if name:
            seen.append((f"marketplace.json plugins[{name}]", entry.get("version")))

    distinct = {version for _, version in seen}
    if len(distinct) <= 1:
        return []

    # Lockstep broken — group sources by the version they carry for a clear report.
    by_version = {}
    for source, version in seen:
        by_version.setdefault(version, []).append(source)

    lines = [
        "version lockstep broken — marketplace metadata.version and all plugin "
        "entries must share one version (see docs/RELEASING.md); found:"
    ]
    for version in sorted(by_version, key=lambda v: (v is None, str(v))):
        lines.append(f"      {version!r}: {', '.join(by_version[version])}")
    return ["\n".join(lines)]


# ---------------------------------------------------------------------------
# Check E — skill and agent references
# ---------------------------------------------------------------------------

# `plugin:name`, both halves kebab-case. Deliberately loose: the prefix filter in
# run_skill_ref_check, not this pattern, is what decides which matches are
# references at all.
_SKILL_REF_RE = re.compile(r"\b([a-z][a-z0-9]*(?:-[a-z0-9]+)*):([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\b")

# docs/REVIEWING.md marks a deliberately-wrong name with this, and it must stay wrong.
_COUNTEREXAMPLE_MARKER = "❌"


def _local_plugin_names(repo_root):
    """Plugin directory names this repo ships, i.e. the prefixes Check E owns."""
    plugins_dir = os.path.join(repo_root, "plugins")
    if not os.path.isdir(plugins_dir):
        return set()
    return {
        name for name in os.listdir(plugins_dir)
        if os.path.isdir(os.path.join(plugins_dir, name))
    }


def _skill_ref_resolves(repo_root, plugin, name):
    """True when plugin:name names a skill directory or an agent file that exists."""
    skill = os.path.join(repo_root, "plugins", plugin, "skills", name, "SKILL.md")
    agent = os.path.join(repo_root, "plugins", plugin, "agents", f"{name}.md")
    return os.path.isfile(skill) or os.path.isfile(agent)


def _git_markdown(repo_root):
    """Markdown files of _git_files, or None where it gives None."""
    listed = _git_files(repo_root)
    return None if listed is None else [p for p in listed if p.endswith(".md")]


def _git_files(repo_root):
    """Files git tracks or would track, or None when repo_root is not the top of a git checkout.

    Asking git is what keeps the scan to this tree's own sources. Walking the
    filesystem also reads whatever happens to sit under the root but belongs to
    something else — a sibling checkout under .claude/worktrees/ holding an older
    state, a scratch directory covered by a global gitignore, a build output tree
    — and a stale reference in any of them would fail a check about this tree.
    git lists no file inside a nested checkout and no ignored file, but it does
    list a new doc not yet added, so a broken reference fails before it is staged.

    A root inside a checkout that does not track it is not a checkout of its own,
    so it gets None and the caller walks it. A tracked file gone from disk is
    left out, and an unmerged path, which git lists once per stage, is listed once.
    """
    try:
        top = subprocess.run(
            ["git", "-C", repo_root, "rev-parse", "--show-toplevel"],
            capture_output=True, text=True, check=True).stdout.strip()
        listed = subprocess.run(
            ["git", "-C", repo_root, "ls-files", "-z", "--cached", "--others",
             "--exclude-standard"],
            capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    if os.path.realpath(top) != os.path.realpath(repo_root):
        return None
    paths = {os.path.join(repo_root, os.fsdecode(p))
             for p in listed.split(b"\0") if p}
    return sorted(p for p in paths if os.path.isfile(p))


def _walked_markdown(repo_root):
    """Markdown files under repo_root, for a tree git does not track."""
    found = []
    for dirpath, dirnames, filenames in os.walk(repo_root):
        dirnames[:] = [d for d in dirnames if d not in (".git", ".tasks", "node_modules", "output")]
        if _path_has_excluded_segment(os.path.relpath(dirpath, repo_root)):
            continue
        found.extend(os.path.join(dirpath, f) for f in filenames if f.endswith(".md"))
    return found


def _repo_markdown(repo_root):
    """Markdown files of this tree that Checks A and E scan.

    The files git lists; --repo-root may name a tree git does not track, so fall
    back to a walk there. examples/ and notes/ are left out, matched on the path
    below repo_root: a fixture there is deliberately wrong, and a scan that read
    it would fail on the very file written to prove a check fails.
    """
    found = _git_markdown(repo_root)
    if found is None:
        found = _walked_markdown(repo_root)
    return [p for p in found
            if not _path_has_excluded_segment(os.path.relpath(p, repo_root))]


def _layout_folders(overview_path):
    """The plugin-root folders the "Plugin directory layout" block of OVERVIEW.md lists, or None."""
    try:
        with open(overview_path, encoding="utf-8") as fh:
            text = fh.read()
    except OSError:
        return None
    section = re.search(r"^## Plugin directory layout\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    block = section and re.search(r"^```[^\n]*\n(.*?)^```", section.group(1), re.M | re.S)
    if not block:
        return None
    return set(re.findall(r"^  ([^\s/]+)/", block.group(1), re.M))


def _plugin_root_folders(repo_root):
    """(plugin, folder) for each folder at a plugin's root that holds a file git lists, else any folder."""
    plugins_dir = os.path.join(repo_root, "plugins")
    listed = _git_files(repo_root)
    if listed is None:
        return {(plugin, folder)
                for plugin in os.listdir(plugins_dir)
                if os.path.isdir(os.path.join(plugins_dir, plugin))
                for folder in os.listdir(os.path.join(plugins_dir, plugin))
                if os.path.isdir(os.path.join(plugins_dir, plugin, folder))}
    found = set()
    for path in listed:
        parts = os.path.relpath(path, plugins_dir).split(os.sep)
        if len(parts) > 2 and parts[0] != "..":
            found.add((parts[0], parts[1]))
    return found


def run_layout_check(repo_root):
    """Run Check F — plugin-root layout. Returns list of failure strings."""
    if not os.path.isdir(os.path.join(repo_root, "plugins")):
        return []
    overview = os.path.join(repo_root, "docs", "OVERVIEW.md")
    allowed = _layout_folders(overview)
    if allowed is None:
        return [f"{overview}: no code block under '## Plugin directory layout' to check plugin roots against"]
    return [
        f"plugins/{plugin}/{folder}/: the Plugin directory layout in docs/OVERVIEW.md lists no "
        f"{folder}/ (a file one skill owns sits under that skill: docs/CODING.md, "
        f"Locating a plugin's own files at runtime)"
        for plugin, folder in sorted(_plugin_root_folders(repo_root))
        if folder not in allowed
    ]


# ---------------------------------------------------------------------------
# Check H — calls of another plugin's skill
# ---------------------------------------------------------------------------

# A paragraph, a list item or a table row: a new one starts at a blank line, a list marker,
# a heading, a table row or a code fence. Fenced text is checked in blocks of its own, as a
# template in a fence is text another agent reads, while a command there names no call.
_BLOCK_START = re.compile(r"^\s*$|^\s*(?:[-*]|\d+\.)\s|^#|^\s*\||^\s*(?:```|~~~)")
_STEP_NUMBER = re.compile(r"\bits\s+steps?\s+\d", re.IGNORECASE)
# Quotes pair left to right, across a wrapped line too; a phrase is a quote of two words or
# more, compared with its whitespace collapsed.
_QUOTED = re.compile(r'"([^"]*)"')


def _blocks(lines):
    """(first line number, text) of each paragraph, list item or table row."""
    blocks, start, current = [], 1, []
    for lineno, line in enumerate(lines, 1):
        if _BLOCK_START.match(line) and current:
            blocks.append((start, "".join(current)))
            current = []
        if not current:
            start = lineno
        if line.strip():
            current.append(line)
    if current:
        blocks.append((start, "".join(current)))
    return blocks


def _read(path, repo_root, failures):
    """The text of a file, or None with a failure where it cannot be read as UTF-8."""
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    except (OSError, UnicodeDecodeError) as exc:
        failures.append(f"{os.path.relpath(path, repo_root)}: cannot read ({exc})")
        return None


def run_cross_plugin_call_check(repo_root):
    """Run Check H — calls of another plugin's skill. Returns list of failure strings.

    "its step <n>" counts for every skill of another plugin the block names, as the
    check cannot tell which noun "its" stands for; a quoted phrase counts for each
    such skill whose folder, or whose plugin's shared references/, holds it.
    """
    local = _local_plugin_names(repo_root)
    plugins_dir = os.path.join(repo_root, "plugins")
    markdown = [p for p in sorted(_repo_markdown(repo_root))
                if not os.path.relpath(p, plugins_dir).startswith("..")]
    failures, texts = [], {}

    def target_text(plugin, name):
        if (plugin, name) not in texts:
            roots = [os.path.join(plugins_dir, plugin, "skills", name) + os.sep,
                     os.path.join(plugins_dir, plugin, "references") + os.sep]
            texts[(plugin, name)] = " ".join(" ".join(
                (_read(p, repo_root, failures) or "").split()) for p in markdown if p.startswith(tuple(roots)))
        return texts[(plugin, name)]

    for path in markdown:
        caller = os.path.relpath(path, plugins_dir).split(os.sep)[0]
        text = _read(path, repo_root, failures)
        if text is None:
            continue
        for start, block in _blocks(text.splitlines(keepends=True)):
            targets = {(plugin, name) for plugin, name in _SKILL_REF_RE.findall(block)
                       if plugin in local and plugin != caller
                       and os.path.isfile(os.path.join(plugins_dir, plugin, "skills", name, "SKILL.md"))}
            if not targets:
                continue
            named = {m.start(): sorted(targets) for m in _STEP_NUMBER.finditer(block)}
            for m in _QUOTED.finditer(block):
                words = m.group(1).split()
                if len(words) < 2:
                    continue
                holders = sorted(t for t in targets if " ".join(words) in target_text(*t))
                if holders:
                    named[m.start()] = holders
            for offset, holders in sorted(named.items()):
                lineno = start + block.count("\n", 0, offset)
                failures.append(
                    f"{os.path.relpath(path, repo_root)}:{lineno}: names a step or the words of "
                    f"{' or '.join(f'{p}:{n}' for p, n in holders)}; say in plain words what the "
                    f"call wants (docs/CODING.md, Portability)")
    return failures


BARE_CONFIG_DIR = re.compile(r"~/\.claude\b")


def run_config_path_check(repo_root):
    """Run Check G — Claude Code config path. Returns list of failure strings."""
    plugins_dir = os.path.join(repo_root, "plugins")
    if not os.path.isdir(plugins_dir):
        return []
    listed = _git_files(repo_root)
    if listed is None:
        listed = [os.path.join(d, f) for d, _, files in os.walk(plugins_dir) for f in files]
    failures = []
    for path in sorted(p for p in listed if not os.path.relpath(p, plugins_dir).startswith("..")):
        try:
            with open(path, encoding="utf-8") as fh:
                lines = fh.readlines()
        except (OSError, UnicodeDecodeError):
            continue
        failures.extend(
            f"{os.path.relpath(path, repo_root)}:{n}: names ~/.claude; build the path from "
            f"${{CLAUDE_CONFIG_DIR:-$HOME/.claude}} (docs/CODING.md, Portability)"
            for n, line in enumerate(lines, 1) if BARE_CONFIG_DIR.search(line))
    return failures


def run_skill_ref_check(repo_root, target_files=None):
    """Run Check E — skill and agent references. Returns list of failure strings."""
    local = _local_plugin_names(repo_root)
    if not local:
        return []

    if target_files is None:
        target_files = _repo_markdown(repo_root)

    failures = []
    for path in sorted(target_files):
        try:
            with open(path, encoding="utf-8") as fh:
                lines = fh.readlines()
        except OSError as exc:
            failures.append(f"{os.path.relpath(path, repo_root)}: cannot read ({exc})")
            continue

        for lineno, line in enumerate(lines, 1):
            if _COUNTEREXAMPLE_MARKER in line:
                continue
            for plugin, name in _SKILL_REF_RE.findall(line):
                if plugin not in local:
                    continue
                if _skill_ref_resolves(repo_root, plugin, name):
                    continue
                rel = os.path.relpath(path, repo_root)
                failures.append(
                    f"{rel}:{lineno}: {plugin}:{name} resolves to no skill "
                    f"(plugins/{plugin}/skills/{name}/SKILL.md) "
                    f"or agent (plugins/{plugin}/agents/{name}.md)")
    return failures


# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------

def _parse_args(argv):
    parser = argparse.ArgumentParser(
        description="Validate internal cross-references and version mirrors.",
    )
    parser.add_argument(
        "repo_root_pos", nargs="?", metavar="REPO_ROOT", default=None,
        help="repo root (positional alternative to --repo-root)")
    parser.add_argument(
        "--repo-root", dest="repo_root", default=None,
        help="repo root (default: this script's repository)")
    parser.add_argument(
        "--check-sections", nargs="+", metavar="FILE", default=None,
        help="scan only these markdown files for Check A (default: full repo scan)")
    parser.add_argument(
        "--check-versions", nargs="+", metavar="PLUGIN_JSON", default=None,
        help="check only these plugin.json files for Checks B/C (default: discover all)")
    parser.add_argument(
        "--marketplace", default=None,
        help="marketplace.json to check against (default: <repo-root>/.claude-plugin/marketplace.json)")
    parser.add_argument("--skip-sections", action="store_true",
                        help="skip Check A entirely")
    parser.add_argument("--skip-versions", action="store_true",
                        help="skip Check B entirely")
    parser.add_argument("--skip-descriptions", action="store_true",
                        help="skip Check C entirely")
    parser.add_argument("--skip-uniformity", action="store_true",
                        help="skip Check D entirely")
    parser.add_argument(
        "--check-skill-refs", nargs="+", metavar="FILE", default=None,
        help="scan only these markdown files for Check E (default: full repo scan)")
    parser.add_argument("--skip-skill-refs", action="store_true",
                        help="skip Check E entirely")
    parser.add_argument("--skip-layout", action="store_true",
                        help="skip Check F entirely")
    parser.add_argument("--skip-config-path", action="store_true",
                        help="skip Check G entirely")
    parser.add_argument("--skip-cross-plugin-calls", action="store_true",
                        help="skip Check H entirely")
    args = parser.parse_args(argv)

    if args.repo_root is None:
        args.repo_root = args.repo_root_pos if args.repo_root_pos else _REPO_ROOT
    return args


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main():
    args = _parse_args(sys.argv[1:])

    repo_root = os.path.abspath(args.repo_root)

    if not os.path.isdir(repo_root):
        print(f"Error: repo root {repo_root!r} is not a directory", file=sys.stderr)
        sys.exit(1)

    # Load the heading-scan/slug utilities from validate-routes.py
    try:
        vr_mod = _load_validate_routes()
    except Exception as exc:
        print(f"Error: cannot load validate-routes.py: {exc}", file=sys.stderr)
        sys.exit(1)

    all_failures = []

    # ------------------------------------------------------------------
    # Check A — section references
    # ------------------------------------------------------------------
    if args.skip_sections:
        print("CHECK A — section references: SKIPPED")
    else:
        section_failures, section_total = run_section_check(
            repo_root,
            vr_mod,
            target_files=args.check_sections,
        )

        if section_failures:
            print("CHECK A — section references: FAILED")
            for f in section_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(section_failures)
        else:
            if section_total == 0 and args.check_sections is None:
                # A no-op scanner must not be confused with a passing scanner.
                # The acceptance criterion requires >=1 real reference be resolved.
                print(
                    "CHECK A — section references: WARNING — no anchored section references "
                    "found in the repo; verify the scanner is matching real patterns"
                )
            else:
                print(
                    f"CHECK A — section references: PASS "
                    f"({section_total} reference(s) resolved OK)"
                )

    # ------------------------------------------------------------------
    # Checks B, C, D share one parsed marketplace.json and one plugin.json
    # discovery pass.
    # ------------------------------------------------------------------
    marketplace_path = args.marketplace or os.path.join(
        repo_root, ".claude-plugin", "marketplace.json")
    marketplace, load_error = _load_marketplace(marketplace_path)
    if args.check_versions is not None:
        plugin_json_files = args.check_versions
    else:
        plugin_json_files = _discover_plugin_jsons(repo_root)

    mirror_checks = [
        ("CHECK B — version mirror", args.skip_versions, "version", _version_mismatch),
        ("CHECK C — description mirror", args.skip_descriptions, "description",
         _description_mismatch),
    ]
    for label, skipped, field, format_mismatch in mirror_checks:
        if skipped:
            print(f"{label}: SKIPPED")
            continue
        if load_error:
            failures = [load_error]
        else:
            failures = run_mirror_check(
                field, marketplace, marketplace_path, plugin_json_files,
                format_mismatch,
            )
        if failures:
            print(f"{label}: FAILED")
            for f in failures:
                print(f"  FAIL: {f}")
            all_failures.extend(failures)
        else:
            print(f"{label}: PASS")

    # ------------------------------------------------------------------
    # Check D — version uniformity
    # ------------------------------------------------------------------
    if args.skip_uniformity:
        print("CHECK D — version uniformity: SKIPPED")
    else:
        if load_error:
            uniformity_failures = [load_error]
        else:
            uniformity_failures = run_version_uniformity_check(marketplace)

        if uniformity_failures:
            print("CHECK D — version uniformity: FAILED")
            for f in uniformity_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(uniformity_failures)
        else:
            print("CHECK D — version uniformity: PASS")

    # ------------------------------------------------------------------
    # Check E — skill and agent references
    # ------------------------------------------------------------------
    if args.skip_skill_refs:
        print("CHECK E — skill and agent references: SKIPPED")
    else:
        ref_failures = run_skill_ref_check(repo_root, args.check_skill_refs)

        if ref_failures:
            print("CHECK E — skill and agent references: FAILED")
            for f in ref_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(ref_failures)
        else:
            print("CHECK E — skill and agent references: PASS")

    # ------------------------------------------------------------------
    # Check F — plugin-root layout
    # ------------------------------------------------------------------
    if args.skip_layout:
        print("CHECK F — plugin-root layout: SKIPPED")
    else:
        layout_failures = run_layout_check(repo_root)

        if layout_failures:
            print("CHECK F — plugin-root layout: FAILED")
            for f in layout_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(layout_failures)
        else:
            print("CHECK F — plugin-root layout: PASS")

    # ------------------------------------------------------------------
    # Check G — Claude Code config path
    # ------------------------------------------------------------------
    if args.skip_config_path:
        print("CHECK G — Claude Code config path: SKIPPED")
    else:
        config_failures = run_config_path_check(repo_root)

        if config_failures:
            print("CHECK G — Claude Code config path: FAILED")
            for f in config_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(config_failures)
        else:
            print("CHECK G — Claude Code config path: PASS")

    # ------------------------------------------------------------------
    # Check H — calls of another plugin's skill
    # ------------------------------------------------------------------
    if args.skip_cross_plugin_calls:
        print("CHECK H — calls of another plugin's skill: SKIPPED")
    else:
        call_failures = run_cross_plugin_call_check(repo_root)

        if call_failures:
            print("CHECK H — calls of another plugin's skill: FAILED")
            for f in call_failures:
                print(f"  FAIL: {f}")
            all_failures.extend(call_failures)
        else:
            print("CHECK H — calls of another plugin's skill: PASS")

    # ------------------------------------------------------------------
    # Summary
    # ------------------------------------------------------------------
    if all_failures:
        print(f"\n{len(all_failures)} check(s) failed.")
        sys.exit(1)
    else:
        print("\nAll checks passed.")
        sys.exit(0)


if __name__ == "__main__":
    main()
