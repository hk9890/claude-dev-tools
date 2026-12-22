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

Slow code often does a second job that nobody wrote down. Before you remove or replace a wait, a call, a limit, a copy or a check, list what it **provided**: parallel work, order, a time limit, the choice of the correct object, a stable layout, stored state that a later run reads. Then test each item on the final build, with a case that fails if the item is gone. Where a test fails, restore the item, or ask the user to accept the loss.

## 3. An honest result

The **final build** is the one after the last edit, merge or rebase. Measure the target in several runs before the first change, and again on the final build, with the same workload, one that runs the changed code. Where a merge or rebase brought in other changes, take the "before" again from the new base.

Report the difference with the number of runs and their spread; one inside the spread is no gain. Beside it, name each outlier, each run that disagrees, each cost that went up, and each part you did not test, the real program included where you measured a stand-in.

**Done when** the target is named, each thing the old code provided passes its test on the final build, or the user accepted its loss, or it is reported as not tested, with the reason, and each "after" number in the report comes from a run of the final build.
