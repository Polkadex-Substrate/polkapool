#!/usr/bin/env bash
# Guard: no en dash, em dash, figure dash or horizontal bar anywhere in this
# repo's own files (standing rule: plain hyphens only, in code, comments, copy
# and docs). Third-party chain data in test/fixtures/*.json is excluded: it is
# the runtime's own metadata text, regenerated, never edited.
GUARD_NAME=dashes
. "$(dirname "$0")/lib.sh"

PATTERN="$(printf '\342\200\222|\342\200\223|\342\200\224|\342\200\225')"
FILES="$(list_files package-lock.json test/fixtures)"
require_files "$FILES"
REPORT="$(printf '%s\n' "$FILES" | while IFS= read -r f; do
  [ -z "$f" ] && continue
  LC_ALL=C grep -InE "$PATTERN" "$ROOT/$f" 2>/dev/null | cut -d: -f1 | while IFS= read -r n; do
    echo "$f:$n: contains an en or em dash; use a plain hyphen"
  done
done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r l; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$(printf '%s\n' "$REPORT" | grep -c .)
fi
finish "Replace each with a plain hyphen." "no en or em dashes"
