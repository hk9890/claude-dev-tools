---
name: ts-standard
description: "The ts-dev standard: the tools and techniques of every Bun + TypeScript project."
when_to_use: "Use before an edit to the tooling of a Bun + TypeScript project: the mise config tools, package.json scripts, tsconfig, the ESLint config, `.dependency-cruiser.cjs`, the test layout, the build, or a CI or dependency audit workflow. Triggers on 'the TypeScript tooling standard'. Also loaded by name when a project's AGENTS.md routes an edit to it. Not for checking a whole project (`/ts-dev:ts-audit`), bringing one to the standard (`/ts-dev:ts-setup`), or deriving import rules from the docs (`/ts-dev:ts-arch-rules`)."
---

**Hold a tooling edit to the standard.**

Read `<base directory for this skill>/../../references/standard.md` before the edit. The `../..` is the plugin-root layout: `ts-audit`, `ts-setup` and `ts-arch-rules` read the same file. Where the file is missing, stop and tell the user.

Make the edit meet each rule of that file that it touches. Where the project's own docs give a reason to depart from a rule, follow the docs and name the rule id and the doc.

Done when each rule the edit touches is met, or its departure names the project doc that gives the reason.
