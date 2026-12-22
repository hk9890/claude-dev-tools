---
name: project-exec-testing
description: "Run the project's tests the way the project itself defines them."
user-invocable: true
disable-model-invocation: true
argument-hint: "[what-to-test]"
---

**Run the tests.** Scope: $ARGUMENTS

Follow the project's own testing flow exactly. Do not invent commands, frameworks, or steps — if the project defines no testing flow, do nothing and report that testing is not configured for this project. A flow counts as defined only if stated in the project's docs (CLAUDE.md/AGENTS.md routing, the private routing CLAUDE.local.md imports, README) or config (task-runner scripts, CI); check those before reporting not configured.

With no scope, run the project's full test suite.

If a given scope fits more than one way to test, or no scope is given and the project does not say which run is its full suite, ask the user which one to run.

Report faithfully: what ran, pass/fail, and anything skipped.
