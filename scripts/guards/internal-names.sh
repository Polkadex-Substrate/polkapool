#!/usr/bin/env bash
# Guard: no internal agent or model name in this repo's own files (public repo:
# code, tests, docs and comments name no internal reviewer or tool, only what
# the change does). Case-insensitive, whole words only, so an ordinary word
# that merely contains a name is not a hit. The pattern is built from pieces so
# this file does not trip itself. package-lock.json is third-party data.
set -o pipefail
GUARD_NAME=internal-names
. "$(dirname "$0")/lib.sh"

NAMES="Fa""ble|Op""us|Son""net|Hai""ku|Cla""ude"
PATTERN="(^|[^A-Za-z0-9_])($NAMES)([^A-Za-z0-9_]|\$)"
if ! FILES="$(list_files package-lock.json)"; then
  fail "could not list source files; nothing was checked completely"
  finish "Restore access to the source tree and run again."
fi
require_files "$FILES"
# Keep the case statement outside command substitution for bash 3.2.
scan_files() {
  printf '%s\n' "$FILES" | while IFS= read -r f; do
    [ -z "$f" ] && continue
    case "$f" in *.png|*.jpg|*.ico|*.woff|*.woff2|*.car) continue ;; esac
    found=""
    code=0
    found="$(LC_ALL=C grep -naiE -e "$PATTERN" "$ROOT/$f" 2>/dev/null)" || code=$?
    case "$code" in
      0) printf '%s\n' "$found" | cut -d: -f1 | while IFS= read -r n; do
           printf '%s:%s: names an internal agent or model; describe the change, not who reviewed it\n' "$f" "$n"
         done ;;
      1) ;;
      *) printf '%s: could not read source file\n' "$f"; return 1 ;;
    esac
  done
}
if ! REPORT="$(scan_files)"; then
  fail "could not read every source file; the scan is incomplete"
fi
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r l; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$((FAILS + $(printf '%s\n' "$REPORT" | grep -c .)))
fi
finish "Reword it neutrally (for example: needs a review)." "no internal agent or model names"
