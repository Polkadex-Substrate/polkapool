#!/usr/bin/env bash
# Deploys one release to Cloudflare Workers static assets (M7). Run on YOUR
# Mac by the person who holds the Cloudflare token. bash 3.2 safe.
#
#   bash scripts/release/deploy-cloudflare.sh testnet
#   bash scripts/release/deploy-cloudflare.sh mainnet
#
# Environment (never written to disk by this script):
#   CLOUDFLARE_API_TOKEN   required; read by wrangler from the environment
#   CLOUDFLARE_ACCOUNT_ID  required; not a secret
#   STATUS_FILE            path to the signed status.json to publish
#   NO_STATUS=1            testnet only, before the key ceremony: deploy
#                          without status.json (new swaps stay off)
#   EXPECT_SHA             optional: the commit the release notes name
#
# Refuses unless: the tree is clean; mainnet HEAD carries a v* tag; two builds
# are byte-identical (repro-check, it also leaves dist/ for what follows); the
# unit tests pass; every guard passes; dist names this network and commit; the status file is accepted by
# the app's own rules for 24 h more and its sequence is higher than the one
# live at the target (fetched read-only; this machine's last deploy if that
# fetch fails); the upload directory has nothing secret-looking.
# Then it shows a summary, asks you to type DEPLOY, runs wrangler deploy,
# prints the version id and filesDigest, and checks the live site.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
ENV_NAME="${1:-}"
case "$ENV_NAME" in
  testnet) NETWORK="polkadex-testnet"; HOST="swap-testnet.polkadex.ee" ;;
  mainnet) NETWORK="polkadex"; HOST="swap.polkadex.ee" ;;
  *) echo "usage: bash scripts/release/deploy-cloudflare.sh testnet|mainnet"; exit 1 ;;
esac
die() { echo "FAIL deploy: $1"; exit 1; }
step() { echo; echo "== $1"; }
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
[ ! -L .deploy ] && [ ! -L .deploy/site ] || die ".deploy must be a real directory, not a symlink (deploy removes .deploy/site and would follow it)"
mkdir -p .deploy/logs .deploy/history

step "1/9 environment"
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || die "CLOUDFLARE_API_TOKEN is not set. Set it in this terminal only (docs/RELEASE.md, step 3); never put it in a file."
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] || die "CLOUDFLARE_ACCOUNT_ID is not set (Cloudflare dashboard, Workers and Pages, right-hand column)."
echo "token: set (not shown); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK)"
if [ -n "${STATUS_FILE:-}" ]; then
  [ -f "$STATUS_FILE" ] || die "STATUS_FILE=$STATUS_FILE does not exist"
elif [ "${NO_STATUS:-}" = "1" ] && [ "$ENV_NAME" = "testnet" ]; then
  echo "NO_STATUS=1: deploying without status.json; the app will keep new swaps off"
else
  die "set STATUS_FILE=/path/to/status.json (signed, docs/RELEASE.md step 6), or NO_STATUS=1 for a testnet deploy before the key ceremony"
fi

step "2/9 clean tree, commit and tag"
[ -z "$(git status --porcelain)" ] || { git status --short; die "the working tree has changes; deploy only committed code"; }
SHA_FULL="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short=12 HEAD)"
TAG="$(git tag --points-at HEAD | grep -E '^v[0-9]' | head -1)"
if [ -n "${EXPECT_SHA:-}" ]; then
  case "$SHA_FULL" in "$EXPECT_SHA"*) ;; *) die "HEAD is $SHA_FULL, not EXPECT_SHA=$EXPECT_SHA" ;; esac
fi
if [ "$ENV_NAME" = "mainnet" ] && [ -z "$TAG" ]; then die "mainnet deploys need a v* tag on HEAD ($SHORT)"; fi
echo "commit $SHA_FULL ${TAG:-(no tag; testnet only)}"
# The previous upload copy is generated output. Remove it before any check
# runs so a stale copy can never affect the tests or the guards (a second
# deploy once failed on the SBOM left in it). Only this one folder; logs and
# history under .deploy are kept.
rm -rf .deploy/site
echo "removed the previous upload copy .deploy/site (generated; it is rebuilt in step 7; logs and history are kept)"

step "3/9 reproducible build ($NETWORK)"
check=0
RELEASE_NETWORK="$NETWORK" bash scripts/guards/mainnet-nulls.sh || check=$?
[ "$check" -eq 0 ] || die "the $NETWORK configuration is not releasable"
check=0
NETWORK="$NETWORK" bash scripts/release/repro-check.sh > .deploy/logs/repro.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/repro.log; die "repro-check failed (log: .deploy/logs/repro.log)"; }
grep -E '^(OK|FAIL)' .deploy/logs/repro.log

step "4/9 unit tests"
check=0
npm test > .deploy/logs/test.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/test.log; die "unit tests failed (full log: .deploy/logs/test.log)"; }
echo "tests passed"

step "5/9 guards"
check=0
RELEASE_NETWORK="$NETWORK" npm run guards > .deploy/logs/guards.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { grep -E '^FAIL' .deploy/logs/guards.log; die "guards failed (log: .deploy/logs/guards.log)"; }
grep -E '^ALL GUARDS' .deploy/logs/guards.log
BUILT_NET="$(sed -n 's/.*"network": "\([^"]*\)".*/\1/p' dist/version.json)"
BUILT_COMMIT="$(sed -n 's/.*"commit": "\([^"]*\)".*/\1/p' dist/version.json)"
[ "$BUILT_NET" = "$NETWORK" ] || die "dist is for '$BUILT_NET', not $NETWORK"
[ "$BUILT_COMMIT" = "$SHORT" ] || die "dist names commit '$BUILT_COMMIT', not HEAD $SHORT"
DIGEST="$(sed -n 's/.*"filesDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json)"
[ -n "$DIGEST" ] || die "dist/release-manifest.json has no filesDigest"
WORKER_DIGEST="$(sed -n 's/.*"workerDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json)"
[ -n "$WORKER_DIGEST" ] || die "dist/release-manifest.json has no workerDigest (the not-found Worker source is part of the release fingerprint)"

step "6/9 status file"
STATUS_SHA="none"
if [ -n "${STATUS_FILE:-}" ]; then
  check=0
  # The rollback floor is the sequence that is LIVE (read-only fetch from the
  # target host), falling back to this machine's history (docs/RELEASE.md, 5).
  PREVIOUS="$(bash scripts/release/previous-status.sh "$ENV_NAME" "$HOST" .deploy)"
  node --no-warnings --experimental-strip-types scripts/release/status-verify.mjs --network "$NETWORK" --min-hours 24 \
    --previous "$PREVIOUS" "$STATUS_FILE" || check=$?
  [ "$check" -eq 0 ] || die "the status file is not publishable (reason above)"
  STATUS_SHA="$($SHA "$STATUS_FILE" | cut -d' ' -f1)"
fi

step "7/9 assemble .deploy/site"
rm -rf .deploy/site
mkdir -p .deploy/site
cp -R dist/. .deploy/site/
[ -n "${STATUS_FILE:-}" ] && cp "$STATUS_FILE" .deploy/site/status.json
check=0
NO_SECRETS_DIR=.deploy/site bash scripts/guards/no-secrets.sh || check=$?
[ "$check" -eq 0 ] || die "the upload directory contains something secret-looking"

step "8/9 confirm"
echo "Deploy to:     https://$HOST/  (wrangler env $ENV_NAME)"
echo "Commit:        $SHA_FULL ${TAG}"
echo "filesDigest:   $DIGEST  (covers dist and the Worker source)"
echo "worker source: $WORKER_DIGEST  (worker/index.ts, worker/notFound.ts, wrangler.jsonc)"
echo "status.json:   $STATUS_SHA"
printf 'Type DEPLOY to continue: '
read -r answer
[ "$answer" = "DEPLOY" ] || die "not deployed"

step "9/9 wrangler deploy"
check=0
WRANGLER_SEND_METRICS=false npx --no-install wrangler deploy --env "$ENV_NAME" 2>&1 | tee ".deploy/logs/wrangler-$ENV_NAME.log" || check=$?
[ "$check" -eq 0 ] || die "wrangler deploy failed (log: .deploy/logs/wrangler-$ENV_NAME.log); the live site is unchanged unless the log says otherwise"
VERSION_ID="$(grep -oE 'Current Version ID: [0-9a-f-]+' ".deploy/logs/wrangler-$ENV_NAME.log" | sed 's/.*: //' | tail -1)"
[ -n "${STATUS_FILE:-}" ] && cp "$STATUS_FILE" ".deploy/history/$ENV_NAME-status.json"
printf '%s %s %s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SHA_FULL" "${TAG:--}" "${VERSION_ID:-unknown}" "$DIGEST" "$STATUS_SHA" >> ".deploy/history/$ENV_NAME.log"
echo
echo "DEPLOYED $HOST"
echo "  version id:  ${VERSION_ID:-unknown (see the wrangler log)}"
echo "  commit:      $SHA_FULL ${TAG}"
echo "  filesDigest: $DIGEST"
echo "  worker source: $WORKER_DIGEST"
echo "  status.json: $STATUS_SHA"
echo "  rollback:    npx wrangler versions list --env $ENV_NAME, then npx wrangler rollback <older-version-id> --env $ENV_NAME"
echo
bash scripts/release/verify-live.sh "$ENV_NAME"
