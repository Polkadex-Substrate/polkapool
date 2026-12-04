#!/usr/bin/env bash
# Guard: no type-check escape directive in scripts/ (DECISIONS 251 promises
# none). A file-level nocheck or a line-level ignore turns the type checker off
# where the release scripts do the most dangerous work. Fix the type; use
# unknown plus narrowing for parsed JSON.
GUARD_NAME=no-ts-directives
. "$(dirname "$0")/lib.sh"

# Assembled so this file does not contain the directives it forbids.
D='@ts-'
PATTERN="${D}nocheck|${D}ignore"
FILES="$(list_files | grep -E '^scripts/' | grep -vE '^scripts/guards/no-ts-directives\.sh$')"
require_files "$FILES" "scripts/ (nothing was checked)"
REPORT="$(printf '%s\n' "$FILES" | while IFS= read -r f; do
  [ -z "$f" ] && continue
  grep -InE "$PATTERN" "$ROOT/$f" 2>/dev/null | cut -d: -f1 | while IFS= read -r n; do
    echo "$f:$n: carries a type-check escape directive; fix the type instead (DECISIONS 251)"
  done
done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r l; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$(printf '%s\n' "$REPORT" | grep -c .)
fi
N="$(printf '%s\n' "$FILES" | grep -c .)"
finish "Remove the directive and type the value properly." "no escape directive in $N file(s) under scripts/"
