#!/usr/bin/env bash
# Scans every commit of git history (all refs) for the repo's no-secrets source
# patterns (scripts/release/lib/secret-patterns.sh, the same ones the
# no-secrets guard applies to the working tree). A secret deleted in a later
# commit is still in history, and a repo that goes public publishes history.
#   bash scripts/release/history-secret-scan.sh
# Prints, per commit and file with a hit, one line "commit <12 hex> path <path>";
# it NEVER prints the matched text. Exit 0 = none, 1 = any hit (or nothing to scan).
# Only lines a commit ADDED are read, so each secret is reported once, in the
# commit that introduced it. Skipped like the guard: lines carrying
# `secret-scan: test-fixture` or `secret-scan: format-header`, scripts/guards/
# and test/guards/ (they hold the patterns), images, fonts, lockfiles.
# A private key header alone is NOT a hit (code that checks for the header, a
# test stub with a short body: 12887088da20 and acfb80a73314 in this repo's
# history are exactly that). A header counts when a key body follows it: 40 or
# more base64 characters after the header on the same line (a space or an
# escaped \n between is fine) or alone on the very next added line. The
# working-tree guard keeps flagging a bare header, as before.
# HISTORY_SCAN_ROOT (default: the repo this script is in) picks the repository.
# bash 3.2 safe.
ROOT="${HISTORY_SCAN_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
. "$(dirname "$0")/lib/secret-patterns.sh"
. "$(dirname "$0")/lib/tmp.sh"
NAME=history-secret-scan
if ! git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  echo "FAIL $NAME: $ROOT is not a git repository; nothing was scanned"; exit 1
fi
COMMITS="$(git -C "$ROOT" rev-list --all 2>/dev/null | grep -c .)"
if [ "${COMMITS:-0}" -eq 0 ]; then echo "FAIL $NAME: no commits found in $ROOT; nothing was scanned"; exit 1; fi
make_tmp TMP "$NAME" dir polkapool-hist || exit 1
trap 'rm -rf "$TMP"' EXIT

# One pass per pattern set over the added lines of every commit, keeping only
# the commit marker, the file header and matching added lines. -m is not used:
# a merge adds no line that its parents did not.
# Each pass writes "commit path" pairs (no values) to $TMP/hits.
stream() {  # stream FLAG PATTERN [PREFIX] (PREFIX default ".*": anywhere in the line; "" anchors at the line start)
  git -C "$ROOT" log --all --no-merges -p -U0 --no-color --no-ext-diff --format='@@COMMIT@@ %H' 2>"$TMP/git.err" \
    | LC_ALL=C grep -aE -e '^@@COMMIT@@ |^\+\+\+ ' -e "^\\+${3-.*}($2)" $1 || true
}
# grep's -i would also match the commit/header markers case-insensitively; harmless (they are literal).
scan_pass() {  # scan_pass FLAG PATTERN [PREFIX]
  commit=""; path=""
  stream "$1" "$2" "${3-.*}" | while IFS= read -r line; do
    case "$line" in
      '@@COMMIT@@ '*) commit="${line#@@COMMIT@@ }"; path="" ;;
      '+++ /dev/null') path="" ;;
      '+++ b/'*) path="${line#+++ b/}" ;;
      '+++ '*) path="${line#+++ }" ;;
      +*)
        [ -n "$path" ] || continue
        case "$line" in *'secret-scan: test-fixture'*|*'secret-scan: format-header'*) continue ;; esac
        case "$path" in
          scripts/guards/*|test/guards/*|*.png|*.jpg|*.jpeg|*.gif|*.ico|*.woff|*.woff2|*.car|*.lock|package-lock.json) continue ;;
        esac
        printf '%s %s\n' "$(printf '%s' "$commit" | cut -c1-12)" "$path"
        ;;
    esac
  done
}
# pem_pass: header lines with the line after them (-A1, so adjacency is kept).
pem_pass() {
  commit=""; path=""; hdr=0
  git -C "$ROOT" log --all --no-merges -p -U0 --no-color --no-ext-diff --format='@@COMMIT@@ %H' 2>"$TMP/git.err" \
    | LC_ALL=C grep -aE -A1 -e '^@@COMMIT@@ |^\+\+\+ ' -e "^\\+.*($SECRET_PEM_HEADER)" \
    | while IFS= read -r line; do
    case "$line" in
      '@@COMMIT@@ '*) commit="${line#@@COMMIT@@ }"; path=""; hdr=0; continue ;;
      '+++ /dev/null') path=""; hdr=0; continue ;;
      '+++ b/'*) path="${line#+++ b/}"; hdr=0; continue ;;
      '+++ '*) path="${line#+++ }"; hdr=0; continue ;;
      --) hdr=0; continue ;;
    esac
    found=0
    case "$line" in
      +*)
        if [ "$hdr" -eq 1 ] && printf '%s\n' "$line" | LC_ALL=C grep -qE "^\\+[[:space:]]*$SECRET_KEY_BODY[[:space:]]*\$"; then found=1; fi
        hdr=0
        if printf '%s\n' "$line" | LC_ALL=C grep -qE -e "$SECRET_PEM_HEADER"; then
          if printf '%s\n' "$line" | LC_ALL=C grep -qE -e "$SECRET_PEM_HEADER([[:space:]]|\\\\r|\\\\n)*$SECRET_KEY_BODY"; then found=1; else hdr=1; fi
        fi
        ;;
      *) hdr=0 ;;
    esac
    [ "$found" -eq 1 ] || continue
    [ -n "$path" ] || continue
    case "$line" in *'secret-scan: test-fixture'*|*'secret-scan: format-header'*) continue ;; esac
    case "$path" in
      scripts/guards/*|test/guards/*|*.png|*.jpg|*.jpeg|*.gif|*.ico|*.woff|*.woff2|*.car|*.lock|package-lock.json) continue ;;
    esac
    printf '%s %s\n' "$(printf '%s' "$commit" | cut -c1-12)" "$path"
  done
}
: > "$TMP/hits"
pem_pass >> "$TMP/hits"
if [ -s "$TMP/git.err" ]; then echo "FAIL $NAME: git log failed: $(head -1 "$TMP/git.err")"; exit 1; fi
scan_pass "" "$SECRET_TOKEN_PATTERNS" >> "$TMP/hits"
if [ -s "$TMP/git.err" ]; then echo "FAIL $NAME: git log failed: $(head -1 "$TMP/git.err")"; exit 1; fi
scan_pass "-i" "$SECRET_ASSIGN" >> "$TMP/hits"
if [ -s "$TMP/git.err" ]; then echo "FAIL $NAME: git log failed: $(head -1 "$TMP/git.err")"; exit 1; fi
scan_pass "-i" "$SECRET_ENV_ASSIGN" "" >> "$TMP/hits"
if [ -s "$TMP/git.err" ]; then echo "FAIL $NAME: git log failed: $(head -1 "$TMP/git.err")"; exit 1; fi
sort -u "$TMP/hits" > "$TMP/hits.u"
N="$(grep -c . "$TMP/hits.u")"
if [ "$N" -gt 0 ]; then
  while read -r c p; do echo "FAIL $NAME: commit $c path $p (looks like a secret; the value is not printed)"; done < "$TMP/hits.u"
  NC="$(cut -d' ' -f1 "$TMP/hits.u" | sort -u | grep -c .)"
  echo "FAIL $NAME: $N hit(s) in $NC commit(s) of $COMMITS. Rotate anything real; then history must be rewritten or the repo published fresh, not just the files fixed."
  exit 1
fi
echo "OK   $NAME: no secret-looking string in $COMMITS commit(s) (all refs)"
