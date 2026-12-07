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

KEYED='/v[0-9]+/[A-Za-z0-9_-]{16,}|[?&](api[-_]?key|apikey|key|token|access[-_]?token)=|lb\.drpc\.(live|org)/|/[A-Za-z0-9_-]{32,}([/?#]|$)'
# 20 to 31 token characters count as a key only with a digit in them (a hyphenated
# word such as workflows-and-actions is a name, not a key).
MEDIUM='/[A-Za-z_-]*[0-9][A-Za-z0-9_-]*([/?#]|$)'
DEAD='onfinality\.io|radiumblock\.(co|io|xyz|com)'
URL_RE="(https?|wss?)://[^\"' <>)(\`]+"

scan_file() {
  _f="$1"
  case "$_f" in
    *.png|*.jpg|*.ico|*.woff|*.woff2|*.car) return 0 ;;
  esac
  grep -InoE "$URL_RE" "$ROOT/$_f" 2>/dev/null | while IFS= read -r hit; do
    _line="${hit%%:*}"
    _url="${hit#*:}"
    # The SBOM lists npm tarball URLs; package names can be 32+ characters,
    # which the path pattern reads as a key (package-lock.json is skipped for
    # the same reason). Only that one file and only the npm registry host.
    if [ "$_f" = "dist/sbom.cdx.json" ] && printf '%s\n' "$_url" | grep -qE '^https://registry\.npmjs\.org/'; then continue; fi
    case "$_f" in test/*) if sed -n "${_line}p" "$ROOT/$_f" | grep -qF 'keyed-url: fixture'; then continue; fi ;; esac
    # Credentials in the authority (user:pass@host) are a key in the URL.
    if printf '%s\n' "$_url" | grep -qE '^(https?|wss?)://[^/?#]*@'; then
      echo "$_f:$_line: $(printf '%s' "$_url" | sed -E 's#^((https?|wss?)://)[^/?\#]*@#\1<credentials>@#') has credentials in the URL authority (keyed URLs go only in the untracked deploy env file)"
      continue
    fi
    if printf '%s\n' "$_url" | grep -qE "$KEYED" || printf '%s\n' "$_url" | grep -oE '/[A-Za-z0-9_-]{20,31}([/?#]|$)' | grep -qE "$MEDIUM"; then
      echo "$_f:$_line: $_url (looks like a key in the URL; keyed URLs go only in the untracked deploy env file)"
    fi
  done
  grep -IniE "$DEAD" "$ROOT/$_f" 2>/dev/null | while IFS= read -r hit; do
    echo "$_f:${hit%%:*}: dead RPC vendor named (OnFinality and RadiumBlock are gone; remove the entry)"
  done
}

# scripts/release/deploy-tools/package-lock.json is a subset of package-lock.json, entry for entry
# (deploy-tools.mjs --check proves it in CI), so it is skipped for the same reason.
FILES="$(list_files scripts/guards test/guards package-lock.json scripts/release/deploy-tools/package-lock.json)"
if [ -d "$ROOT/dist" ]; then
  FILES="$FILES
$(cd "$ROOT" && find dist -type f | LC_ALL=C sort)"
fi
require_files "$FILES"

REPORT="$(printf '%s\n' "$FILES" | while IFS= read -r f; do [ -n "$f" ] && scan_file "$f"; done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r line; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$line"; done
  FAILS=$(printf '%s\n' "$REPORT" | wc -l | tr -d ' ')
fi
finish "Move the key to the untracked deploy env file and use a free endpoint here." "no keyed or dead-vendor URL in source or dist"
