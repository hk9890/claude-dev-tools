# Setup or Modify Release Workflow

Guide for creating or updating `docs/RELEASING.md`.

## Overview

**Step 1:** Check if `docs/RELEASING.md` exists
- If **NO** → Run **Creation Process**
- If **YES** → Run **Update Process**

## RELEASING.md Required Sections

The file needs these sections:

1. **Build** - How to build the project
2. **Tests** - All test commands (unit, integration, e2e)
3. **Version Files** - Which files contain version numbers, and how each is updated (by hand or by a tool)
4. **Release Steps** - Exact commands to release
5. **Verification** - How to verify the release succeeded and, where the release publishes a package, that it installs

Optional but recommended:
- Prerequisites (dependencies, auth setup)
- Pre-Release Checklist
- Post-Release Steps
- Rollback Procedure

## Creation Process

### 1. Analyze Project

Find each answer to the required sections in the project itself: its build manifests, task runners, and CI workflows, in whatever ecosystem the project uses.

### 2. Ask User for Confirmation

Present what you found for each required section, with the file or command you found it in, and ask the user to add commands, test suites or version-file locations you missed.

**Write the file only after the user confirms the findings.**

If user says something is wrong or missing, ask for corrections. Where several candidates
exist — two build commands, a handful of test scripts — ask which one the release uses
rather than picking one yourself.

### 3. Create RELEASING.md

Write `docs/RELEASING.md` with confirmed information.

### 4. Verify Information

Execute the documented build, test and lint commands, and the read-only commands that work
before the next release exists. Check every other command, such as a version bump, tag, push,
publish, release or rollback (`gh release delete`), by reading it against the project's scripts
and CI workflows: running it changes the repository, a registry or a release. A release guide
nobody checked is worse than no guide, because the next release will trust it.

Check that the build produces its output, every test suite runs and passes, and each version
file and CI workflow the guide names exists.

**If a verification fails:**
1. Report to user what failed
2. Ask how to fix it
3. Update RELEASING.md with correct information
4. Re-verify

Mark the task complete only when each command to execute ran and succeeded, and every other documented command was checked against the project.

## Update Process

### 1. Check Current RELEASING.md

Read `docs/RELEASING.md` in full and check that it covers each required section, whatever its headings are called.

### 2. Verify Current Information

**Execute or read each command in RELEASING.md, as [Creation step 4](#4-verify-information) says.**

Check that the build and every test suite still succeed, each version file still exists, and
the commands you only read still match the project's scripts and CI workflows.

### 3. Detect Changes in Project

**Compare the current project to RELEASING.md.** Look in the same places as Creation step 1 for what the guide does not cover yet: new test suites, changed build commands, new files that carry the version, and changes to the release workflow (`git log` on the CI workflow directory).

### 4. Ask User for Confirmation

Report which documented commands and files still hold and what is missing or wrong, and propose each update.

**Update the file only after the user confirms.**

### 5. Update RELEASING.md

Apply approved updates.

### 6. Re-Verify

Execute or read each command that step 5 added or changed, as in step 2. Check that each version file and workflow it added exists.

Mark the task complete only when each of these checks succeeds.
