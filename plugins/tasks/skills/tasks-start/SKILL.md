---
name: tasks-start
description: "Claim a task and brief me on what it asks for."
user-invocable: true
disable-model-invocation: true
argument-hint: "[task-id]"
---

# Start a task

Call the Skill tool with `tasks:tasks-core`, even where it loaded earlier in this session.

Claim $ARGUMENTS, mark it in progress, and brief me on what it asks for. With no argument, propose
one from the ready queue and claim it once I agree.

For a task with the label `kind:park`, follow this in place of the claim above. A park asks for
its session back, and its summary is the fallback for when the session cannot come back.
`<park-id>` is the task's id; its Session, Project and Directory lines are the `<id>`, `<project>`
and `<dir>` of the resume.

1. Where `<id>` equals `${CLAUDE_SESSION_ID}`, this session is the parked one and already runs:
   close the park with that reason, and stop.
2. Where the park is already in progress, another agent holds it: report that, and stop.
3. Where `revier:revier` is not in the available skills, report that the park needs revier to
   resume, leave the park open, and stop.
4. Mark the park in progress. Where this run stops before step 6 or 7 ends, the park stays in
   progress: tell the user to reopen it with `taskmgr update <park-id> --status open`.
5. Call the Skill tool with `revier:revier`, even where it loaded earlier in this session, and ask
   it to resume Claude Code session `<id>` in project `<project>`, in directory `<dir>`. Done when
   revier reports that it resumed the session in a new tab at an address, or reports why it did not
   resume it.
6. Where revier resumed the session in a new tab, close the park with a reason that names the
   address, and stop. Where revier reports that it found no transcript of the session, or that
   the directory does not exist, go to step 7; a resume that failed in a new tab is not this
   case. On any other report, such as a session that runs elsewhere or a project with no open
   window, run `taskmgr update <park-id> --status open`, comment the cause on the park, with the
   address where there is one, report it, and stop.
7. The fallback: close the park with a reason that names this session, then continue from the
   summary in this session.
