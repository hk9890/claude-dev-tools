---
name: ts-standard
description: "The ts-dev tooling standard for Bun + TypeScript projects."
when_to_use: "Use before an edit to the tooling of a Bun + TypeScript project: tsconfig, the ESLint config, `.mise.toml` tools, package.json scripts, bunfig.toml, a CI, audit or release workflow, the test layout, or `.dependency-cruiser.cjs`. Triggers on 'the TypeScript tooling standard'. Also loaded by name when a project's AGENTS.md routes an edit to it. Not for checking a whole project (`/ts-dev:ts-audit`), bringing one to the standard (`/ts-dev:ts-setup`), or deriving import rules from the docs (`/ts-dev:ts-arch-rules`)."
---

**Hold a tooling edit to the standard.**

Read `<base directory for this skill>/../../references/standard.md` before the edit. The `../..` is the plugin-root layout: `ts-audit`, `ts-setup` and `ts-arch-rules` read the same file.

Make the edit meet every rule of that file that it touches. A project doc that states another rule with a reason overrides a `should` rule: name the rule id and the doc. Where the edit must break a `must` rule, stop and tell the user which rule and why, before the edit.

Done when each rule the edit touches is met, a `should` departure cites its project doc, or the user approved a `must` departure.
