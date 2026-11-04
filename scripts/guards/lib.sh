# Shared helpers for scripts/guards/*.sh. Sourced, not run.
# Written for bash 3.2 (macOS /bin/bash): no associative arrays, no mapfile,
# no ${var,,}; every external tool is POSIX or BSD/GNU-neutral.
#
# GUARD_ROOT overrides the tree a guard inspects (the self-tests point it at
# deliberately broken copies to prove each guard fails, with a readable
# message, before it is trusted).

GUARD_NAME="${GUARD_NAME:-guard}"
if [ -n "${GUARD_ROOT:-}" ]; then
  ROOT="$GUARD_ROOT"
else
  ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
fi
FAILS=0

# make_tmp: temporary files that survive a TMPDIR pointing nowhere.
. "$(dirname "$0")/../release/lib/tmp.sh"

fail() {
  FAILS=$((FAILS + 1))
  printf 'FAIL %s: %s\n' "$GUARD_NAME" "$1"
}

info() {
  printf '     %s: %s\n' "$GUARD_NAME" "$1"
}

finish() {
  if [ "$FAILS" -gt 0 ]; then
    printf 'FAIL %s: %d problem(s). %s\n' "$GUARD_NAME" "$FAILS" "${1:-}"
    exit 1
  fi
  printf 'OK   %s: %s\n' "$GUARD_NAME" "${2:-clean}"
  exit 0
}

# Lists files under $ROOT by EXCLUSION, never by an allowlist (an allowlist
# silently skips new files): everything except VCS, dependencies and build
# output, plus any extra prune paths given as arguments (relative to $ROOT).
# Prints paths relative to $ROOT, one per line.
list_files() {
  _prune="-path ./.git -o -path ./node_modules -o -path ./dist -o -path ./.repro -o -path ./coverage -o -path ./.release -o -path ./.e2e -o -path ./playwright-report -o -path ./test-results"
  for p in "$@"; do
    _prune="$_prune -o -path ./$p"
  done
  (cd "$ROOT" && eval "find . \\( $_prune \\) -prune -o -type f -print" | sed 's#^\./##' | LC_ALL=C sort)
}

require_dist() {
  if [ ! -f "$ROOT/dist/index.html" ]; then
    fail "dist/index.html not found under $ROOT. Run npm run build first; this guard checks the built files."
    finish "Nothing was checked."
  fi
}
