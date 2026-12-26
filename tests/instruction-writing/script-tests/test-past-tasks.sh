#!/usr/bin/env bash
# test-past-tasks.sh — writing-prove-change's past-tasks.py against a fixture repository and a
# fixture projects directory: which sessions met a changed file, the task each one gives,
# the sessions and messages it leaves out, and the patch check per commit.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/instruction-writing/skills/writing-prove-change/scripts/past-tasks.py"
[[ -x "$SCRIPT" ]] || { printf 'FAIL: %s not found or not executable\n' "$SCRIPT" >&2; exit 1; }

PASS=0
FAIL=0
ok()   { printf 'PASS: %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf 'FAIL: %s\n' "$1"; FAIL=$((FAIL + 1)); }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=f GIT_AUTHOR_EMAIL=f@x GIT_COMMITTER_NAME=f GIT_COMMITTER_EMAIL=f@x

# A repository with two commits: docs/TESTING.md is new in the second.
git init -q "$T/repo"
mkdir -p "$T/repo/docs"
printf 'one\n' >"$T/repo/AGENTS.md"
git -C "$T/repo" add -A && GIT_COMMITTER_DATE=2026-01-01T00:00:00Z git -C "$T/repo" commit -qm first --date=2026-01-01T00:00:00Z
printf 'Run the tests.\n' >"$T/repo/docs/TESTING.md"
git -C "$T/repo" add -A && GIT_COMMITTER_DATE=2026-03-01T00:00:00Z git -C "$T/repo" commit -qm second --date=2026-03-01T00:00:00Z
printf 'Run every test.\n' >"$T/repo/docs/TESTING.md"
git -C "$T/repo" diff >"$T/change.patch"
git -C "$T/repo" checkout -q -- docs/TESTING.md

slug="$(sed 's/[^a-zA-Z0-9]/-/g' <<<"$T/repo")"
P="$T/config/projects"
mkdir -p "$P/$slug" "$P/$slug--claude-worktrees-wt" "$P/-elsewhere"

user() { jq -cn --arg t "$1" --arg ts "$2" --arg e "${3:-cli}" '{type:"user",sessionId:"S",entrypoint:$e,timestamp:$ts,message:{content:$t}}'; }
tool() { jq -cn --arg n "$1" --argjson i "$2" '{type:"assistant",message:{content:[{type:"tool_use",name:$n,input:$i}]}}'; }
session() { # <file> <session id> lines...
  local file="$1" sid="$2"; shift 2
  printf '%s\n' "$@" | jq -c --arg s "$sid" '.sessionId = $s' >"$file"
}

# s-read: an early message, then the task that reads docs/TESTING.md, in March.
session "$P/$slug/a.jsonl" s-read \
  "$(user 'hello' 2026-03-02T10:00:00Z)" \
  "$(jq -cn '{type:"user",isMeta:true,entrypoint:"cli",message:{content:"<command-name>x</command-name> skill body"}}')" \
  "$(user '<command-message>w</command-message><command-name>/worktree-flow:worktree-ship</command-name><command-args>fix the tests</command-args>' 2026-03-02T10:05:00Z)" \
  "$(tool Bash '{"command":"ls"}')" \
  "$(tool Read "{\"file_path\":\"$T/repo/docs/TESTING.md\"}")" \
  "$(tool Bash '{"command":"mise run test"}')"
# s-old: reads it too, but in January, where the patch does not apply.
session "$P/$slug--claude-worktrees-wt/b.jsonl" s-old \
  "$(user 'check the docs' 2026-01-02T10:00:00Z)" \
  "$(tool Bash '{"command":"cat docs/TESTING.md"}')"
# s-none: never meets it; s-sdk: a headless session; s-clear: /clear only before its task.
session "$P/$slug/c.jsonl" s-none "$(user 'something else' 2026-03-03T10:00:00Z)" "$(tool Read '{"file_path":"/x/README.md"}')"
session "$P/$slug/d.jsonl" s-sdk "$(user 'headless' 2026-03-03T10:00:00Z sdk-cli)" "$(tool Read "{\"file_path\":\"$T/repo/docs/TESTING.md\"}")"
mkdir -p "$P/$slug-old"
session "$P/$slug-old/g.jsonl" s-sibling "$(user 'a sibling repo' 2026-03-03T10:00:00Z)" "$(tool Read "{\"file_path\":\"$T/repo-old/docs/TESTING.md\"}")"
session "$P/-elsewhere/e.jsonl" s-else "$(user 'other repo' 2026-03-03T10:00:00Z)" "$(tool Read "{\"file_path\":\"/o/docs/TESTING.md\"}")"
session "$P/$slug/f.jsonl" s-skill \
  "$(user '/clear' 2026-03-04T10:00:00Z)" \
  "$(user 'review my skill' 2026-03-04T10:01:00Z)" \
  "$(tool Skill '{"skill":"demo:writer"}')"

out="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" docs/TESTING.md --patch "$T/change.patch")" || fail "past-tasks.py exited $?"
ids="$(jq -r '[.candidates[].session] | sort | join(" ")' <<<"$out")"
[[ "$ids" == "s-old s-read" ]] && ok "only the interactive sessions of the repo and its worktrees that met the file" || fail "sessions: $ids"
read_task="$(jq -c '.candidates[] | select(.session == "s-read")' <<<"$out")"
[[ "$(jq -r .task <<<"$read_task")" == "/worktree-flow:worktree-ship fix the tests" ]] && ok "the task is the message before the meeting, a command as /name args" || fail "task: $(jq -r .task <<<"$read_task")"
[[ "$(jq -r .position <<<"$read_task")" == 1 && "$(jq -r '.earlier[0]' <<<"$read_task")" == hello ]] && ok "an injected skill body is no message" || fail "position: $read_task"
[[ "$(jq -c .after <<<"$read_task")" == "[\"Bash: ls\",\"Read: $T/repo/docs/TESTING.md\",\"Bash: mise run test\"]" ]] && ok "after lists the tool calls after the task" || fail "after: $(jq -c .after <<<"$read_task")"
[[ "$(jq -r .applies <<<"$read_task")" == true ]] && ok "the patch applies at the commit of March" || fail "applies March"
[[ "$(jq -r '.candidates[] | select(.session == "s-old") | .applies' <<<"$out")" == false ]] && ok "the patch does not apply at the commit of January" || fail "applies January"
[[ "$(jq -r '.candidates[] | select(.session == "s-read") | .commit' <<<"$out")" == "$(git -C "$T/repo" rev-parse HEAD)" ]] && ok "commit is the repository's commit at that time" || fail "commit"

session "$P/$slug/i.jsonl" s-other "$(user 'look at the other writer' 2026-03-04T11:00:00Z)" "$(tool Read '{"file_path":"/cache/other/1.0/skills/writer/SKILL.md"}')"
session "$P/$slug/j.jsonl" s-cache "$(user 'look at the demo writer' 2026-03-04T12:00:00Z)" "$(tool Read '{"file_path":"/cache/demo/1.0/skills/writer/SKILL.md"}')"
skill="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" plugins/demo/skills/writer/SKILL.md)"
[[ "$(jq -r '.candidates | map(.session) | sort | join(" ")' <<<"$skill")" == "s-cache s-skill" ]] && ok "a Skill call or a Read of the installed copy meets its SKILL.md, a skill of the same name in another plugin does not" || fail "skill: $(jq -c '[.candidates[].session]' <<<"$skill")"
[[ "$(jq -r '.candidates[] | select(.session == "s-skill") | .task' <<<"$skill")" == "review my skill" ]] && ok "/clear is no task" || fail "clear: $(jq -r '.candidates[0].task' <<<"$skill")"

always="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" AGENTS.md --limit 2)"
[[ "$(jq '.candidates | length' <<<"$always")" == 2 ]] && ok "AGENTS.md meets every session, up to --limit" || fail "always: $always"
typed="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" plugins/worktree-flow/skills/worktree-ship/SKILL.md)"
[[ "$(jq -r '.candidates | map(.session) | join(" ")' <<<"$typed")" == s-read ]] && ok "a typed /plugin:skill meets its SKILL.md" || fail "typed: $typed"
[[ "$(jq -r '.candidates[0].task' <<<"$typed")" == "/worktree-flow:worktree-ship fix the tests" ]] && ok "the typed command is the task" || fail "typed task"
session "$P/$slug/h.jsonl" s-flow "$(user 'run the review' 2026-03-05T10:00:00Z)" "$(tool Workflow '{"scriptPath":"/x/.claude/workflows/review.js"}')"
flow="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" .claude/workflows/review.js)"
[[ "$(jq -r '.candidates | map(.session) | join(" ")' <<<"$flow")" == s-flow ]] && ok "a Workflow call meets its script" || fail "workflow: $flow"
dotclaude="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" .claude/CLAUDE.md --limit 3)"
[[ "$(jq '.candidates | length' <<<"$dotclaude")" == 3 ]] && ok ".claude/CLAUDE.md meets every session" || fail ".claude/CLAUDE.md: $dotclaude"

# From a worktree on its own branch, a candidate's commit is in that branch's history.
git -C "$T/repo" worktree add -q -b feat "$T/repo/.claude/worktrees/wt"
printf 'Branch text.\n' >"$T/repo/.claude/worktrees/wt/docs/TESTING.md"
GIT_COMMITTER_DATE=2026-03-01T12:00:00Z git -C "$T/repo/.claude/worktrees/wt" commit -qam branch --date=2026-03-01T12:00:00Z
wt="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo/.claude/worktrees/wt" docs/TESTING.md)"
[[ "$(jq -r '.candidates[] | select(.session == "s-read") | .commit' <<<"$wt")" == "$(git -C "$T/repo/.claude/worktrees/wt" rev-parse HEAD)" ]] &&
  ok "from a worktree, the commit comes from its own branch" || fail "worktree commit: $wt"

nested="$(CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" sub/CLAUDE.md)"
[[ "$(jq '.candidates | length' <<<"$nested")" == 0 ]] && ok "a nested CLAUDE.md meets only a session that reads it" || fail "nested: $nested"

# A transcript that is listed but gone when it is read, and JSON lines that are no record.
mkdir -p "$T/partial/projects/$slug"
ln -s "$T/deleted.jsonl" "$T/partial/projects/$slug/gone.jsonl"
{ printf '%s\n' '["no record"]' null; cat "$P/$slug/a.jsonl"; } >"$T/partial/projects/$slug/a.jsonl"
partial="$(CLAUDE_CONFIG_DIR="$T/partial" python3 "$SCRIPT" "$T/repo" docs/TESTING.md)"
[[ "$(jq -r '.candidates | map(.session) | join(" ")' <<<"$partial")" == s-read ]] && ok "a deleted transcript and a JSON line that is no object are skipped" || fail "partial: $partial"

CLAUDE_CONFIG_DIR="$T/config" python3 "$SCRIPT" "$T/repo" x --patch "$T/missing" >/dev/null 2>&1
[[ $? == 2 ]] && ok "a missing patch exits 2" || fail "missing patch"
empty="$(CLAUDE_CONFIG_DIR="$T/none" python3 "$SCRIPT" "$T/repo" docs/TESTING.md)"
[[ "$(jq '.candidates | length' <<<"$empty")" == 0 ]] && ok "no sessions is an empty list" || fail "empty"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[[ $FAIL == 0 ]]
