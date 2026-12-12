#!/usr/bin/env bash
# Prints the path of the status file whose sequence a new one must beat (the
# rollback floor). bash 3.2 safe. Used by deploy-cloudflare.sh, step 6.
#   bash scripts/release/previous-status.sh testnet swap-testnet.polkadex.ee .deploy
# Prefers what is LIVE: a read-only GET of https://HOST/status.json (nothing is
# written to the host), saved as DIR/live-status.json. If that cannot be read,
# or the answer is not a status file (an HTML page, an error), falls back to
# DIR/history/ENV-status.json, the last file this machine deployed. If neither
# exists the printed path does not exist and the verifier skips the floor
# (a first deploy). The reason goes to stderr; stdout is only the path.
ENV_NAME="${1:-}"; HOST="${2:-}"; DIR="${3:-.deploy}"
[ -n "$ENV_NAME" ] && [ -n "$HOST" ] || { echo "usage: bash scripts/release/previous-status.sh testnet|mainnet HOST [DIR]" >&2; exit 1; }
LIVE="$DIR/live-status.json"
LOCAL="$DIR/history/$ENV_NAME-status.json"
mkdir -p "$DIR"
rm -f "$LIVE"
check=0
curl -fsS --max-time 20 -H 'Cache-Control: no-cache' -o "$LIVE" "https://$HOST/status.json" 2>/dev/null || check=$?
if [ "$check" -eq 0 ] && grep -q '"sigs"' "$LIVE" 2>/dev/null; then
  echo "Current source: the live status.json from $HOST" >&2
  echo "$LIVE"
  exit 0
fi
rm -f "$LIVE"
echo "Site: could not read the live status.json from $HOST" >&2
if [ -f "$LOCAL" ]; then
  echo "Fallback source: local history ($LOCAL)" >&2
else
  echo "Site sequence unavailable. No local history." >&2
fi
echo "$LOCAL"
