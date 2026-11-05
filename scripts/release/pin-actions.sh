#!/usr/bin/env bash
# Rewrites every workflow `uses: owner/repo@tag` to `uses: owner/repo@<commit
# sha> # tag`, so a moved or hijacked tag cannot change what CI runs (PRD
# NFR-10). bash 3.2 safe (macOS /bin/bash). Run it ON YOUR MAC, where GitHub is
# reachable; the build sandbox has no access to it and nothing here was run
# against the real network:
#   bash scripts/release/pin-actions.sh --dry-run
#   bash scripts/release/pin-actions.sh
# Then read `git diff .github`, commit, and switch the guard to failing: set
# ACTIONS_PINNED_MODE="fail" in scripts/guards/actions-pinned.conf.
#
# The only network step is `git ls-remote https://github.com/<owner>/<repo>.git
# refs/tags/<tag> refs/tags/<tag>^{}` (read-only, no token). An annotated tag
# has two lines; the peeled one (^{}) is the commit and is the one used. Lines
# already pinned by a 40-character SHA and local actions (./x) are left alone;
# docker:// references are not rewritten (pin them by hand with an @sha256
# digest, which the guard accepts). A tag that cannot be resolved stops the script
# before any file is changed. Test overrides: WORKFLOWS_DIR.
cd "$(dirname "$0")/../.." || exit 1
DRY=0
case "${1:-}" in
  '') ;;
  --dry-run) DRY=1 ;;
  *) echo "usage: bash scripts/release/pin-actions.sh [--dry-run]"; exit 1 ;;
esac
[ $# -le 1 ] || { echo "usage: bash scripts/release/pin-actions.sh [--dry-run]"; exit 1; }
WF="${WORKFLOWS_DIR:-.github/workflows}"
die() { echo "FAIL pin-actions: $1"; exit 1; }

FILES="$(ls "$WF"/*.yml "$WF"/*.yaml 2>/dev/null)"
[ -n "$FILES" ] || die "no workflow files under $WF"
. scripts/release/lib/tmp.sh
make_tmp TMP pin-actions dir polkapool-pin || exit 1
trap 'rm -rf "$TMP"' EXIT

# One reference per line: strip "uses:", quotes and a trailing comment.
# shellcheck disable=SC2086
grep -hE '^[[:space:]]*(-[[:space:]]+)?uses:' $FILES \
  | sed -E "s/^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]*//; s/[[:space:]]*#.*\$//; s/[\"']//g" \
  | sort -u > "$TMP/refs"

: > "$TMP/map"
COUNT=0
while IFS= read -r ref; do
  case "$ref" in
    ./*|docker://*|'') continue ;;
  esac
  case "$ref" in
    *@*) ;;
    *) die "$ref has no @ref; write the tag, for example @v4" ;;
  esac
  spec="${ref%@*}"
  tag="${ref##*@}"
  if printf '%s' "$tag" | grep -Eq '^[0-9a-f]{40}$'; then continue; fi
  repo="$(printf '%s' "$spec" | cut -d/ -f1-2)"
  url="https://github.com/$repo.git"
  check=0
  found="$(git ls-remote "$url" "refs/tags/$tag" "refs/tags/$tag^{}" 2>"$TMP/err" </dev/null)" || check=$?
  [ "$check" -eq 0 ] || die "git ls-remote failed for $url: $(head -n 1 "$TMP/err")"
  sha="$(printf '%s\n' "$found" | grep -F '^{}' | head -n 1 | cut -f1)"
  [ -n "$sha" ] || sha="$(printf '%s\n' "$found" | grep -v '^$' | head -n 1 | cut -f1)"
  printf '%s' "$sha" | grep -Eq '^[0-9a-f]{40}$' || die "$ref: no tag $tag found at $url (only tags are pinned; a branch name is not allowed)"
  printf '%s\t%s@%s\t%s\n' "$ref" "$spec" "$sha" "$tag" >> "$TMP/map"
  COUNT=$((COUNT + 1))
  if [ "$DRY" -eq 1 ]; then echo "would pin $ref -> $sha"; fi
done < "$TMP/refs"

if [ "$COUNT" -eq 0 ]; then echo "OK   pin-actions: nothing to pin (every uses: is already a commit SHA, local or docker)"; exit 0; fi
if [ "$DRY" -eq 1 ]; then echo "     dry run: no file was changed"; exit 0; fi

cat > "$TMP/rewrite.awk" <<'AWK'
BEGIN {
  while ((getline l < ENVIRON["MAP"]) > 0) { n = split(l, p, "\t"); if (n == 3) { to[p[1]] = p[2]; tg[p[1]] = p[3] } }
}
{
  if (match($0, /^[ \t]*(-[ \t]+)?uses:[ \t]*/)) {
    prefix = substr($0, 1, RLENGTH)
    ref = substr($0, RLENGTH + 1)
    sub(/[ \t]*#.*$/, "", ref)
    gsub(/["\047]/, "", ref)
    if (ref in to) { print prefix to[ref] " # " tg[ref]; changed = 1; next }
  }
  print
}
AWK
FILECOUNT=0
for f in $FILES; do
  check=0
  MAP="$TMP/map" awk -f "$TMP/rewrite.awk" "$f" > "$TMP/out.yml" || check=$?
  [ "$check" -eq 0 ] || die "could not rewrite $f"
  if ! cmp -s "$f" "$TMP/out.yml"; then
    cat "$TMP/out.yml" > "$f" || die "could not write $f"
    FILECOUNT=$((FILECOUNT + 1))
  fi
done
echo "OK   pin-actions: pinned $COUNT action reference(s) in $FILECOUNT file(s). Read git diff .github, commit, then set ACTIONS_PINNED_MODE=\"fail\" in scripts/guards/actions-pinned.conf"
