---
name: go-standard
description: "The Go standard: the tools and techniques every Go project uses."
when_to_use: "Use before editing a Go project's mise config, .golangci.yml, .goreleaser.yaml or .github/workflows/. Also loaded by name when a project's AGENTS.md routes an edit of its Go tooling to it. Not for a check of the whole project (`/go-dev:go-audit`), a setup to the standard (`/go-dev:go-setup`), or import rules from the layer docs (`/go-dev:go-arch-rules`)."
---

**Hold a tooling edit of a Go project to the standard.**

Read the whole file `<base directory for this skill>/../../references/standard.md` before the edit. The `../..` is the plugin-root layout: `go-audit`, `go-setup` and `go-arch-rules` read the same file. Where the file is missing, stop and tell the user that the go-dev install is broken.

Make the edit meet each rule of the standard that it touches.

Done when each rule the edit touches is met, or you name to the user the reason the project's docs give for its departure.
