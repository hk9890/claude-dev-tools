---
name: html-visualize-ask
description: "Put open questions or approve/reject decisions on a browser HTML form the user answers."
argument-hint: "[questions-or-decisions]"
user-invocable: true
disable-model-invocation: true
---

## Workflow

The questions or approve/reject decisions to put on the form, given directly, or
nothing when the open questions are the ones already on the table in this
conversation:

$ARGUMENTS

Work from that directly; do not ask the user to restate it.

Load and follow [`../../references/ask.md`](../../references/ask.md), at
`<base directory for this skill>/../../references/ask.md` — build the
question/decision form from the intent above, serve it with the blocking submit
round-trip, and read back the user's verdict and answers. It carries the
ask-specific authoring and read-back, and points on to the shared serve procedure
and authoring guidelines.

The `../..` is deliberate: this plugin takes the plugin-root layout, with
`references/`, `libexec/`, and `assets/` shared by all three mode skills.
