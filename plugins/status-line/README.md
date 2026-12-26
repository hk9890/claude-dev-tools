# status-line

A two-row status line under the prompt. Row 1 shows the place: host, GitHub user, folder, branch and session id. Row 2 shows the session: model and effort, context, prompt cache, cost, usage and turn timer.

- The branch is bold red while you are on the default branch and it has changes.
- The GitHub user, the folder, the branch and usage are links.
- Each row fits itself to the terminal width.

## Usage from your own script

Without a script, the usage field shows the weekly percent of Claude Code. To show another limit, put an executable at `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/scripts/usage-limits`. The mod runs it each minute and reads JSON from its output:

```json
{
  "stale": false,
  "limits": [
    { "kind": "window", "used_pct": 40 }
  ]
}
```

| Field | Meaning |
|---|---|
| `stale` | `true` where the reading is too old to trust: the field shows `?` |
| `limits` | the limits; the mod shows the first one alone |
| `limits[].kind` | `spend` for an amount in dollars, any other text for a percent |
| `limits[].used`, `limits[].limit` | for `spend`: shown as `$used/$limit` |
| `limits[].used_pct` | for any other kind: shown as a percent with a meter, or as `--` where it is no number |

The mod rounds each number down and ignores other fields. Where the script fails, prints no valid JSON or lists no limit, the weekly percent of Claude Code shows.
