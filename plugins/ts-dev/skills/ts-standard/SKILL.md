---
name: ts-standard
description: "The ts-dev standard: the tools and techniques of every Bun + TypeScript project."
when_to_use: "Use before planning or making an edit to a Bun + TypeScript project's mise config, package.json scripts, tsconfig.json, eslint.config.*, .dependency-cruiser.cjs or .github/workflows/. Also loaded by name when a project's AGENTS.md routes an edit of its Bun + TypeScript tooling to it. Not for checking a whole project (`/ts-dev:ts-audit`), bringing one to the standard (`/ts-dev:ts-setup`), or deriving import rules from the docs (`/ts-dev:ts-arch-rules`)."
---

**Hold a tooling edit to the standard.**

Read all lines of `<base directory for this skill>/../../references/standard.md` with the Read tool before you plan the edit. The `../..` is the plugin-root layout: `ts-audit`, `ts-setup` and `ts-arch-rules` read the same file. Where the file is missing, stop and tell the user.

Make the edit meet each rule of that file that it touches. Where the project's own docs give a reason to depart from a rule, follow the docs and name the rule id and the doc.

Done when each rule the edit touches is met, or its departure names the project doc that gives the reason.
