#!/usr/bin/env bash
# Guard: no internal agent or model name in this repo's own files (public repo:
# code, tests, docs and comments name no internal reviewer or tool, only what
# the change does). Case-insensitive, whole words only, so an ordinary word
# that merely contains a name is not a hit. The pattern is built from pieces so
# this file does not trip itself. package-lock.json is third-party data.
GUARD_NAME=internal-names
. "$(dirname "$0")/lib.sh"

NAMES="Fa""ble|Op""us|Son""net|Hai""ku|Cla""ude"
PATTERN="(^|[^A-Za-z0-9_])($NAMES)([^A-Za-z0-9_]|\$)"
FILES="$(list_files package-lock.json)"
require_files "$FILES"
REPORT="$(printf '%s\n' "$FILES" | while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in *.png|*.jpg|*.ico|*.woff|*.woff2|*.car) continue ;; esac
  LC_ALL=C grep -naiE -e "$PATTERN" "$ROOT/$f" 2>/dev/null | cut -d: -f1 | while IFS= read -r n; do
    echo "$f:$n: names an internal agent or model; describe the change, not who reviewed it"
  done
done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r l; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$(printf '%s\n' "$REPORT" | grep -c .)
fi
finish "Reword it neutrally (for example: needs a review)." "no internal agent or model names"
