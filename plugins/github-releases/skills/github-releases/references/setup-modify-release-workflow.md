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

Execute every command you documented. A release guide nobody ran is worse than no guide,
because the next release will trust it:

```bash
# Verify build works
<build-command>  # e.g., npm run build
# Check: Did it succeed? Output created?

# Verify tests work
<test-command>   # e.g., npm test
# Check: Do tests run? What's the result?

# Verify version files exist
ls -la <version-files>  # e.g., package.json src/version.ts
# Check: Do files exist?

# Verify workflow exists (if applicable)
ls -la .github/workflows/release.yml
# Check: Does file exist?
```

**If a verification fails:**
1. Report to user what failed
2. Ask how to fix it
3. Update RELEASING.md with correct information
4. Re-verify

Mark the task complete only when every documented command ran and succeeded.

## Update Process

### 1. Check Current RELEASING.md

Verify all required sections exist:

```bash
# Check for required sections
grep -i "## Build" docs/RELEASING.md
grep -i "## Test" docs/RELEASING.md
grep -i "## Version" docs/RELEASING.md
grep -i "## Release" docs/RELEASING.md
grep -i "## Verif" docs/RELEASING.md
```

### 2. Verify Current Information

**Execute all commands in RELEASING.md:**

```bash
# Run build command from RELEASING.md
<build-command-from-file>
# Check: Does it still work?

# Run every test command from RELEASING.md
<test-command-from-file>
# Check: Do they still work? Are there new tests not documented?

# Check version files from RELEASING.md
ls -la <version-files-from-file>
# Check: Do files still exist? Are there new version files?

# Check release commands from RELEASING.md
# Check: Are they still accurate? Has workflow changed?
```

### 3. Detect Changes in Project

**Compare the current project to RELEASING.md.** Look in the same places as Creation step 1 for what the guide does not cover yet: new test suites, changed build commands, new files that carry the version, and changes to the release workflow (`git log` on the CI workflow directory).

### 4. Ask User for Confirmation

Report which documented commands and files still hold and what is missing or wrong, and propose each update.

**Update the file only after the user confirms.**

### 5. Update RELEASING.md

Apply approved updates.

### 6. Re-Verify

Execute every documented command again to confirm the updated guide still holds:

```bash
# Run all documented commands
<build-command>
<all-test-commands>
# Check version files exist
# Verify workflow exists
```

Mark the task complete only when every re-verified command succeeds.

