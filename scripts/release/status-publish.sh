#!/usr/bin/env bash
# Publishes a signed status file (the switch for new swaps, pool additions and
# moves) to the STATUS KV namespace of one network, where the Worker reads it
# for /status.json (audit REL-7, docs/RELEASE.md section 7). Run on YOUR Mac
# by the person who holds the status publisher token. bash 3.2 safe.
#
#   CLOUDFLARE_STATUS_TOKEN_TESTNET="$T" bash scripts/release/status-publish.sh testnet ~/polkapool-status.json
#
# It changes ONLY that one KV value. It never builds, tests, deploys, lists or
# rolls back code, so a broken toolchain or a red test cannot block a halt,
# and a code rollback never changes what it published.
#
# Environment (never written to disk by this script):
#   CLOUDFLARE_STATUS_TOKEN_TESTNET  the testnet publisher token (testnet only);
#   CLOUDFLARE_STATUS_TOKEN_MAINNET  the mainnet publisher token (mainnet only).
#       Workers KV Storage Edit only (docs/RELEASE.md section 1). Kept in an
#       unexported variable; every Cloudflare token is removed from the
#       environment before anything runs, and only the wrangler process gets
#       it, as CLOUDFLARE_API_TOKEN. CLOUDFLARE_API_TOKEN itself is refused,
#       and so is a publisher token equal to a deploy token.
#   CLOUDFLARE_ACCOUNT_ID  required; not a secret
#   FIRST_PUBLISH=1        only for an empty namespace (the first publish);
#                          refused when KV already holds a file
#   STATUS_PUBLISH_RETRY_SLEEP  seconds between the site checks (default 10)
#
# Refuses unless: the app would accept the file for this network with at
# least 24 h left; its sequence is above the one in KV (read with the token;
# an unreadable value stops it, never skips the floor) and above the one the
# site serves (or this Mac last published); you type PUBLISH. Then it writes
# the value, reads it back, and checks what the site serves.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
ENV_NAME="${1:-}"
FILE="${2:-}"
case "$ENV_NAME" in
  testnet) NETWORK="polkadex-testnet"; HOST="swap-testnet.polkadex.ee"; TOKEN_VAR="CLOUDFLARE_STATUS_TOKEN_TESTNET"; DEPLOY_VAR="CLOUDFLARE_API_TOKEN_TESTNET"; OTHER_DEPLOY_VAR="CLOUDFLARE_API_TOKEN_MAINNET" ;;
  mainnet) NETWORK="polkadex"; HOST="swap.polkadex.ee"; TOKEN_VAR="CLOUDFLARE_STATUS_TOKEN_MAINNET"; DEPLOY_VAR="CLOUDFLARE_API_TOKEN_MAINNET"; OTHER_DEPLOY_VAR="CLOUDFLARE_API_TOKEN_TESTNET" ;;
  *) echo "usage: bash scripts/release/status-publish.sh testnet|mainnet <signed-status.json>"; exit 1 ;;
esac
die() { echo "FAIL status-publish: $1"; exit 1; }
. scripts/release/lib/wrangler.sh
step() { echo; echo "== $1"; }

step "1/5 environment"
unset PUBLISH_TOKEN DEPLOY_TOKEN OTHER_DEPLOY_TOKEN
eval "PUBLISH_TOKEN=\"\${$TOKEN_VAR:-}\""
eval "DEPLOY_TOKEN=\"\${$DEPLOY_VAR:-}\""
eval "OTHER_DEPLOY_TOKEN=\"\${$OTHER_DEPLOY_VAR:-}\""
SHARED_SET=""; [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && SHARED_SET=1
unset CLOUDFLARE_API_TOKEN CLOUDFLARE_API_TOKEN_TESTNET CLOUDFLARE_API_TOKEN_MAINNET CLOUDFLARE_STATUS_TOKEN_TESTNET CLOUDFLARE_STATUS_TOKEN_MAINNET CF_API_TOKEN CLOUDFLARE_API_KEY CF_API_KEY
[ -z "$SHARED_SET" ] || die "CLOUDFLARE_API_TOKEN is set. That shared name is retired (audit REL-4): every program started from that shell can read it. Run unset CLOUDFLARE_API_TOKEN, then pass $TOKEN_VAR on the publish line only (docs/RELEASE.md section 7)."
[ -n "$PUBLISH_TOKEN" ] || die "$TOKEN_VAR is not set. Pass the $ENV_NAME status publisher token (Workers KV Storage Edit only) on the publish line only (docs/RELEASE.md section 7); a deploy token is not used here."
[ "$PUBLISH_TOKEN" != "$DEPLOY_TOKEN" ] || die "$TOKEN_VAR is the same token as $DEPLOY_VAR. The status publisher token must be its own token, KV only (docs/RELEASE.md section 1)."
[ "$PUBLISH_TOKEN" != "$OTHER_DEPLOY_TOKEN" ] || die "$TOKEN_VAR is the same token as $OTHER_DEPLOY_VAR. The status publisher token must be its own token, KV only (docs/RELEASE.md section 1)."
unset DEPLOY_TOKEN OTHER_DEPLOY_TOKEN
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] || die "CLOUDFLARE_ACCOUNT_ID is not set (Cloudflare dashboard, Workers and Pages, right-hand column)."
# Files and variables wrangler would read that the release does not control
# (review S3 H1); checked again before every wrangler call (wrangler_kv).
check=0
wrangler_refuse status-publish || check=$?
[ "$check" -eq 0 ] || die "remove what is named above and run again; nothing has run yet"
[ -n "$FILE" ] || die "give the signed status file: bash scripts/release/status-publish.sh $ENV_NAME <signed-status.json>"
[ -f "$FILE" ] || die "$FILE does not exist"
KV_ID="$(awk -v e="\"$ENV_NAME\": {" 'index($0, e) { on = 1 } on && /"kv_namespaces"/ { s = $0; sub(/.*"id": "/, "", s); sub(/".*/, "", s); print s; exit }' wrangler.jsonc)"
printf '%s' "$KV_ID" | grep -Eq '^[0-9a-f]{32}$' || die "wrangler.jsonc env.$ENV_NAME has no STATUS KV namespace id (32 hex characters; found '${KV_ID:-nothing}'). Create the namespace and write its id there first (docs/RELEASE.md section 1b)."
echo "token: $TOKEN_VAR set (not shown; only wrangler gets it); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK); STATUS KV namespace: $KV_ID"
WORK=.deploy/publish
mkdir -p "$WORK" .deploy/history
CURRENT="$WORK/$ENV_NAME-kv-current.json"
READBACK="$WORK/$ENV_NAME-kv-readback.json"
rm -f "$CURRENT" "$READBACK"

# kv_guard: runs before every wrangler call, never inside a redirect, so its
# FAIL lines reach the terminal. A file can appear between two calls (review
# S3 H1); then the run stops and nothing more is written.
kv_guard() {
  local check=0
  wrangler_refuse status-publish || check=$?
  [ "$check" -eq 0 ] || die "a file or variable wrangler would read appeared during the run (above); stopped before the next wrangler call. Find out what wrote it before you publish again"
}
# wrangler_kv ARG...: one wrangler kv call on the STATUS namespace of this environment.
wrangler_kv() {
  wrangler_run "$PUBLISH_TOKEN" kv key "$@" --binding STATUS --env "$ENV_NAME" --remote
}
# kv_get OUT LOG: the STATUS value of this environment into OUT; wrangler's own output into LOG.
# A key that does not exist fails with wrangler's "Failed to fetch <url> - 404: Not Found";
# any other failure (401, 403, network) is never read as "empty".
kv_get() {
  kv_guard
  wrangler_kv get status.json > "$1" 2> "$2"
}

step "2/5 the file, with the app's rules"
check=0
node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --min-hours 24 "$FILE" || check=$?
[ "$check" -eq 0 ] || die "the app would not accept $FILE (reason above); nothing was published"

step "3/5 sequence floor: KV and the site"
check=0
kv_get "$CURRENT" "$WORK/kv-get.log" || check=$?
if [ "$check" -ne 0 ]; then
  if grep -Eq " - 404: " "$WORK/kv-get.log"; then
    rm -f "$CURRENT"
    [ "${FIRST_PUBLISH:-}" = "1" ] || die "the STATUS KV namespace holds no status file. If this is the first publish to it, run again with FIRST_PUBLISH=1 (docs/RELEASE.md section 1b); otherwise stop and find out why it is empty."
    echo "KV: empty (FIRST_PUBLISH=1)"
  else
    tail -5 "$WORK/kv-get.log"
    die "could not read the current status from KV (wrangler's message above). The floor is never skipped; fix the token or the network and run again."
  fi
else
  [ "${FIRST_PUBLISH:-}" != "1" ] || die "FIRST_PUBLISH=1 is set but KV already holds a status file; run again without it."
  if cmp -s "$CURRENT" "$FILE"; then
    echo "OK   status-publish: KV already holds exactly this file; nothing to publish"
    exit 0
  fi
  check=0
  node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --previous "$CURRENT" --strict-previous "$FILE" > /dev/null || check=$?
  [ "$check" -eq 0 ] || die "refused against the value in KV (reason above); nothing was published"
fi
LIVE="$(bash scripts/release/previous-status.sh "$ENV_NAME" "$HOST" .deploy)"
if [ -f "$LIVE" ]; then
  check=0
  node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --previous "$LIVE" "$FILE" > /dev/null || check=$?
  [ "$check" -eq 0 ] || die "refused against the file the site serves or this Mac last published, $LIVE (reason above); nothing was published"
fi
seq_of() { sed -n 's/.*\\"seq\\":\([0-9]*\).*/\1/p' "$1" | head -1; }
NEW_SEQ="$(seq_of "$FILE")"
if [ -f "$CURRENT" ]; then echo "sequence $(seq_of "$CURRENT") in KV, publishing $NEW_SEQ"; else echo "sequence: KV empty, publishing $NEW_SEQ"; fi

step "4/5 confirm"
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
echo "Publish to:   STATUS KV namespace $KV_ID (wrangler env $ENV_NAME), served at https://$HOST/status.json"
echo "File:         $FILE"
echo "sha256:       $($SHA "$FILE" | cut -d' ' -f1)"
echo "Code:         not touched (no build, no deploy)"
printf 'Type PUBLISH to continue: '
read -r answer
[ "$answer" = "PUBLISH" ] || die "not published"

step "5/5 write, read back, check the site"
kv_guard
check=0
wrangler_kv put status.json --path "$FILE" > "$WORK/kv-put.log" 2>&1 || check=$?
if [ "$check" -ne 0 ]; then
  tail -5 "$WORK/kv-put.log"
  die "wrangler kv key put failed (above); the live status is unchanged unless the message says otherwise. Run again."
fi
check=0
kv_get "$READBACK" "$WORK/kv-get.log" || check=$?
unset PUBLISH_TOKEN
[ "$check" -eq 0 ] && cmp -s "$READBACK" "$FILE" || die "the KV value read back is not the file just written; run again, and if it repeats, stop and check the namespace in the dashboard"
echo "OK   status-publish: KV now holds this file (sequence $NEW_SEQ)"
cp "$FILE" ".deploy/history/$ENV_NAME-status.json"
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NEW_SEQ" "$($SHA "$FILE" | cut -d' ' -f1)" >> ".deploy/history/$ENV_NAME-status.log"
# KV is read at the edge with up to about 60 s of caching, so the site can
# lag the write. A deployment from before the KV Worker still serves the file
# it was uploaded with: then this check says so and the next deploy fixes it.
tries=0
while :; do
  curl -fsS --max-time 20 -H 'Cache-Control: no-cache' -o "$WORK/$ENV_NAME-site.json" "https://$HOST/status.json" 2>/dev/null && cmp -s "$WORK/$ENV_NAME-site.json" "$FILE" && { echo "OK   status-publish: https://$HOST/status.json serves it"; break; }
  tries=$((tries + 1))
  if [ "$tries" -ge 7 ]; then
    echo "WARN status-publish: https://$HOST/status.json does not serve this file yet. KV can take about a minute; check again with bash scripts/release/verify-live.sh $ENV_NAME. If the live code is from before the KV Worker, it still serves its uploaded file until the next deploy (docs/RELEASE.md section 1b)."
    break
  fi
  sleep "${STATUS_PUBLISH_RETRY_SLEEP:-10}"
done
echo "Open the Status page of the app to see the new switch."
