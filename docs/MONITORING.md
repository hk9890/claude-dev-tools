# Monitoring Plugin Usage

The session review: pick the Claude Code sessions of this machine or of an ssh host that used a plugin of this marketplace, review each for plugin problems, and keep every run in a private store.

## Data source

Claude Code writes a session to `~/.claude/projects/<slug>/<uuid>.jsonl`, and its subagents to `<uuid>/subagents/**/agent-*.jsonl` beside it, one JSON record per line. It deletes a transcript about 30 days after its last write. Read one as text with `python3 scripts/pick-sessions.py render <transcript>`.

| `type` | Carries |
|---|---|
| `assistant` | Claude's turn, plus `attributionPlugin` (plugin directory name, e.g. `tasks`) and `attributionSkill` (namespaced, e.g. `tasks:tasks-core`) from the first turn after a skill loads to the turn that loads the next one, or to the end of that user turn; a forked skill changes neither. Work after the skill in the same turn counts for it too, as nothing marks where the skill's work ends |
| `assistant` with `isVirtual` | A tool call that a REPL script made, with no attribution and no API message of its own. The result of a call that succeeded is empty: what reached the context is what the script returned |
| `user` | The human turn, and the `tool_result` blocks inside its `content` array. A failed tool is `tool_result.is_error == true`; `toolDenialKind` says who refused a call that never ran (`user-rejected`, `permission-rule`) |
| `attachment` | With `attachment.type` `queued_command` and `attachment.origin.kind` `human`: a prompt the user typed while the agent worked. No `user` record holds it; `render` prints it as `USER (queued)`. Other types carry text Claude Code loads itself, which `render` leaves out: the AGENTS.md and CLAUDE.md files, the skill and agent listings, and the files it attaches (after a compaction, for an @-mention, or when a read file changes on disk). `context_of` in `scripts/pick-sessions.py` lists the types the context cost counts |
| `system` | With `subtype` `compact_boundary`: a compaction. The context before it is replaced by a summary |

## The review store

A run is written to the directory in `SESSION_REVIEW_DIR`: a checkout of the private repository `hk9890/session-data`. A transcript holds everything its session read, so no part of a run belongs in this public repository.

Set the variable in `mise.local.toml` at the repo root, which git ignores:

```toml
[env]
SESSION_REVIEW_DIR = "/home/<you>/dev/github/session-data"
```

`git pull` in the store before a run: the pick reads the earlier runs there. A session that another machine reviewed is skipped only once its run is here, and the changed bucket starts from the release of the host's last run.

## Run a review

`git fetch --tags` first: the pick finds the last release in the local tags only. Then call the Workflow tool with `name` `review-sessions` and `args` as a JSON object, `{perBucket, sinceDays, host}`, not a string: the sessions each bucket takes, the window in days, and the ssh host ([Another machine](#another-machine)). The head of its script ([`.claude/workflows/review-sessions.js`](../.claude/workflows/review-sessions.js)) sets the defaults of the first two, and its `meta.phases` names what each phase does; the run commits and pushes itself to the store. `scripts/pick-sessions.py` lists what a run folder holds where it writes the folder.

Quote a transcript line from the run's copy under `transcripts/`: it stays after Claude Code deletes the original. The copy holds no image data.

What a pick, a version label and the report sections mean is printed with the output itself: the `legend` of the pick, kept in the run's `picks.json`, and the headers of `usage.md` and `context.md`.

The run files each finding that still stands in the tracker. File each finding it returns as `not filed` by hand, with its version: the run files none without `taskmgr` or the `tasks` plugin, or where its record failed. When its fix ships, a finding that a later run reports again for a newer version is a regression.

`mise run pick-sessions -- context` prints the context cost of each file over the runs of the store.

### Another machine

Pass the ssh host name as `host`: `{host: "dt-7zykdj4"}`. The pick mirrors the host's transcripts and names the run for it; the reviews run on this machine. The host needs `rsync` and key-based ssh: the pick runs ssh with `BatchMode=yes`, so a password prompt stops it.
