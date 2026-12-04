---
name: tasks-core
description: "taskmgr: its commands and the store's conventions."
when_to_use: "Use before any work on a taskmgr issue: filing, picking, writing a body, progress, closing. Triggers on 'taskmgr', 'the tracker', 'the backlog', a taskmgr id (a lowercase prefix, a dash and six random base36 characters: 'abc-y9gcem'). Not for writing a SKILL.md (`instruction-writing:writing-skills`) or a project doc (`instruction-writing:writing-project-docs`); a task body or tracker-held design page about either stays here."
allowed-tools: Bash(taskmgr *)
---

# taskmgr

!`taskmgr commands tree >/dev/null 2>&1 && taskmgr guide 2>/dev/null || echo "STOP: taskmgr v0.11.0 or later is not on PATH, so the guide did not print. Read <base directory for this skill>/references/troubleshooting.md and follow it."`

Read each `taskmgr guide` topic whole, never cut by `head`, `tail` or any other filter: where a topic says this store adds rules, they come after taskmgr's text.

## Status before implementation

Before the first edit that implements an issue, run `taskmgr update <id> --status in_progress`: the status tells the user and every other session that the issue is taken. A session that hands the implementation to a subagent or a workflow sets the status itself, before the hand-off.
