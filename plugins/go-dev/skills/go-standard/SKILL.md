---
name: go-standard
description: "The Go standard: the tools and techniques every Go project uses, for an edit to its tooling."
when_to_use: "Use before an edit to the tooling of a Go project: the .mise.toml tools or tasks, the golangci-lint config, the depguard rules, the test tiers, the CI, vulnerability-scan or GoReleaser config. Triggers on 'Go lint config', 'add a mise task to the Go project', 'Go CI workflow', 'goreleaser config'. Also loaded by name when a project's AGENTS.md routes an edit to it. Not for a check of the whole project (`/go-dev:go-audit`), a setup to the standard (`/go-dev:go-setup`), or import rules from the layer docs (`/go-dev:go-arch-rules`)."
---

**Hold a tooling edit of a Go project to the standard.**

Read `<base directory for this skill>/../../references/standard.md` before the edit. The `../..` is the plugin-root layout: `go-audit`, `go-setup` and `go-arch-rules` read the same file. Where the file is missing, stop and tell the user that the go-dev install is broken.

Make the edit meet each rule of the standard that it touches.

Done when each rule the edit touches is met, or you name to the user the reason the project's docs give for its departure.
