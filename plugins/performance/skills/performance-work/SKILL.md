---
name: performance-work
description: "Performance work held to three rules: the right target, nothing lost, an honest result."
user-invocable: true
disable-model-invocation: true
argument-hint: "[what-is-slow]"
---

**Improve the speed, memory use or scaling of:** $ARGUMENTS

With no argument, take the performance problem under discussion; where there is none, ask what is slow.

## 1. The right target

Before the first change, name the **target**: the operation the user waits for or that uses too much, and the moment in it that counts, such as the first output or the complete result. Take it from the request and from records of real use. Where two targets fit and lead to different work, ask the user which one counts.

## 2. Nothing lost

Slow code often does a second job that nobody wrote down. Before you remove or replace a wait, a call, a limit, a copy or a check, list what it **provided**: parallel work, order, a time limit, the choice of the correct object, a stable layout, stored state that a later run reads. Then test each item on the new code, with a case that fails if the item is gone.

## 3. An honest result

Measure the target before the first change and again on the final build, after the last edit, merge or rebase. Use the same workload for both, one that runs the changed code.

Report the difference with the number of runs and their spread; one inside the spread is no gain. Beside it, name each outlier, each run that disagrees, each cost that went up, and each part you did not test, the real program included where you measured a stand-in.

**Done when** the target is named, each thing the old code provided has a test result or is reported as lost, and each "after" number in the report comes from a run of the final build.
