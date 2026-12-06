---
name: go-standard
description: "The Go tooling standard: tool pins, mise tasks, lint, test tiers, CI and release rules for a Go module."
when_to_use: "Use before an edit to the tooling of a Go module: the golangci-lint config, the .mise.toml tools or tasks, a CI or release workflow, the test tiers, the depguard rules. Triggers on 'Go lint config', 'add a mise task to the Go project', 'Go CI workflow', 'goreleaser config'. Also loaded by name when a project's AGENTS.md routes an edit to it. Not for a check of the whole project (`/go-dev:go-audit`), a setup to the standard (`/go-dev:go-setup`), or import rules from the layer docs (`/go-dev:go-arch-rules`)."
---

**Hold a tooling edit of a Go module to the standard.**

Read `<base directory for this skill>/../../references/standard.md` before the edit. The `../..` is the plugin-root layout: `go-audit`, `go-setup` and `go-arch-rules` read the same file.

Make the edit meet every rule of that file that it touches.

Done when each rule the edit touches is met, or the edit keeps a documented project choice and you name it to the user.
