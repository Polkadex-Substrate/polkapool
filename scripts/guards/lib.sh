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

# Lists the files a guard should read, by EXCLUSION, never by an allowlist (an
# allowlist silently skips new files). Generated and ignored outputs are never
# scanned: a guard must judge the source, not what a build or a deploy left
# behind (a second deploy once failed on .deploy/site/sbom.cdx.json).
#   - Inside a git tree: tracked plus untracked-not-ignored files
#     (git ls-files --cached --others --exclude-standard), so a new source file
#     is seen the moment it exists and anything .gitignore names is not.
#   - Otherwise (a copy without .git, the self-test trees): every file except
#     the pruned directories below.
# In both modes the fixed prune list applies (VCS, dependencies, build,
# deploy and test output), plus any extra prune paths given as arguments
# (relative to $ROOT). Prints paths relative to $ROOT, one per line.
PRUNE_DIRS=".git node_modules dist .repro coverage .release .e2e .deploy playwright-report test-results"
list_files() {
  _skip="$PRUNE_DIRS $*"
  if [ -e "$ROOT/.git" ] && command -v git >/dev/null 2>&1 \
     && git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    # Capture git's output and exit status first: a failing ls-files (stale
    # index.lock, corrupt index) must never become an empty list that lets every
    # guard pass on zero files. On failure fall through to find (never fewer files).
    # NUL-separated (-z) so file names git would quote are still read.
    make_tmp _lst "${GUARD_NAME:-guard}" file guard-list || _lst=""
    if [ -n "$_lst" ] && git -C "$ROOT" ls-files -z --cached --others --exclude-standard > "$_lst" 2>/dev/null; then
      while IFS= read -r -d '' _f; do
        for _p in $_skip; do
          case "$_f" in "$_p"|"$_p"/*) continue 2 ;; esac
        done
        [ -f "$ROOT/$_f" ] && printf '%s\n' "$_f"
      done < "$_lst" | LC_ALL=C sort -u
      rm -f "$_lst"
      return 0
    fi
    [ -z "$_lst" ] || rm -f "$_lst"
    printf '     %s: git ls-files failed under %s; listing with find instead\n' "${GUARD_NAME:-guard}" "$ROOT" >&2
  fi
  _prune=""
  for _p in $_skip; do
    _prune="${_prune:+$_prune -o }-path ./$_p"
  done
  (cd "$ROOT" && eval "find . \\( $_prune \\) -prune -o -type f -print" | sed 's#^\./##' | LC_ALL=C sort)
}

# A guard that read nothing proves nothing. A root that is not a directory (a
# mistyped GUARD_ROOT, a missing checkout) stops the guard before it lists
# anything; the list_files callers pass what they listed to require_files.
if [ ! -d "$ROOT" ]; then
  fail "$ROOT is not a directory; nothing was checked"
  finish "Nothing was checked. Point the guard at a real tree."
fi

# require_files LIST [WHAT]: fails loudly when the list holds no file.
require_files() {
  if [ -z "$(printf '%s\n' "$1" | grep -v '^$' | head -1)" ]; then
    fail "scanned zero files ($ROOT${2:+, $2}); a guard that reads nothing proves nothing"
    finish "Nothing was checked. Run it from a tree that holds the source."
  fi
}

require_dist() {
  if [ ! -f "$ROOT/dist/index.html" ]; then
    fail "dist/index.html not found under $ROOT. Run npm run build first; this guard checks the built files."
    finish "Nothing was checked."
  fi
}
