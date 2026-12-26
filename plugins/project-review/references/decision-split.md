# Settled and open

Every review here classifies what it found into two kinds, and every skill relays
them the same way. This file governs that for `project-review`; each review owns
only what the line means in its own domain.

| Kind | What it is |
|---|---|
| **settled** | One correct answer, and no consequence anyone could reasonably weigh differently. Just do it. |
| **open** | A competent person could answer differently — it changes a name people type, picks between conventions the project already uses, trades one cost against another, or is big enough that "not now" is a real answer. Ask. |

The review assigns this, not the relay — the workflow where one runs, the
reviewing agent where none does. Carry each item into the group it came back in.
Where the review's skill has its own rule for which items to settle or to ask, that rule wins.

## Relaying

Relay the two groups separately: the settled ones as a batch you can just do, then the
open ones last, numbered continuously across two lists that the user answers in one reply:

- **Done on "go"** — each open item whose recommendation you stand behind, where the
  change stays inside what was reviewed and is easy to undo: one line each, the item
  and the option you take. A "go" takes every item of this list; the user names only
  those they object to.
- **Needs you** — each open item that the user owns: it changes a project rule, a name
  or interface other people use, or another repository, it rewrites pushed history,
  it accepts a cost or risk that falls on the user, or it has no `recommendation`.
  Lead each with that reason in one sentence. The question reads without the review
  beside it: what the tool, setting or rule in question does in this project, what is
  wrong, and where, with each term the user did not use explained, and what each option
  changes for the user. Look up in the project what of this the review leaves out. It
  carries the item's `options` in the review's words; the option its `recommendation`
  picks comes first, marked as recommended, with the reason and the cost the review
  gave. An item with no `options` asks whether to apply it as stated; an item with no
  `recommendation` says that it has none.

The numbers belong to the items, never to the lists:

```markdown
**Done on "go"**

1. <item>: <the option you take>
2. <item>: <the option you take>

**Needs you**

3. <the reason it is theirs>. <question, with its options>
```

An open item that misses any condition of **Done on "go"** goes to **Needs you**. The
relay picks the list; the item stays open, and nothing in either list is applied before
the user's reply.
