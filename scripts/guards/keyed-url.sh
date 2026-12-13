#!/usr/bin/env bash
# Guard: no keyed RPC or API URL anywhere in the source or the built bundle,
# and no dead RPC vendor (PRD NFR-6, NFR-7; LLD 7.1 T11). Keyed URLs live only
# in an untracked deploy env file, never in this repo.
#
# A URL fails when it carries a key-looking thing: a /vN/<16+ chars> path, a
# key=/apikey=/token= query, a drpc load-balancer path, or any path segment of
# 32+ token characters, or 20+ with a digit in the segment; a segment ends at
# /, ?, # or the end of the URL (review S5 L3). A line that carries
# the marker `keyed-url: fixture` (a test that feeds the validator a bad URL) is skipped in test/ files. The same patterns are in src/config/validate.ts.
GUARD_NAME=keyed-url
. "$(dirname "$0")/lib.sh"

# scripts/release/deploy-tools/package-lock.json is a subset of package-lock.json, entry for entry
# (deploy-tools.mjs --check proves it in CI), so it is skipped for the same reason.
FILES="$(list_files scripts/guards test/guards package-lock.json scripts/release/deploy-tools/package-lock.json)"
if [ -d "$ROOT/dist" ]; then
  FILES="$FILES
$(cd "$ROOT" && find dist -type f | LC_ALL=C sort)"
fi
require_files "$FILES"

REPORT="$(node --no-warnings --experimental-strip-types "$(dirname "$0")/keyed-url.mts" "$ROOT" <<< "$FILES")" || {
  fail "could not scan source or dist"
  finish "Check the scanner and file access."
}
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r line; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$line"; done
  FAILS=$(printf '%s\n' "$REPORT" | wc -l | tr -d ' ')
fi
finish "Move the key to the untracked deploy env file and use a free endpoint here." "no keyed or dead-vendor URL in source or dist"
