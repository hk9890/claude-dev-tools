import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// Stands for the host: the agents `$.agent.list()` names, and an engine that runs each tool call
// that reaches it. `r1` is a reviewer the Agent tool started, `g1` a general-purpose agent.
function host(on: On) {
  const seen = { ran: [] as string[] }

  on('agent.list', () => ({
    value: [
      { id: 'r1', type: 'project-review:project-reviewer' },
      { id: 'g1', type: 'general-purpose' },
    ] as never,
  }))
  on('agent.spawn', ($, e) => ({ agentId: e.subagentType === 'project-review:project-reviewer' ? 'w1' : 'w2', model: 'opus' }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.command))

    return { result: 'ok' }
  })

  return seen
}

// Each changes git state. The first is the command the reviewer ran in the replay.
const DENIED = [
  'cd /tmp/replay/with-rule && git checkout -q 28763b2e 2>/dev/null; git status --short | head -3',
  'git switch main',
  'git reset --hard HEAD~1',
  'git restore docs/x.md',
  'git stash',
  'git stash push -m wip',
  'git commit -m "x"',
  'git -C /tmp/repo checkout main',
  'git -c core.pager=cat --no-pager reset HEAD',
  'git fetch origin',
  'git pull --ff-only',
  'git merge feature',
  'git rebase main',
  'git cherry-pick abc',
  'git clean -fd',
  'git add -A',
  'git worktree add /tmp/x HEAD',
  'git branch feature',
  'git branch -D feature',
  'git tag v1',
  'git tag -a v1 -m "release"',
  'git update-ref refs/heads/x HEAD',
  'ls && git push origin HEAD',
  'X=$(git checkout main)',
  'env GIT_PAGER=cat git checkout main',
  'git prune',
  'git sparse-checkout set docs',
  'git reflog expire --all',
  'git remote add up https://example.com/x.git',
  'git config user.name x',
  'git config --unset user.name',
  'git config set user.name x',
  'git stage x',
  'git read-tree HEAD',
  'git hash-object -w x',
  'git symbolic-ref HEAD refs/heads/x',
  'git apply x.patch',
  'git notes add -m x',
  'git submodule update',
  // The shell's own forms around a call.
  'git -C /repo \\\n  reset --hard HEAD~1',
  'for r in a b; do git checkout $r; done',
  'if true; then git checkout main; fi',
  '{ git stash; }',
  '! git stash',
  'exec git checkout main',
  'git -C $(git rev-parse --show-toplevel) checkout main',
  'git --git-dir=$(git rev-parse --git-common-dir) stash',
  'git -C `pwd` reset --hard',
  'X="$(git stash)"',
  "# compare with the base's copy\ngit checkout main -- x\necho 'done'",
  "echo it\\'s && git checkout main && echo it\\'s",
  // A mention in text is denied too: the guard prefers a false deny to a missed write.
  'echo "git checkout main"',
  "cat <<'EOF'\ngit checkout main\nEOF",
  // Writes the tables now name.
  'git submodule foreach git reset --hard',
  'gh pr checkout 342',
  'gh repo sync',
  'git config edit',
  'git reflog drop main',
  'git refs migrate --ref-format=reftable',
  'git rerere forget x',
  'git write-tree',
  'git --attr-source HEAD checkout main',
  'git remote -v update',
  'git apply --stat --apply x.patch',
  'git replace abc def',
]

// Each reads git state and leaves it as it was.
const ALLOWED = [
  'git status --porcelain',
  'git diff base...head',
  'git log --oneline --grep "checkout"',
  'git show 28763b2e:docs/RUNNING.md',
  'git grep -n checkout 28763b2e -- docs',
  'git ls-tree -r --name-only HEAD',
  'git stash list',
  'git worktree list',
  'git branch --show-current',
  'git branch -a',
  'git branch --contains abc',
  'git tag -l "v*"',
  'git tag',
  'git rev-parse HEAD',
  'mise run test',
  'git worktree',
  'git reflog',
  'git remote -v',
  'git config --get user.name',
  'git config -f .gitmodules --get-regexp path',
  'git config get user.name',
  'git config --get-regexp a b',
  'git notes list',
  'git submodule status',
  'git bisect log',
  'git apply --check x.patch',
  'git symbolic-ref HEAD',
  'git tag -v v1',
  'git hash-object x',
  'git notes',
  'git submodule',
  'git bisect',
  'git tag --sort version:refname',
  'git branch --format "%(refname:short)"',
  'git branch --sort committerdate',
  'git tag -ln "v1*"',
  'git notes --ref x list',
  'git submodule --quiet status',
  'git replace -l',
  'git sparse-checkout list',
  'git config --get-color color.diff.new blue',
  'gh pr view 342 --json files',
  // A reviewer's command block that ran in a replay: `git tag | tail -3` lists tags.
  'cd /repo; R="git grep -nE"\necho "--RULE_GREY"; $R "RULE_GREY" | cat\necho "--version"; grep -n \'"version"\' package.json; git tag | tail -3\necho "--0025"; git show abc:docs/x.md | wc -l',
  'git branch -a | grep main',
  'git stash list; git log -1',
]

for (const command of DENIED) {
  test(`denies the reviewer: ${command}`, async ($, on) => {
    const seen = host(on)

    const answer = await $.tool.call({ tool: 'Bash', command, agentId: 'r1' })

    expect(answer.deny).toContain('read-only')
    expect(seen.ran).toEqual([])
  })
}

for (const command of ALLOWED) {
  test(`lets the reviewer read: ${command}`, async ($, on) => {
    const seen = host(on)

    await $.tool.call({ tool: 'Bash', command, agentId: 'r1' })

    expect(seen.ran).toEqual([command])
  })
}

test('lets another agent change git state', async ($, on) => {
  const seen = host(on)

  await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'g1' })

  expect(seen.ran).toEqual(['git checkout main'])
})

test('denies the reviewer a git write through Monitor', async ($, on) => {
  const seen = host(on)

  const answer = await $.tool.call({ tool: 'Monitor', command: 'git fetch --all', agentId: 'r1' } as never)

  expect(answer.deny).toContain('read-only')
  expect(seen.ran).toEqual([])
})

test('denies an agent the reviewer started, by the agent list', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('agent.list', () => ({
    value: [
      { id: 'r1', type: 'project-review:project-reviewer' },
      { id: 'c1', type: 'general-purpose', parentId: 'r1' },
    ] as never,
  }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.command))

    return { result: 'ok' }
  })

  const answer = await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'c1' })

  expect(answer.deny).toContain('read-only')
  expect(seen.ran).toEqual([])
})

test('denies an agent a spawned reviewer started', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('agent.list', () => ({ value: [] as never }))
  on('agent.spawn', ($, e) => ({ agentId: e.parentAgentId === 'w1' ? 'w3' : 'w1', model: 'opus' }))
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.command))

    return { result: 'ok' }
  })

  await $.agent.spawn({ prompt: 'review', subagentType: 'project-review:project-reviewer' })
  await $.agent.spawn({ prompt: 'help', subagentType: 'general-purpose', parentAgentId: 'w1' })
  const answer = await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'w3' })

  expect(answer.deny).toContain('read-only')
  expect(seen.ran).toEqual([])
})

test('lets a command through where the agent lookup fails', async ($, on) => {
  const seen = { ran: [] as string[] }

  on('agent.list', () => {
    throw new Error('no agent list')
  })
  on('tool.call', ($, e) => {
    seen.ran.push(String(e.command))

    return { result: 'ok' }
  })

  await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'x1' })

  expect(seen.ran).toEqual(['git checkout main'])
})

test('lets the main loop change git state', async ($, on) => {
  const seen = host(on)

  await $.tool.call({ tool: 'Bash', command: 'git checkout main' })

  expect(seen.ran).toEqual(['git checkout main'])
})

test('denies a reviewer that a spawn named and the agent list does not', async ($, on) => {
  const seen = host(on)

  await $.agent.spawn({ prompt: 'review', subagentType: 'project-review:project-reviewer' })
  const answer = await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'w1' })

  expect(answer.deny).toContain('read-only')
  expect(seen.ran).toEqual([])
})

test('lets another spawned agent change git state', async ($, on) => {
  const seen = host(on)

  await $.agent.spawn({ prompt: 'work', subagentType: 'general-purpose' })
  await $.tool.call({ tool: 'Bash', command: 'git checkout main', agentId: 'w2' })

  expect(seen.ran).toEqual(['git checkout main'])
})
