#!/usr/bin/env bash
# Guard: the built index.html carries the Content Security Policy as a meta
# tag (LLD 7.2, PRD NFR-9) and loads no inline or third-party script or style.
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
CONNECT="$(directive connect-src)"
for src in $CONNECT; do
  case "$src" in
    connect-src|"'self'") ;;
    wss://*|https://*) ;;
    *) fail "connect-src entry '$src' is not 'self', wss:// or https://" ;;
  esac
done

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
finish "Fix src/config/csp.ts or index.html." "meta CSP present and strict; no inline or third-party script"
