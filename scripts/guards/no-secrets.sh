#!/usr/bin/env bash
# Guard: nothing secret-looking ships (M7). Scans every file of the built
# site: dist/ by default, or the directory in NO_SECRETS_DIR (relative to the
# repo root; deploy points it at .deploy/site, which also holds status.json).
# Fails on a private key block, a marked test key, the Cloudflare token
# variable name, well-known token formats, and a quoted secret-named
# assignment with a long value. Public keys and signatures are not secrets
# and are not matched.
GUARD_NAME=no-secrets
. "$(dirname "$0")/lib.sh"
make_tmp TMP_OUT "$GUARD_NAME" file guard || exit 1
trap 'rm -f "$TMP_OUT"' EXIT
DIR="${NO_SECRETS_DIR:-dist}"
# A direnv file may hold a Cloudflare token: it must never be tracked, and an
# untracked one must be ignored (list_files = tracked plus untracked-not-ignored).
list_files | grep -E '(^|/)\.envrc$' | while IFS= read -r _e; do
  printf 'FAIL %s: %s is in the repo tree (tracked, or untracked and not ignored). Add .envrc to .gitignore and run git rm --cached on it if it was added; a token in it must be rotated.\n' "$GUARD_NAME" "$_e"
done > "$TMP_OUT"
if [ -s "$TMP_OUT" ]; then cat "$TMP_OUT"; FAILS=$(grep -c . "$TMP_OUT"); : > "$TMP_OUT"; fi
if [ "$DIR" = "dist" ]; then
  require_dist
elif [ ! -d "$ROOT/$DIR" ]; then
  fail "$DIR not found under $ROOT; nothing was checked"
  finish "Nothing was checked."
fi

PATTERNS='-----BEGIN [A-Z ]*PRIVATE KEY-----|POLKAPOOL_TEST_SIGNER|CLOUDFLARE_API_TOKEN|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}'
ASSIGN='(secret|password|passphrase|private_?key|api_?key|api_?token|auth_?token|access_?token|client_?secret|mnemonic|seed_?phrase)["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9+/_=.-]{16,}["'"'"']'

(cd "$ROOT/$DIR" && find . -type f | LC_ALL=C sort) | while IFS= read -r f; do
  rel="$DIR/${f#./}"
  grep -noE -e "$PATTERNS" "$ROOT/$rel" 2>/dev/null | while IFS= read -r hit; do
    printf 'FAIL %s: %s:%s (looks like a secret; secrets never go into the site)\n' "$GUARD_NAME" "$rel" "$(printf '%s' "$hit" | cut -c1-120)"
  done
  grep -noiE -e "$ASSIGN" "$ROOT/$rel" 2>/dev/null | while IFS= read -r hit; do
    printf 'FAIL %s: %s:%s (a secret-named value; secrets never go into the site)\n' "$GUARD_NAME" "$rel" "$(printf '%s' "$hit" | cut -c1-120)"
  done
done > "$TMP_OUT"
if [ -s "$TMP_OUT" ]; then
  cat "$TMP_OUT"
  FAILS=$((FAILS + $(grep -c . "$TMP_OUT")))
fi
COUNT="$(cd "$ROOT/$DIR" && find . -type f | wc -l | tr -d ' ')"
if [ "$COUNT" -eq 0 ]; then
  fail "scanned zero files ($ROOT/$DIR); a guard that reads nothing proves nothing"
  finish "Nothing was checked. Build first."
fi
finish "Remove it from the source and rebuild; rotate it if it was real." "no secret-looking string in $DIR ($COUNT files)"
