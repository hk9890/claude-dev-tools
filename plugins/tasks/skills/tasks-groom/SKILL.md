---
name: tasks-groom
description: "Find what has rotted in the open issues and propose fixes."
user-invocable: true
disable-model-invocation: true
argument-hint: "[scope]"
---

# Groom the tracker

Call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session.

Walk the open issues and report what has rotted against the store's standard: bodies that no longer
meet it, duplicates, blocking edges that are not real ordering constraints, and issues whose context
no longer exists. A doc (type `doc`) gets every check, with one body check in place of the store's
standard: text a cold reader cannot follow, claims that are no longer true, and text that changes
nothing. A doc stays open when the work it describes is done. Judge whether each open issue other
than a doc is real and worth doing: list those that are not, each with a one-line reason. Check
every finding, these verdicts included, and the tracker change you propose for it against the code
and the tracker as they stand now, and try to refute both. Report only the findings that survive,
each with its evidence, the branch and commit you checked, and that change; replace a change that
fails with one that passes. List apart, with the reason, each finding you can neither confirm nor
refute, then count the issues still judged real and worth doing. Change only the tracker, and only
once I approve. $ARGUMENTS narrows the set — with no argument, everything open.
