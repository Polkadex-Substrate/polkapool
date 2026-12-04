#!/usr/bin/env bash
# Guard: nothing secret-looking ships (M7). Scans every file of the built
# site: dist/ by default, or the directory in NO_SECRETS_DIR (relative to the
# repo root; deploy points it at .deploy/site, which also holds status.json).
# Fails on a private key block, a marked test key, the Cloudflare token
# variable name, well-known token formats, and a quoted secret-named
# assignment with a long value, and the unquoted form (.env KEY=value, export,
# YAML key: value, a bare mnemonic) at the start of a line. Public keys and signatures are not secrets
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
# Source tree (audit REL-20): the same token formats, key blocks and quoted
# secret-named values over every tracked or new source file, before the repo
# goes public. Not scanned: this guard and its tests (they hold the patterns)
# and any line that carries the marker `secret-scan: test-fixture` (test data) or
# `secret-scan: format-header` (a key file's first line, not a key). The names
# POLKAPOOL_TEST_SIGNER and CLOUDFLARE_API_TOKEN are legitimate in source (scripts
# and docs refuse or mention them), so only dist is checked for those.
# Runs with the default dist scan, or alone with NO_SECRETS_SOURCE_ONLY=1; the
# deploy scan of .deploy/site (NO_SECRETS_DIR) skips it.
. "$(dirname "$0")/../release/lib/secret-patterns.sh"  # SECRET_ASSIGN, SECRET_SRC_PATTERNS (shared with history-secret-scan.sh)
# Print only the pattern class of a matched text, never the text itself: a
# real secret must not land in a CI log. Argument: the matched text.
secret_class() {
  case "$1" in
    *PRIVATE\ KEY*) printf 'private key block' ;;
    POLKAPOOL_TEST_SIGNER|CLOUDFLARE_API_TOKEN) printf 'secret variable name' ;;
    *) if printf '%s' "$1" | grep -qE -e '^(AKIA|gh[pousr]_|github_pat_|xox[abprs]-|sk_live_|AIza)'; then printf 'known token format'; else printf 'secret-named assignment'; fi ;;
  esac
}
ASSIGN="$SECRET_ASSIGN"
SRC_PATTERNS="$SECRET_SRC_PATTERNS"
# grep returns 1 for a successful scan with no matches. Keep actual read errors fatal.
source_grep() {
  LC_ALL=C grep -a "$@" || [ "$?" -eq 1 ]
}
scan_source_batch() {
  local candidates file f hits hit n
  # The first pass uses the same expressions with case folding. Only candidate
  # files need the exact case rules, line numbers and fixture-marker checks.
  candidates=$(source_grep -ilE -e "$SRC_PATTERNS" -e "$ASSIGN" -e "^$SECRET_ENV_ASSIGN" "$@") || return 1
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    f=${file#"$ROOT"/}
    hits=$(source_grep -noE -e "$SRC_PATTERNS" "$file" &&
      source_grep -noiE -e "$ASSIGN" "$file" &&
      source_grep -noiE -e "^$SECRET_ENV_ASSIGN" "$file") || return 1
    while IFS= read -r hit; do
      [ -n "$hit" ] || continue
      n="${hit%%:*}"
      if sed -n "${n}p" "$file" | grep -qE 'secret-scan: (test-fixture|format-header)'; then continue; fi
      printf 'FAIL %s: %s:%s (%s; looks like a secret in the source tree, the value is not printed; remove it and rotate it if it was real, or mark a test fixture with "secret-scan: test-fixture" or a format header with "secret-scan: format-header")\n' "$GUARD_NAME" "$f" "$n" "$(secret_class "${hit#*:}")"
    done <<< "$hits"
  done <<< "$candidates"
}
scan_source() {
  local files f
  local -a batch=()
  files="$(list_files scripts/guards test/guards)" || return 1
  if [ "${NO_SECRETS_SOURCE_ONLY:-}" = "1" ]; then require_files "$files" "source tree"; fi
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    case "$f" in *.png|*.jpg|*.ico|*.woff|*.woff2|*.car|*.lock|package-lock.json) continue ;; esac
    batch+=("$ROOT/$f")
    if [ "${#batch[@]}" -eq 64 ]; then
      scan_source_batch "${batch[@]}" || return 1
      batch=()
    fi
  done <<< "$files"
  if [ "${#batch[@]}" -gt 0 ]; then scan_source_batch "${batch[@]}"; fi
}
if [ "$DIR" = "dist" ] || [ "${NO_SECRETS_SOURCE_ONLY:-}" = "1" ]; then
  scan_source > "$TMP_OUT" || fail "could not scan source files"
  if [ -s "$TMP_OUT" ]; then cat "$TMP_OUT"; FAILS=$((FAILS + $(grep -c . "$TMP_OUT"))); : > "$TMP_OUT"; fi
fi
if [ "${NO_SECRETS_SOURCE_ONLY:-}" = "1" ]; then
  finish "Remove it from the source." "no secret-looking string in the source tree"
fi
if [ "$DIR" = "dist" ]; then
  require_dist
elif [ ! -d "$ROOT/$DIR" ]; then
  fail "$DIR not found under $ROOT; nothing was checked"
  finish "Nothing was checked."
fi

PATTERNS='-----BEGIN [A-Z ]*PRIVATE KEY-----|POLKAPOOL_TEST_SIGNER|CLOUDFLARE_API_TOKEN|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}'

(cd "$ROOT/$DIR" && find . -type f | LC_ALL=C sort) | while IFS= read -r f; do
  rel="$DIR/${f#./}"
  LC_ALL=C grep -anoE -e "$PATTERNS" "$ROOT/$rel" 2>/dev/null | while IFS= read -r hit; do
    printf 'FAIL %s: %s:%s (%s; looks like a secret, the value is not printed; secrets never go into the site)\n' "$GUARD_NAME" "$rel" "${hit%%:*}" "$(secret_class "${hit#*:}")"
  done
  { LC_ALL=C grep -anoiE -e "$ASSIGN" "$ROOT/$rel" 2>/dev/null; LC_ALL=C grep -anoiE -e "^$SECRET_ENV_ASSIGN" "$ROOT/$rel" 2>/dev/null; } | while IFS= read -r hit; do
    printf 'FAIL %s: %s:%s (secret-named assignment; the value is not printed; secrets never go into the site)\n' "$GUARD_NAME" "$rel" "${hit%%:*}"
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
