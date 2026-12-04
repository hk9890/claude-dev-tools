#!/usr/bin/env bash
# Prints the agent skill of the playwright-cli on PATH: its directory, then its SKILL.md.
# playwright-cli has no guide command; its --help names the file, relative to the cwd.
set -euo pipefail

stop() {
  echo "STOP: $1 Read $(cd "$(dirname "$0")/../../.." && pwd -P)/references/troubleshooting.md and follow it before the first playwright-cli call."
  exit 0
}

command -v playwright-cli >/dev/null 2>&1 || stop "playwright-cli is not on PATH."

relative=$(playwright-cli --help 2>/dev/null | sed -n 's/^Agent skill: //p' | head -n 1) || true
[ -n "$relative" ] || stop "playwright-cli --help names no agent skill."

[ -f "$relative" ] || stop "the agent skill that playwright-cli --help names does not exist: $relative."
# realpath -e is GNU only; cd and pwd -P resolve the directory on every platform.
skill="$(cd "$(dirname "$relative")" && pwd -P)/$(basename "$relative")"

echo "Guide directory: $(dirname "$skill")"
echo
cat "$skill"
