#!/usr/bin/env bash
# Prints the path of the tui-dev-tt.sh wrapper, and the version and command cheatsheet of the tui-test
# on PATH, or a STOP line.
set -euo pipefail

stop() {
  echo "STOP: $1"
  exit 0
}

[ "$(uname -s)" = Linux ] || stop "tui-dev runs on Linux only. Tell the user that this plugin cannot drive a TUI on $(uname -s)."
command -v tui-test >/dev/null 2>&1 || stop "tui-test is not on PATH. Ask the user to install it ('mise use -g github:microsoft/tui-test', or 'curl -fsSL https://tui-test.dev/install.sh | sh'), and wait for them. Do not drive the TUI another way."

wrapper="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/tui-dev-tt.sh"
[ -x "$wrapper" ] || stop "the tui-dev plugin is installed without skills/tui-drive/scripts/tui-dev-tt.sh."

echo "Wrapper: $wrapper"
echo "Installed: $(tui-test --version 2>&1)"
if /usr/bin/bwrap --ro-bind / / true 2>/dev/null; then
  echo "Sandbox: bubblewrap runs."
else
  echo "Sandbox: bubblewrap does not run here, so only --no-sandbox runs start. Tell the user that the distro package bubblewrap is missing or user namespaces are denied, and run with --no-sandbox only where the user agrees."
fi
echo
echo "## The commands of this tui-test (call each through the wrapper above, never as tui-test)"
echo
tui-test usage
