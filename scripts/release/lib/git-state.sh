# Sourced by build.sh and ipfs-pack.sh (audit REL-17). bash 3.2 safe.
# A release names the commit its bytes were built from, so the tree must be
# that commit: clean, and a git checkout with at least one commit.
#
# release_commit_stamp WHO
#   Prints the stamp (the 12 character HEAD, plus "-dirty" when ALLOW_DIRTY=1
#   was needed) on stdout and returns 0, or prints a FAIL line to stdout and
#   returns 1. ALLOW_DIRTY=1 is for a throwaway build that is never deployed.
release_commit_stamp() {
  _who="$1"
  _sha="$(git rev-parse --short=12 HEAD 2>/dev/null)" || _sha=""
  _dirt=""
  if [ -n "$_sha" ]; then
    _dirt="$(git status --porcelain 2>/dev/null | head -3 | tr '\n' ';' | sed 's/;$//; s/;/; /g')"
  fi
  if [ "${ALLOW_DIRTY:-}" = "1" ]; then
    if [ -z "$_sha" ]; then printf 'unknown-dirty'; return 0; fi
    if [ -n "$_dirt" ]; then printf '%s-dirty' "$_sha"; return 0; fi
    printf '%s' "$_sha"; return 0
  fi
  if [ -z "$_sha" ]; then
    echo "FAIL $_who: this is not a git checkout with a commit, so the build cannot name the commit it is built from. Build from a clone, or set ALLOW_DIRTY=1 for a throwaway build (stamped unknown-dirty, never deployed)"
    return 1
  fi
  if [ -n "$_dirt" ]; then
    echo "FAIL $_who: the working tree has uncommitted changes ($_dirt); the stamped commit would not be what was built. Commit or stash them, or set ALLOW_DIRTY=1 for a throwaway build (stamped $_sha-dirty, never deployed)"
    return 1
  fi
  printf '%s' "$_sha"
}
