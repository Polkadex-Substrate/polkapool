#!/usr/bin/env bash
# Guard: the built index.html carries the Content Security Policy as a meta
# tag (LLD 7.2, PRD NFR-9) and loads no inline or third-party script or style;
# every share page (dist/<tab>.html) carries the same CSP tag and scripts.
# A rel="canonical" link (the public address; it loads nothing) is allowed.
# Gateways may not pass our response headers, so the meta tag is the floor.
GUARD_NAME=csp-present
. "$(dirname "$0")/lib.sh"
make_tmp TMP_OUT "$GUARD_NAME" file guard || exit 1
trap 'rm -f "$TMP_OUT"' EXIT
require_dist

HTML="$ROOT/dist/index.html"
CSP="$(grep -oE '<meta http-equiv="Content-Security-Policy" content="[^"]+"' "$HTML" | sed -E 's/.*content="([^"]+)"/\1/' | sed "s/&#39;/'/g")"
if [ -z "$CSP" ]; then
  fail "dist/index.html has no <meta http-equiv=\"Content-Security-Policy\"> tag"
  finish "Add it through the vite staticHead plugin (src/config/csp.ts)."
fi
info "CSP: $CSP"

directive() {
  printf '%s\n' "$CSP" | tr ';' '\n' | sed -E 's/^[[:space:]]+//' | grep -E "^$1( |\$)" | head -1
}

[ "$(directive default-src)" = "default-src 'none'" ] || fail "default-src must be 'none' (got: $(directive default-src))"
SCRIPT="$(directive script-src)"
case "$SCRIPT" in
  "script-src 'self'"|"script-src 'self' 'wasm-unsafe-eval'") ;;
  *) fail "script-src must be 'self' plus at most 'wasm-unsafe-eval' (got: $SCRIPT)" ;;
esac
[ "$(directive style-src)" = "style-src 'self'" ] || fail "style-src must be 'self' only (got: $(directive style-src))"
[ "$(directive object-src)" = "object-src 'none'" ] || fail "object-src must be 'none'"
[ "$(directive base-uri)" = "base-uri 'none'" ] || fail "base-uri must be 'none'"
[ "$(directive form-action)" = "form-action 'none'" ] || fail "form-action must be 'none'"
if printf '%s\n' "$CSP" | grep -qE "'unsafe-inline'|'unsafe-eval'|'unsafe-hashes'|(^|[ ;])\*( |;|\$)"; then
  fail "CSP allows unsafe-inline, unsafe-eval, unsafe-hashes or a wildcard"
fi
# Source lists: no wildcard host and no scheme-only source anywhere (a bare
# `https:` or `wss:` allows every host; data: is allowed for images only).
SCHEME_ONLY='^[A-Za-z][A-Za-z0-9+.-]*:$'
check_sources() {
  _d="$1"
  for src in $(directive "$_d"); do
    case "$src" in
      "$_d"|"'self'"|"'none'") continue ;;
      *"*"*) fail "$_d entry '$src' has a wildcard host"; continue ;;
      data:) [ "$_d" = "img-src" ] && continue ;;
    esac
    if [[ $src =~ $SCHEME_ONLY ]]; then
      fail "$_d entry '$src' is a scheme-only source (it allows every host)"
    fi
  done
}
for d in connect-src img-src font-src manifest-src media-src frame-src worker-src; do
  check_sources "$d"
done
CONNECT="$(directive connect-src)"
for src in $CONNECT; do
  case "$src" in
    connect-src|"'self'") ;;
    wss://*|https://*) ;;
    *:) ;; # scheme-only: already reported above
    *) fail "connect-src entry '$src' is not 'self', wss:// or https://" ;;
  esac
done

# connect-src must be exactly what the network config produces (REL-11): no
# entry the config does not produce, no configured endpoint missing. The
# network comes from dist/version.json (release-files fails when that is absent).
if [ -f "$ROOT/dist/version.json" ]; then
  make_tmp CONNECT_OUT "$GUARD_NAME" file connect || exit 1
  CONNECT_CODE=0
  node --no-warnings --experimental-strip-types "$(dirname "$0")/csp-connect.mts" "$ROOT" "$CONNECT" > "$CONNECT_OUT" 2> "$CONNECT_OUT.err" || CONNECT_CODE=$?
  if [ "$CONNECT_CODE" -eq 0 ]; then
    while IFS= read -r l; do fail "$l"; done < "$CONNECT_OUT"
  else
    fail "connect-src could not be compared with the network config: $(head -c 300 "$CONNECT_OUT.err")"
  fi
  rm -f "$CONNECT_OUT" "$CONNECT_OUT.err"
else
  info "connect-src comparison with the network config skipped: no dist/version.json (release-files reports that)"
fi

# The meta tag only governs what comes after it: no <script> may precede it.
META_AT="$(grep -ob 'http-equiv="Content-Security-Policy"' "$HTML" | head -1 | cut -d: -f1)"
SCRIPT_AT="$(grep -ob '<script' "$HTML" | head -1 | cut -d: -f1)"
if [ -n "$SCRIPT_AT" ] && [ -n "$META_AT" ] && [ "$SCRIPT_AT" -lt "$META_AT" ]; then
  fail "the CSP meta tag comes after the first <script> tag; the policy does not cover it"
fi

# Every script must be an external file from this origin; no inline code.
grep -oE '<script[^>]*>' "$HTML" | while IFS= read -r tag; do
  case "$tag" in
    *'src="./'*) ;;
    *) echo "inline or foreign script tag: $tag" ;;
  esac
done > "$TMP_OUT" 2>/dev/null || true
if [ -s "$TMP_OUT" ]; then
  while IFS= read -r l; do fail "$l"; done < "$TMP_OUT"
fi
rm -f "$TMP_OUT"
# Nothing may load from another origin. The one exception is the canonical
# link, which names the app's own public address and loads nothing.
if grep -qiE '<script[^>]+src="(https?:)?//' "$HTML"; then
  fail "a script or link in dist/index.html points at another origin"
fi
FOREIGN_LINKS="$(grep -oiE '<link[^>]+>' "$HTML" | grep -viE 'rel="canonical"' | grep -iE 'href="(https?:)?//' || true)"
if [ -n "$FOREIGN_LINKS" ]; then
  fail "a script or link in dist/index.html points at another origin: $(printf '%s' "$FOREIGN_LINKS" | head -1 | cut -c1-120)"
fi
if grep -qE ' style="' "$HTML"; then
  fail "dist/index.html has an inline style attribute (blocked by style-src 'self')"
fi
# Share pages (dist/pool.html served at /pool, issue #187, DECISIONS 285) start the same app, so each must carry
# exactly the CSP meta tag and the script tags of index.html: one policy for every entry point.
INDEX_CSP_TAG="$(grep -oE '<meta http-equiv="Content-Security-Policy" content="[^"]+"' "$HTML" | head -1)"
INDEX_SCRIPTS="$(grep -oE '<script[^>]*>' "$HTML" | LC_ALL=C sort)"
SHARE_N=0
for PAGE in "$ROOT"/dist/*.html; do
  [ -f "$PAGE" ] || continue
  NAME="$(basename "$PAGE")"
  [ "$NAME" = "index.html" ] && continue
  SHARE_N=$((SHARE_N + 1))
  if [ "$(grep -oE '<meta http-equiv="Content-Security-Policy" content="[^"]+"' "$PAGE" | head -1)" != "$INDEX_CSP_TAG" ]; then
    fail "dist/$NAME has a CSP meta tag that differs from dist/index.html (every page starts the app and must run under the same policy)"
  fi
  if [ "$(grep -oE '<script[^>]*>' "$PAGE" | LC_ALL=C sort)" != "$INDEX_SCRIPTS" ]; then
    fail "dist/$NAME loads other scripts than dist/index.html (a share page must load the same app bundle and nothing else)"
  fi
done
finish "Fix src/config/csp.ts or index.html." "meta CSP present and strict; no inline or third-party script; $SHARE_N share page(s) under the same CSP and scripts"
