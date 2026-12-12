#!/usr/bin/env bash
# Checks what Cloudflare actually serves against the local release (M7,
# LLD 8.1 step 8). Run on your Mac after a deploy, or on a schedule as the
# version monitor. bash 3.2 safe. Needs curl, Node 22, the release checkout
# with its dependencies and the corresponding dist/.
#   bash scripts/release/verify-live.sh testnet
# Checks: version.json first (a different live commit is ONE line and exit 1,
# nothing else is compared); version.json and release-manifest.json match dist; the served
# index.html is byte-identical to dist/index.html (so Cloudflare injected
# nothing: no Rocket Loader, Email Obfuscation, analytics beacon or minify);
# every file the release manifest lists is served with its sha256 (not a sample);
# security headers present; hashed assets immutable; each share page (/pool,
# issue #187) served with every security header of the root (its CSP header
# exactly the root's) and no-cache, /pool/ redirecting to it, every page's
# preview image (og:image) a 200 image/png with no-cache, and on mainnet /faucet
# a 404; a missing asset is a 404 with no-store; a GET of /api/feedback is a 405
# from the Worker (no report is ever sent); status.json served
# from KV by the Worker with no-store, CORS and JSON. Check its signatures,
# network and sequence against this release, plus byte equality with
# .deploy/history/<env>-status.json when available. Only a 404 before
# provisioning the keys and without publication history is informational.
# Before any check it prints which addresses the host resolves to on THIS
# machine (dig, then macOS dscacheutil, then getent: the first that answers),
# and if none does it stops with that one reason. Every failed request prints
# curl's own error line, its exit code and the HTTP code (000 = no response),
# so "works from elsewhere, fails on my Mac" shows where it breaks.
# Edge propagation: right after a deploy Cloudflare can serve the old file for
# a while (on 2026-11-20 a good upload showed 7 lazy assets as 404 and the
# manifest as different for a few minutes; a recheck was clean). So BOTH the
# version.json check and the whole content phase (manifest, index.html bytes,
# entry script, every manifest file) are tried up to 6 times, pausing
# VERIFY_LIVE_RETRY_SLEEP x try seconds after try 1..5 (default 10: 10, 20, 30,
# 40, 50 = 150 s per phase, 300 s at most in all; tests set it to 0). One clean
# try passes. If every try fails with the SAME problems, that is a real
# mismatch and is reported as one. If the failing set kept changing between
# tries, the run says "still propagating" (run again in a few minutes). Both
# exit 1: a mismatch is never passed.
# Exit 0 = all OK, 1 = something differs (each problem printed).
cd "$(dirname "$0")/../.." || exit 1
case "${1:-}" in
  testnet) HOST="swap-testnet.polkadex.ee"; NETWORK=polkadex-testnet ;;
  mainnet) HOST="swap.polkadex.ee"; NETWORK=polkadex ;;
  *) echo "usage: bash scripts/release/verify-live.sh testnet|mainnet"; exit 1 ;;
esac
# The daily monitor builds the deployed commit in a detached checkout. Its
# version of this verifier checks that build, with the release's own status keys.
DAILY=0
if [ "${2:-}" = --daily ]; then
  [ "$1" = testnet ] && [ -n "${3:-}" ] && cd "$3" || { echo "FAIL verify-live: expected the testnet release directory"; exit 1; }
  DAILY=1
fi
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
BASE="https://$HOST"
. scripts/release/lib/tmp.sh
make_tmp TMP verify-live dir polkapool-live || exit 1
trap 'rm -rf "$TMP"' EXIT
FAILS=0
bad() { FAILS=$((FAILS + 1)); echo "FAIL verify-live: $1"; }
ok() { echo "OK   verify-live: $1"; }
sha_of() { $SHA "$1" | cut -d' ' -f1; }
[ -f dist/index.html ] || { echo "FAIL verify-live: dist/ not found; build the release first (scripts/release/build.sh)"; exit 1; }

# fetch CURL_ARGS...: curl with its stderr kept. Sets CURL_RC (curl's exit code)
# and CURL_CODE (HTTP status, 000 when there was no response); returns CURL_RC.
CURL_RC=0; CURL_CODE=000
fetch() {
  CURL_RC=0
  if [ "$DAILY" -eq 1 ]; then set -- --max-time 20 "$@"; fi
  CURL_CODE="$(curl -sS "$@" -w '%{http_code}' 2>"$TMP/curl.err")" || CURL_RC=$?
  case "$CURL_CODE" in [0-9][0-9][0-9]) ;; *) CURL_CODE=000 ;; esac
  return "$CURL_RC"
}
# why: one line saying what the last fetch did, with curl's own error text.
why() {
  local msg
  msg="$(tr '\r\n' '  ' < "$TMP/curl.err" | sed -e 's/  */ /g' -e 's/^ //' -e 's/ $//' | cut -c1-300)"
  if [ "$CURL_RC" -eq 0 ]; then echo "curl ok, HTTP $CURL_CODE; the served file differs from dist"; return 0; fi
  echo "curl exit $CURL_RC, HTTP $CURL_CODE: ${msg:-no error text from curl}"
}

# Diagnostics first: what this machine resolves the host to, and the curl in use.
echo "     verify-live: $(uname -s 2>/dev/null) $(curl --version 2>/dev/null | head -1)"
addrs_from() { grep -E '^[0-9]{1,3}(\.[0-9]{1,3}){3}$|^[0-9A-Fa-f]*:[0-9A-Fa-f:.]*$' | sort -u | tr '\n' ' ' | sed 's/ $//'; }
TRIED=""; ADDRS=""; VIA=""
for tool in dig dscacheutil getent; do
  command -v "$tool" >/dev/null 2>&1 || continue
  TRIED="${TRIED:+$TRIED, }$tool"
  case "$tool" in
    dig) out="$(dig +short +time=3 +tries=1 "$HOST" A "$HOST" AAAA 2>/dev/null)" ;;
    dscacheutil) out="$(dscacheutil -q host -a name "$HOST" 2>/dev/null | sed -n -e 's/^ip_address: *//p' -e 's/^ipv6_address: *//p')" ;;
    getent) out="$(getent ahosts "$HOST" 2>/dev/null | awk '{print $1}')" ;;
  esac
  found="$(printf '%s\n' "$out" | addrs_from)"
  if [ -n "$found" ]; then ADDRS="$found"; VIA="$tool"; break; fi
  echo "     verify-live: $tool: no address for $HOST"
done
if [ -n "$ADDRS" ]; then
  echo "     verify-live: $HOST resolves to ($VIA): $ADDRS"
elif [ -n "$TRIED" ] && PROXY_VAR="$(for v in https_proxy HTTPS_PROXY all_proxy ALL_PROXY; do eval "[ -n \"\${$v:-}\" ]" && { echo "$v"; break; }; done)" && [ -n "$PROXY_VAR" ]; then
  # curl follows these variables and the proxy resolves the name, so a local miss proves nothing.
  # Only the variable's name is printed: its value can carry a password.
  echo "     verify-live: $HOST does not resolve on this machine (tried: $TRIED), but $PROXY_VAR is set, so curl may reach it through the proxy; the checks go on"
elif [ -n "$TRIED" ]; then
  echo "FAIL verify-live: $HOST does not resolve to any address on this machine (tried: $TRIED). This is DNS on this machine or network (VPN, filter, offline), not the release. Nothing else was checked."
  exit 1
else
  echo "     verify-live: no resolver tool found (dig, dscacheutil, getent); the address check is skipped"
fi

RETRY_MAX=6
[ "$DAILY" -eq 1 ] && RETRY_MAX=1 # The daily job retries network errors once.
# backoff N: the pause after try N (N x VERIFY_LIVE_RETRY_SLEEP seconds).
backoff() { sleep $(( ${VERIFY_LIVE_RETRY_SLEEP:-10} * $1 )); }
tries=0
while :; do
  fetch -f -H 'Cache-Control: no-cache' "$BASE/version.json" -o "$TMP/version.json" && cmp -s "$TMP/version.json" dist/version.json && break
  tries=$((tries + 1))
  if [ "$tries" -ge "$RETRY_MAX" ]; then
    # A different release is live (or none was deployed): say that once and stop.
    # Every later check would only compare this checkout with the OLD site and
    # blame Cloudflare for what is simply the missing deploy.
    LIVE_COMMIT="$(sed -n 's/.*"commit": *"\([^"]*\)".*/\1/p' "$TMP/version.json" 2>/dev/null | head -1)"
    DIST_COMMIT="$(sed -n 's/.*"commit": *"\([^"]*\)".*/\1/p' dist/version.json | head -1)"
    if [ "$CURL_RC" -eq 0 ] && [ -n "$LIVE_COMMIT" ] && [ -n "$DIST_COMMIT" ] && [ "$LIVE_COMMIT" != "$DIST_COMMIT" ]; then
      echo "FAIL verify-live: live release $LIVE_COMMIT, this checkout built $DIST_COMMIT: the deploy did not happen, another release is live, or it has not propagated yet: run \`bash scripts/release/verify-live.sh <env>\` again in a minute"
      exit 1
    fi
    bad "$BASE/version.json does not match dist/version.json after $RETRY_MAX tries ($(why))"
    break
  fi
  backoff "$tries"
done
[ "$tries" -lt "$RETRY_MAX" ] && ok "version.json matches ($(sed -n 's/.*"commit": "\([^"]*\)".*/\1/p' dist/version.json))"

# The content phase: one function so it can be tried again as a whole. It only
# prints OK/FAIL lines (it is run in a subshell, so its FAILS count and temp
# files cannot leak into the next try).
content_checks() {
  FAILS=0
if fetch -f "$BASE/release-manifest.json" -o "$TMP/manifest.json" && cmp -s "$TMP/manifest.json" dist/release-manifest.json; then
  ok "release-manifest.json matches (filesDigest $(sed -n 's/.*"filesDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json), which covers the not-found Worker source, digest $(sed -n 's/.*"workerDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json))"
else
  bad "release-manifest.json served differs from dist or is missing ($(why))"
fi


if fetch -f "$BASE/" -o "$TMP/index.cc"; then
  if [ "$(sha_of "$TMP/index.cc")" = "$(sha_of dist/index.html)" ]; then
    ok "index.html is byte-identical to dist (nothing injected)"
  else
    bad "index.html served differs from dist/index.html: Cloudflare is changing the page; turn off the features listed in docs/RELEASE.md"
    diff "$TMP/index.cc" dist/index.html | head -10
  fi
fi

ASSET="$(grep -oE 'src="\./assets/[^"]+\.js"' dist/index.html | head -1 | sed -E 's/src="\.\/(.*)"/\1/')"
if [ -n "$ASSET" ] && fetch -f -o /dev/null -D "$TMP/asset.headers" "$BASE/$ASSET"; then
  grep -qi '^cache-control:.*immutable' "$TMP/asset.headers" && ok "hashed assets immutable" || bad "$ASSET is not served immutable: $(grep -i '^cache-control' "$TMP/asset.headers" | tr -d '\r')"
else
  if [ -z "$ASSET" ]; then bad "dist/index.html names no entry script (./assets/*.js)"; else bad "could not fetch the entry script $ASSET ($(why))"; fi
fi

# Every file the release manifest lists, fetched and hashed (audit REL-2): a
# changed chunk, font or SBOM is caught, not only index.html and the entry
# script. The served manifest was compared with dist above; these hashes come
# from dist's copy. _headers and _redirects are read by Cloudflare and never
# served (their effect is the header checks above); index.html is served at /
# and a share page such as pool.html at /pool (html_handling auto-trailing-slash
# redirects /index.html and /pool.html there; issue #187).
awk '
  /^  "files": \[/ { on = 1; next }
  on && /^  \]/ { on = 0 }
  on && /"path": "/ { p = $0; sub(/.*"path": "/, "", p); sub(/".*/, "", p) }
  on && /"sha256": "/ { h = $0; sub(/.*"sha256": "/, "", h); sub(/".*/, "", h); print h " " p }
' dist/release-manifest.json > "$TMP/manifest.files"
SERVED_N=0; SERVED_BAD=0
while read -r want path; do
  case "$path" in
    _headers|_redirects) continue ;;
    index.html) url="$BASE/" ;;
    */*) url="$BASE/$path" ;;
    *.html) url="$BASE/${path%.html}" ;;
    *) url="$BASE/$path" ;;
  esac
  SERVED_N=$((SERVED_N + 1))
  # version.json was fetched (with retries) at the start; its served bytes are hashed, not fetched again.
  if [ "$path" = "version.json" ]; then
    got="$( [ -f "$TMP/version.json" ] && sha_of "$TMP/version.json" )"
    if [ "$got" != "$want" ]; then SERVED_BAD=$((SERVED_BAD + 1)); bad "version.json served differs from the release manifest (sha256 ${got:-none}, want $want)"; fi
  elif fetch -f "$url" -o "$TMP/served.file"; then
    got="$(sha_of "$TMP/served.file")"
    if [ "$got" != "$want" ]; then SERVED_BAD=$((SERVED_BAD + 1)); bad "$path served differs from the release manifest (sha256 $got, want $want)"; fi
  else
    SERVED_BAD=$((SERVED_BAD + 1)); bad "could not fetch $path listed in the release manifest ($(why))"
  fi
done < "$TMP/manifest.files"
if [ "$SERVED_N" -eq 0 ]; then bad "dist/release-manifest.json lists no files to compare; rebuild the release (scripts/release/build.sh)"
elif [ "$SERVED_BAD" -eq 0 ]; then ok "all $SERVED_N files in the release manifest are served byte-identical"; fi

}

PROPAGATING=0
try=0; PREV=""; SAME=1; SETTLED=0
while :; do
  try=$((try + 1))
  ( content_checks ) > "$TMP/content.$try" 2>&1
  grep '^FAIL verify-live:' "$TMP/content.$try" | sort > "$TMP/content.$try.fails"
  if [ ! -s "$TMP/content.$try.fails" ]; then SETTLED=1; break; fi
  if [ -n "$PREV" ] && ! cmp -s "$PREV" "$TMP/content.$try.fails"; then SAME=0; fi
  PREV="$TMP/content.$try.fails"
  [ "$try" -ge "$RETRY_MAX" ] && break
  backoff "$try"
done
cat "$TMP/content.$try"
if [ "$SETTLED" -eq 1 ]; then
  [ "$try" -gt 1 ] && echo "     verify-live: the content checks were clean on try $try of $RETRY_MAX (the edge was still propagating before that)"
else
  FAILS=$((FAILS + $(grep -c . "$TMP/content.$try.fails")))
  if [ "$SAME" -eq 1 ]; then
    echo "FAIL verify-live: the same content problems appeared on all $RETRY_MAX tries: this is a real mismatch, not propagation"
  else
    PROPAGATING=1
    echo "FAIL verify-live: still propagating: the failing content checks changed between the $RETRY_MAX tries, so the edge has not settled and nothing is confirmed wrong; run \`bash scripts/release/verify-live.sh <env>\` again in a few minutes"
  fi
fi

if fetch -f "$BASE/" -o "$TMP/index.html" -D "$TMP/index.headers"; then
  H="$TMP/index.headers"
  grep -qi "^content-security-policy:.*frame-ancestors 'none'" "$H" && ok "CSP header with frame-ancestors 'none'" || bad "no CSP response header with frame-ancestors 'none'"
  grep -qi '^x-frame-options: *DENY' "$H" && ok "X-Frame-Options DENY" || bad "X-Frame-Options DENY missing"
  grep -qi '^x-content-type-options: *nosniff' "$H" && ok "nosniff" || bad "X-Content-Type-Options nosniff missing"
  grep -qi '^referrer-policy: *no-referrer' "$H" && ok "Referrer-Policy" || bad "Referrer-Policy no-referrer missing"
  grep -qi '^permissions-policy:' "$H" && ok "Permissions-Policy" || bad "Permissions-Policy missing"
  grep -qi '^strict-transport-security: *max-age=' "$H" && ok "HSTS" || bad "Strict-Transport-Security missing"
  grep -qi '^cache-control:.*no-cache' "$H" && ok "index.html no-cache" || bad "index.html is not served with no-cache"
else
  bad "could not fetch $BASE/ ($(why))"
fi

# Share addresses and link previews (issue #187, DECISIONS 285). Each tab's page
# (dist/pool.html) is served at /pool by the static asset layer, with every
# security header of the root (its CSP header exactly the root's) and no-cache
# (its bytes were compared above); /pool/ redirects to /pool (html_handling
# auto-trailing-slash); the preview image every page names (og:image, under
# $BASE/og/) answers 200 image/png with no-cache; and on mainnet /faucet is a
# 404 (the Faucet tab is testnet only).
# preview_check PAGE FILE: the og:image of dist/FILE, served at PAGE. Prints the
# image URL on success; a problem is reported with bad and returns 1.
preview_check() {
  local img
  img="$(grep -oE '<meta property="og:image" content="[^"]*"' "dist/$2" | head -1 | sed -E 's/.*content="([^"]*)"/\1/')"
  case "$img" in
    "$BASE"/og/*.png) ;;
    *) bad "dist/$2 names no preview image under $BASE/og/ (og:image: ${img:-none})"; return 1 ;;
  esac
  if ! fetch -f -o /dev/null -D "$TMP/og.headers" "$img"; then
    bad "could not fetch the preview image of $1, $img ($(why))"; return 1
  fi
  if ! grep -qi '^content-type: *image/png' "$TMP/og.headers"; then
    bad "the preview image of $1, $img, is not served as image/png ($(grep -i '^content-type:' "$TMP/og.headers" | tail -1 | tr -d '\r' | sed 's/^[Cc][Oo][Nn][Tt][Ee][Nn][Tt]-[Tt][Yy][Pp][Ee]: */content-type: /' | grep . || echo 'no content-type'))"
    return 1
  fi
  if ! grep -qi '^cache-control:.*no-cache' "$TMP/og.headers"; then
    bad "the preview image of $1, $img, is not served with no-cache ($(cache_control_of "$TMP/og.headers"))"
    return 1
  fi
  echo "$img"
}
# cache_control_of FILE: the last Cache-Control line of saved headers, lower-cased name, or a note that there is none.
cache_control_of() {
  grep -i '^cache-control:' "$1" | tail -1 | tr -d '\r' | sed 's/^[Cc][Aa][Cc][Hh][Ee]-[Cc][Oo][Nn][Tt][Rr][Oo][Ll]: */cache-control: /' | grep . || echo 'no Cache-Control header'
}
# csp_of FILE: the value of the Content-Security-Policy header in saved headers.
csp_of() { grep -i '^content-security-policy:' "$1" | tail -1 | tr -d '\r' | sed 's/^[^:]*: *//'; }
ROOT_CSP="$(csp_of "$TMP/index.headers" 2>/dev/null)"
if IMG="$(preview_check / index.html)"; then ok "/ names its preview image $IMG, served as image/png"; else printf '%s\n' "$IMG"; FAILS=$((FAILS + $(printf '%s\n' "$IMG" | grep -c '^FAIL'))); fi
for PAGE_FILE in dist/*.html; do
  NAME="${PAGE_FILE#dist/}"
  [ "$NAME" = "index.html" ] && continue
  [ -f "$PAGE_FILE" ] || continue
  P="/${NAME%.html}"; PBAD=0
  if fetch -f -o /dev/null -D "$TMP/share.headers" "$BASE$P"; then
    SH="$TMP/share.headers"
    if ! grep -qi "^content-security-policy:.*frame-ancestors 'none'" "$SH"; then PBAD=1; bad "$P has no CSP response header with frame-ancestors 'none'"
    elif [ "$(csp_of "$SH")" != "$ROOT_CSP" ]; then PBAD=1; bad "$P has a CSP response header that differs from the root's (content-security-policy: $(csp_of "$SH"))"; fi
    grep -qi '^x-frame-options: *DENY' "$SH" || { PBAD=1; bad "$P is served without X-Frame-Options DENY"; }
    grep -qi '^x-content-type-options: *nosniff' "$SH" || { PBAD=1; bad "$P is served without X-Content-Type-Options nosniff"; }
    grep -qi '^referrer-policy: *no-referrer' "$SH" || { PBAD=1; bad "$P is served without Referrer-Policy no-referrer"; }
    grep -qi '^permissions-policy:' "$SH" || { PBAD=1; bad "$P is served without a Permissions-Policy"; }
    grep -qi '^strict-transport-security: *max-age=' "$SH" || { PBAD=1; bad "$P is served without Strict-Transport-Security"; }
    grep -qi '^cache-control:.*no-cache' "$SH" || { PBAD=1; bad "$P is not served with no-cache ($(cache_control_of "$SH"))"; }
  else
    PBAD=1; bad "could not fetch the share page $P ($(why))"
  fi
  fetch -o /dev/null -D "$TMP/slash.headers" "$BASE$P/"
  LOCATION="$(grep -i '^location:' "$TMP/slash.headers" 2>/dev/null | tail -1 | tr -d '\r' | sed 's/^[^:]*: *//')"
  case "$CURL_CODE" in
    301|302|303|307|308) case "$LOCATION" in "$P"|"$BASE$P") ;; *) PBAD=1; bad "$P/ redirects to ${LOCATION:-nowhere}, want $P" ;; esac ;;
    *) PBAD=1; bad "$P/ answered HTTP $CURL_CODE, want a redirect to $P (wrangler.jsonc assets.html_handling \"auto-trailing-slash\")" ;;
  esac
  if IMG="$(preview_check "$P" "$NAME")"; then
    [ "$PBAD" -eq 0 ] && ok "$P is served with the security headers and no-cache, $P/ redirects to it, and its preview image $IMG is served as image/png"
  else
    printf '%s\n' "$IMG"; FAILS=$((FAILS + $(printf '%s\n' "$IMG" | grep -c '^FAIL')))
  fi
done

# The Faucet tab exists on testnet only (src/ui/shareLinks.ts shareTabs), so mainnet has no /faucet page.
if [ "$1" = "mainnet" ]; then
  fetch -o /dev/null "$BASE/faucet"
  if [ "$CURL_RC" -ne 0 ]; then bad "answered nothing for /faucet ($(why))"
  elif [ "$CURL_CODE" = "404" ]; then ok "/faucet answers 404 on mainnet (the Faucet tab is testnet only)"
  else bad "/faucet answered HTTP $CURL_CODE on mainnet, want 404 (the Faucet tab is testnet only)"; fi
fi

# A missing file must be a real 404, never index.html (wrangler.jsonc has no SPA fallback),
# and no browser may keep it: Cache-Control no-store, set by the not-found Worker
# (worker/index.ts). The asset layer would send it under the /assets/* immutable rule.
MISS="assets/does-not-exist-$$.js"
fetch -o /dev/null -D "$TMP/miss.headers" "$BASE/$MISS"; MISS_RC=$CURL_RC; CODE="$CURL_CODE"
MISS_CC="$(grep -i '^cache-control:' "$TMP/miss.headers" 2>/dev/null | tail -1 | tr -d '\r' | sed 's/^[Cc][Aa][Cc][Hh][Ee]-[Cc][Oo][Nn][Tt][Rr][Oo][Ll]: */cache-control: /')"
if [ "$MISS_RC" -ne 0 ]; then bad "answered nothing for /$MISS ($(why))"
elif [ "$CODE" != "404" ]; then bad "/$MISS answered HTTP $CODE, want 404 (a missing file must never be index.html or any other file)"
elif printf '%s' "$MISS_CC" | grep -qi 'no-store' && ! printf '%s' "$MISS_CC" | grep -qi 'immutable'; then ok "a missing asset is a 404 with Cache-Control no-store (the not-found Worker answered)"
else bad "/$MISS is a 404 that browsers may keep (${MISS_CC:-no Cache-Control header}); want no-store. The not-found Worker (worker/index.ts, wrangler.jsonc \"main\") did not answer it: check that this deploy included it (docs/RELEASE.md section 6)"; fi

# The problem report endpoint (DECISIONS 280, docs/FEEDBACK.md): the Worker runs
# first for /api/feedback and refuses anything but POST with 405. A GET shows the
# Worker handles the path without sending a report; this script never POSTs.
fetch -o /dev/null -D "$TMP/feedback.headers" "$BASE/api/feedback"; FB_RC=$CURL_RC; FB_CODE="$CURL_CODE"
if [ "$FB_RC" -ne 0 ]; then bad "/api/feedback answered nothing ($(why))"
elif [ "$FB_CODE" = "405" ]; then ok "/api/feedback answers a GET with 405 (the Worker handles it; no report was sent)"
elif [ "$FB_CODE" = "404" ]; then bad "/api/feedback answered HTTP 404: the endpoint is missing: the Worker did not handle it (run_worker_first in wrangler.jsonc, or an older Worker)"
else bad "/api/feedback answered HTTP $FB_CODE, want 405 (the Worker refuses a GET; only the app's POST sends a report)"; fi

# The status file is not part of the release: the Worker reads it from the
# STATUS KV namespace (audit REL-7). What the site serves must be the file
# this Mac last published (status-publish.sh keeps it in .deploy/history).
PUBLISHED=".deploy/history/$1-status.json"
if fetch -f "$BASE/status.json" -o "$TMP/status.json" -D "$TMP/status.headers" && [ "$CURL_CODE" = 200 ]; then
  # Use the downloaded file for both checks. A signed halt is valid evidence.
  if result="$(node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" "$TMP/status.json" 2>&1)"; then
    ok "status.json verified: $result"
    if [ ! -f "$PUBLISHED" ]; then
      ok "status.json served from KV"
    elif cmp -s "$TMP/status.json" "$PUBLISHED"; then
      ok "status.json served from KV, identical to the file this Mac last published"
    else
      bad "status.json served differs from $PUBLISHED, the file this Mac last published (if someone published since, copy theirs to that path)"
    fi
  elif [ -f "$PUBLISHED" ]; then
    bad "status.json was published from this Mac ($PUBLISHED) but is not served with valid signatures for this release: $result"
  else
    bad "status.json rejected by this release: $result"
  fi
  grep -qi '^cache-control:.*no-store' "$TMP/status.headers" || bad "status.json is not served with Cache-Control no-store (the Worker, worker/index.ts, sets it)"
  grep -qi '^access-control-allow-origin: *\*' "$TMP/status.headers" || bad "status.json is not readable cross-origin"
  grep -qi '^content-type: *application/json' "$TMP/status.headers" || bad "status.json is not served as application/json"
elif [ "$DAILY" -eq 1 ]; then
  bad "status.json missing or malformed ($(why))"
elif [ -f "$PUBLISHED" ]; then
  bad "status.json was published from this Mac ($PUBLISHED) but is not served with its signatures ($(why))"
elif [ "$CURL_RC" = 22 ] && [ "$CURL_CODE" = 404 ] && node --no-warnings --experimental-strip-types --input-type=module -e '
  import { NETWORKS } from "./src/config/networks.ts";
  process.exit(NETWORKS[process.argv[1]].status.publicKeys === null ? 0 : 1);
' "$NETWORK"; then
  echo "     verify-live: no signed status.json is served; new swaps stay off until one is published to KV (status-publish.sh); expected before the key ceremony"
else
  bad "status.json check failed: no signed status.json is served to this runner ($(why))"
fi

if [ "$FAILS" -gt 0 ]; then echo "FAIL verify-live: $FAILS problem(s) on $HOST"; exit 1; fi
echo "OK   verify-live: $HOST serves this release unchanged"
