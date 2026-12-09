---
name: tasks-handover
description: "Hand this session's work to a new agent through a tracker handover. To resume this same session later, use /tasks:tasks-park."
user-invocable: true
disable-model-invocation: true
argument-hint: "[what-to-cover]"
---

# Hand this session over

Call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session.

Record this session's state in the tracker as a handover document: what was done, what is in
flight, and what whoever picks it up next needs to know. Tell that reader that each claim held
when the document was filed and may have changed since, so the reader checks branches, PRs and
issues before acting on a claim. $ARGUMENTS names what to cover — with no argument, the whole session.
