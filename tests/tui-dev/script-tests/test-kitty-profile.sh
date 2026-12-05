#!/usr/bin/env bash
# kitty-profile turns a kitty config with an include and a symlink into a tui-test profile.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
[[ -n "$REPO_ROOT" ]] || { printf 'FAIL: cannot resolve repo root from %s\n' "${BASH_SOURCE[0]}" >&2; exit 1; }
SCRIPT="$REPO_ROOT/plugins/tui-dev/skills/tui-drive/scripts/kitty-profile"

PASS=0
FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if grep -qF -- "$needle" <<< "$haystack"; then ok "$label"; else
    fail "$label — expected to contain $(printf '%q' "$needle")"; fi
}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/kitty" "$WORK/dotfiles"
cat > "$WORK/dotfiles/theme.conf" <<'CONF'
foreground #CDD6F4
background #1E1E2E
cursor #F5E0DC
color0 #45475A
color15 #A6ADC8
CONF
ln -s "$WORK/dotfiles/theme.conf" "$WORK/kitty/current-theme.conf"
cat > "$WORK/kitty/kitty.conf" <<'CONF'
# a comment
background #000000
include current-theme.conf
font_family monospace
font_size 13
CONF

out=$(KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "$WORK/out.toml" 2>&1)
toml=$(cat "$WORK/out.toml" 2>/dev/null)
assert_contains "prints the profile path" "Profile: $WORK/out.toml" "$out"
assert_contains "takes a later setting from an include" 'background = "#1E1E2E"' "$toml"
assert_contains "maps color0" 'black = "#45475A"' "$toml"
assert_contains "maps color15" 'bright_white = "#A6ADC8"' "$toml"
assert_contains "takes the font size" "font_size = 13" "$toml"
assert_contains "drops the title bar" "title_bar = false" "$toml"

if python3 -c 'import tomllib' 2>/dev/null; then
  if python3 -c 'import sys, tomllib; tomllib.load(open(sys.argv[1], "rb"))' "$WORK/out.toml"; then ok "the profile parses as TOML"; else fail "the profile parses as TOML"; fi
fi

# kitty's documented `globinclude kitty.d/**/*.conf` also reads kitty.d/*.conf.
mkdir -p "$WORK/kitty/kitty.d"
printf 'color2 #A6E3A1\n' > "$WORK/kitty/kitty.d/theme.conf"
printf 'globinclude kitty.d/**/*.conf\n' >> "$WORK/kitty/kitty.conf"
KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "$WORK/glob.toml" >/dev/null 2>&1
assert_contains "reads a top-level file of a ** globinclude" 'green = "#A6E3A1"' "$(cat "$WORK/glob.toml")"

# kitty takes `cursor none` and colour names; tui-test takes hex only.
printf 'cursor none\ncolor1 red\nfont_size 12.\n' >> "$WORK/kitty/kitty.conf"
out=$(KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "$WORK/odd.toml" 2>&1)
assert_contains "names the settings it skips" "cursor none, color1 red" "$out"
if grep -qE 'cursor = "none"|red = "red"|font_size = 12\.$' "$WORK/odd.toml"; then fail "writes only hex colours and a TOML number"; else ok "writes only hex colours and a TOML number"; fi
sed -i '/^cursor none$/d; /^color1 red$/d; /^font_size 12\.$/d' "$WORK/kitty/kitty.conf"

# kitty 0.36 and later write the font as `family="..." features="..."`.
printf 'font_family family="JetBrains Mono" features="+zero"\n' >> "$WORK/kitty/kitty.conf"
KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "$WORK/new.toml" >/dev/null 2>&1
assert_contains "reads the family of the new font form" 'family = "JetBrains Mono"' "$(cat "$WORK/new.toml")"
if python3 -c 'import tomllib' 2>/dev/null; then
  if python3 -c 'import sys, tomllib; tomllib.load(open(sys.argv[1], "rb"))' "$WORK/new.toml"; then ok "the new font form parses as TOML"; else fail "the new font form parses as TOML"; fi
fi

assert_contains "a missing config says so" "no kitty config" \
  "$(KITTY_CONFIG_DIRECTORY="$WORK/none" python3 "$SCRIPT" "$WORK/x.toml" 2>&1)"

# An agent can run it before it makes the scratch dir, with a kitty config or without one.
KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "$WORK/new/scratch/fresh.toml" >/dev/null 2>&1
if [[ -s "$WORK/new/scratch/fresh.toml" ]]; then ok "makes the missing directory of the profile"; else fail "makes the missing directory of the profile"; fi
KITTY_CONFIG_DIRECTORY="$WORK/none" python3 "$SCRIPT" "$WORK/bare/scratch/x.toml" >/dev/null 2>&1
if [[ -d "$WORK/bare/scratch" ]]; then ok "makes the directory without a kitty config"; else fail "makes the directory without a kitty config"; fi
if [[ "$(stat -c %a "$WORK/bare/scratch")" == 700 ]]; then ok "makes the directory private"; else fail "makes the directory private"; fi
out=$(cd "$WORK" && KITTY_CONFIG_DIRECTORY="$WORK/kitty" python3 "$SCRIPT" "rel/x.toml" 2>&1)
assert_contains "refuses a relative path" "absolute path" "$out"
if [[ ! -e "$WORK/rel" ]]; then ok "makes nothing for a relative path"; else fail "makes nothing for a relative path"; fi

# tui-test refuses a config key it does not know, so the installed one checks the keys.
if command -v tui-test >/dev/null 2>&1; then
  export TUI_TEST_HOME="$WORK/tt"
  if tui-test --session check run --config "$WORK/out.toml" --profile kitty -- true >/dev/null 2>&1; then
    ok "the installed tui-test reads the profile"
  else
    fail "the installed tui-test reads the profile"
  fi
  tui-test --session check close >/dev/null 2>&1
fi

echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
