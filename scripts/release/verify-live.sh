#!/usr/bin/env bash
# Checks what Cloudflare actually serves against the local release (M7,
# LLD 8.1 step 8). Run on your Mac after a deploy, or on a schedule as the
# version monitor. bash 3.2 safe. Needs curl and the dist/ of the release.
#   bash scripts/release/verify-live.sh testnet
# Checks: version.json and release-manifest.json match dist; the served
# index.html is byte-identical to dist/index.html (so Cloudflare injected
# nothing: no Rocket Loader, Email Obfuscation, analytics beacon or minify);
# security headers present; hashed assets immutable; a missing asset is a 404; status.json served
# (and identical to .deploy/site/status.json when that exists).
# Exit 0 = all OK, 1 = something differs (each problem printed).
cd "$(dirname "$0")/../.." || exit 1
case "${1:-}" in
  testnet) HOST="swap-testnet.polkadex.ee" ;;
  mainnet) HOST="swap.polkadex.ee" ;;
  *) echo "usage: bash scripts/release/verify-live.sh testnet|mainnet"; exit 1 ;;
esac
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
BASE="https://$HOST"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/polkapool-live.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
FAILS=0
bad() { FAILS=$((FAILS + 1)); echo "FAIL verify-live: $1"; }
ok() { echo "OK   verify-live: $1"; }
sha_of() { $SHA "$1" | cut -d' ' -f1; }
[ -f dist/index.html ] || { echo "FAIL verify-live: dist/ not found; build the release first (scripts/release/build.sh)"; exit 1; }

tries=0
while :; do
  curl -fsS -H 'Cache-Control: no-cache' "$BASE/version.json" -o "$TMP/version.json" 2>/dev/null && cmp -s "$TMP/version.json" dist/version.json && break
  tries=$((tries + 1))
  if [ "$tries" -ge 6 ]; then bad "$BASE/version.json does not match dist/version.json after 6 tries"; break; fi
  sleep 10
done
[ "$tries" -lt 6 ] && ok "version.json matches ($(sed -n 's/.*"commit": "\([^"]*\)".*/\1/p' dist/version.json))"

if curl -fsS "$BASE/release-manifest.json" -o "$TMP/manifest.json" 2>/dev/null && cmp -s "$TMP/manifest.json" dist/release-manifest.json; then
  ok "release-manifest.json matches (filesDigest $(sed -n 's/.*"filesDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json))"
else
  bad "release-manifest.json served differs from dist or is missing"
fi

if curl -fsS "$BASE/" -o "$TMP/index.html" -D "$TMP/index.headers" 2>/dev/null; then
  if [ "$(sha_of "$TMP/index.html")" = "$(sha_of dist/index.html)" ]; then
    ok "index.html is byte-identical to dist (nothing injected)"
  else
    bad "index.html served differs from dist/index.html: Cloudflare is changing the page; turn off the features listed in docs/RELEASE.md"
    diff "$TMP/index.html" dist/index.html | head -10
  fi
  H="$TMP/index.headers"
  grep -qi "^content-security-policy:.*frame-ancestors 'none'" "$H" && ok "CSP header with frame-ancestors 'none'" || bad "no CSP response header with frame-ancestors 'none'"
  grep -qi '^x-frame-options: *DENY' "$H" && ok "X-Frame-Options DENY" || bad "X-Frame-Options DENY missing"
  grep -qi '^x-content-type-options: *nosniff' "$H" && ok "nosniff" || bad "X-Content-Type-Options nosniff missing"
  grep -qi '^referrer-policy: *no-referrer' "$H" && ok "Referrer-Policy" || bad "Referrer-Policy no-referrer missing"
  grep -qi '^permissions-policy:' "$H" && ok "Permissions-Policy" || bad "Permissions-Policy missing"
  grep -qi '^strict-transport-security: *max-age=' "$H" && ok "HSTS" || bad "Strict-Transport-Security missing"
  grep -qi '^cache-control:.*no-cache' "$H" && ok "index.html no-cache" || bad "index.html is not served with no-cache"
else
  bad "could not fetch $BASE/"
fi

ASSET="$(grep -oE 'src="\./assets/[^"]+\.js"' dist/index.html | head -1 | sed -E 's/src="\.\/(.*)"/\1/')"
if [ -n "$ASSET" ] && curl -fsS -o /dev/null -D "$TMP/asset.headers" "$BASE/$ASSET" 2>/dev/null; then
  grep -qi '^cache-control:.*immutable' "$TMP/asset.headers" && ok "hashed assets immutable" || bad "$ASSET is not served immutable: $(grep -i '^cache-control' "$TMP/asset.headers" | tr -d '\r')"
else
  bad "could not fetch the entry script $ASSET"
fi

# A missing file must be a real 404, never index.html (wrangler.jsonc has no SPA fallback)
# and never immutable: only real hashed files are.
MISS="assets/does-not-exist-$$.js"
CODE="$(curl -sS -o /dev/null -D "$TMP/miss.headers" -w '%{http_code}' "$BASE/$MISS" 2>/dev/null)"
if [ "$CODE" = "404" ] && ! grep -qi '^cache-control:.*immutable' "$TMP/miss.headers"; then ok "a missing asset is a 404 and not immutable"; else bad "/$MISS answered $CODE (want 404) $(grep -i '^cache-control' "$TMP/miss.headers" 2>/dev/null | tr -d '\r')"; fi

if curl -fsS "$BASE/status.json" -o "$TMP/status.json" -D "$TMP/status.headers" 2>/dev/null && grep -q '"sigs"' "$TMP/status.json"; then
  if [ -f .deploy/site/status.json ] && ! cmp -s "$TMP/status.json" .deploy/site/status.json; then
    bad "status.json served differs from .deploy/site/status.json"
  else
    ok "status.json served"
  fi
  grep -qi '^access-control-allow-origin: *\*' "$TMP/status.headers" || bad "status.json is not readable cross-origin"
else
  echo "     verify-live: no signed status.json is served; new swaps stay off until one is deployed (expected before the key ceremony)"
fi

if [ "$FAILS" -gt 0 ]; then echo "FAIL verify-live: $FAILS problem(s) on $HOST"; exit 1; fi
echo "OK   verify-live: $HOST serves this release unchanged"
