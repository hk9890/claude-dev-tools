#!/bin/sh
# The container's entry: an X server no one sees, and the user's kitty on it running the app.
# Arguments: the app's start command. COLS and ROWS set the window in cells (default 120x40).
set -eu
export DISPLAY=:99 LIBGL_ALWAYS_SOFTWARE=1 KITTY_CONFIG_DIRECTORY=/conf XDG_RUNTIME_DIR=/tmp/rt
export HOME="${HOME:-/tmp/home}"
mkdir -p "$XDG_RUNTIME_DIR" "$HOME"
chmod 700 "$XDG_RUNTIME_DIR"
Xvfb :99 -screen 0 2400x1600x24 -nolisten tcp >/out/xvfb.log 2>&1 &
tries=0
until xdpyinfo >/dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -le 100 ] || { echo "Xvfb did not start in 10 s" >&2; tail -n 20 /out/xvfb.log >&2; exit 1; }
  sleep 0.1
done
exec /kitty.app/bin/kitty -o linux_display_server=x11 -o allow_remote_control=yes \
  --listen-on unix:/tmp/k.sock -o clear_all_shortcuts=yes -o remember_window_size=no \
  -o initial_window_width="${COLS:-120}c" -o initial_window_height="${ROWS:-40}c" \
  --hold "$@" >/out/kitty.log 2>&1
