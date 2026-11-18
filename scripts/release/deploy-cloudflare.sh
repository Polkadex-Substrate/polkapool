#!/usr/bin/env bash
# Deploys one release (the app code) to Cloudflare Workers static assets (M7).
# Run on YOUR Mac by the person who holds the deploy token of that network.
# bash 3.2 safe.
#
#   CLOUDFLARE_API_TOKEN_TESTNET="$T" bash scripts/release/deploy-cloudflare.sh testnet
#   CLOUDFLARE_API_TOKEN_MAINNET="$T" bash scripts/release/deploy-cloudflare.sh mainnet
#
# Environment (never written to disk by this script):
#   CLOUDFLARE_API_TOKEN_TESTNET  the testnet deploy token (testnet only);
#   CLOUDFLARE_API_TOKEN_MAINNET  the mainnet deploy token (mainnet only).
#       One token per network, each limited to its own Worker (audit REL-4,
#       docs/RELEASE.md section 1). The script keeps the token in an unexported
#       shell variable and removes every Cloudflare token from its environment
#       before it starts anything, so the build, the tests, the guards and the
#       live check never see it; only the `wrangler deploy` process gets it,
#       as CLOUDFLARE_API_TOKEN. The shared name CLOUDFLARE_API_TOKEN is
#       refused (every program started from that shell could read it), and so
#       is one token used for both networks or for the status publisher.
#   CLOUDFLARE_ACCOUNT_ID  required; not a secret
#   EXPECT_SHA             optional: the commit the release notes name
#
# The status file is NOT part of a deploy (audit REL-7): the Worker reads it
# from the STATUS KV namespace and scripts/release/status-publish.sh writes
# it. A deploy (or a rollback) never changes it; the script refuses a
# status.json in dist and the old STATUS_FILE variable.
#
# Refuses unless: the token rules above; wrangler.jsonc names a STATUS KV
# namespace id for this environment; the tree is clean; mainnet HEAD carries a
# signed vX.Y.Z-mainnet release tag (scripts/release/check-tag.sh, REL-8); two builds are byte-identical (repro-check, it also leaves dist/ for
# what follows); the unit tests pass; every guard passes; dist names this
# network and commit and holds no status.json; the upload directory has
# nothing secret-looking.
# Then it shows a summary, asks you to type DEPLOY, runs wrangler deploy,
# prints the version id and filesDigest, and checks the live site.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
ENV_NAME="${1:-}"
case "$ENV_NAME" in
  testnet) NETWORK="polkadex-testnet"; HOST="swap-testnet.polkadex.ee"; TOKEN_VAR="CLOUDFLARE_API_TOKEN_TESTNET"; OTHER_VAR="CLOUDFLARE_API_TOKEN_MAINNET"; OTHER_NET="mainnet"; STATUS_VAR="CLOUDFLARE_STATUS_TOKEN_TESTNET" ;;
  mainnet) NETWORK="polkadex"; HOST="swap.polkadex.ee"; TOKEN_VAR="CLOUDFLARE_API_TOKEN_MAINNET"; OTHER_VAR="CLOUDFLARE_API_TOKEN_TESTNET"; OTHER_NET="testnet"; STATUS_VAR="CLOUDFLARE_STATUS_TOKEN_MAINNET" ;;
  *) echo "usage: bash scripts/release/deploy-cloudflare.sh testnet|mainnet"; exit 1 ;;
esac
die() { echo "FAIL deploy: $1"; exit 1; }
. scripts/release/lib/wrangler.sh
step() { echo; echo "== $1"; }
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
[ ! -L .deploy ] && [ ! -L .deploy/site ] || die ".deploy must be a real directory, not a symlink (deploy removes .deploy/site and would follow it)"
mkdir -p .deploy/logs .deploy/history

step "1/8 environment"
# The token goes into an unexported variable, and every Cloudflare token is
# removed from the environment before any other command runs (audit REL-4).
unset DEPLOY_TOKEN OTHER_TOKEN STATUS_TOKEN
eval "DEPLOY_TOKEN=\"\${$TOKEN_VAR:-}\""
eval "OTHER_TOKEN=\"\${$OTHER_VAR:-}\""
eval "STATUS_TOKEN=\"\${$STATUS_VAR:-}\""
SHARED_SET=""; [ -n "${CLOUDFLARE_API_TOKEN:-}" ] && SHARED_SET=1
unset CLOUDFLARE_API_TOKEN CLOUDFLARE_API_TOKEN_TESTNET CLOUDFLARE_API_TOKEN_MAINNET CLOUDFLARE_STATUS_TOKEN_TESTNET CLOUDFLARE_STATUS_TOKEN_MAINNET CF_API_TOKEN CLOUDFLARE_API_KEY CF_API_KEY
[ -z "$SHARED_SET" ] || die "CLOUDFLARE_API_TOKEN is set. That shared name is retired (audit REL-4): every program started from that shell can read it. Run unset CLOUDFLARE_API_TOKEN (and remove it from .envrc or your shell profile), then pass $TOKEN_VAR on the deploy line only (docs/RELEASE.md section 5)."
if [ -z "$DEPLOY_TOKEN" ]; then
  [ -z "$OTHER_TOKEN" ] || die "$TOKEN_VAR is not set; only $OTHER_VAR is, and that token is for the $OTHER_NET Worker. Pass the $ENV_NAME deploy token as $TOKEN_VAR (docs/RELEASE.md section 5)."
  die "$TOKEN_VAR is not set. Pass it on the deploy line only (docs/RELEASE.md section 5); never put it in a file."
fi
[ "$DEPLOY_TOKEN" != "$OTHER_TOKEN" ] || die "$TOKEN_VAR and $OTHER_VAR hold the same token. Each network needs its own token, limited to its own Worker (docs/RELEASE.md section 1)."
[ "$DEPLOY_TOKEN" != "$STATUS_TOKEN" ] || die "$TOKEN_VAR is the same token as $STATUS_VAR. The deploy token and the status publisher token must be different tokens (docs/RELEASE.md section 1)."
unset OTHER_TOKEN STATUS_TOKEN
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] || die "CLOUDFLARE_ACCOUNT_ID is not set (Cloudflare dashboard, Workers and Pages, right-hand column)."
# Files and variables wrangler would read that the release does not control
# (review S3 H1). Checked again immediately before wrangler starts (step 8),
# because the build, the tests and the guards run in between.
check=0
wrangler_refuse deploy || check=$?
[ "$check" -eq 0 ] || die "remove what is named above and run again; nothing has run yet"
[ -z "${STATUS_FILE:-}" ] && [ -z "${NO_STATUS:-}" ] || die "STATUS_FILE is set, but the deploy no longer publishes the status file: the Worker reads it from KV. Publish it with bash scripts/release/status-publish.sh $ENV_NAME <file> (docs/RELEASE.md section 7), and deploy without STATUS_FILE or NO_STATUS."
KV_ID="$(awk -v e="\"$ENV_NAME\": {" 'index($0, e) { on = 1 } on && /"kv_namespaces"/ { s = $0; sub(/.*"id": "/, "", s); sub(/".*/, "", s); print s; exit }' wrangler.jsonc)"
printf '%s' "$KV_ID" | grep -Eq '^[0-9a-f]{32}$' || die "wrangler.jsonc env.$ENV_NAME has no STATUS KV namespace id (32 hex characters; found '${KV_ID:-nothing}'). Create the namespace and write its id there first (docs/RELEASE.md section 1b)."
echo "token: $TOKEN_VAR set (not shown; only wrangler gets it); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK); status KV namespace: $KV_ID"

step "2/8 clean tree, commit and tag"
[ -z "$(git status --porcelain)" ] || { git status --short; die "the working tree has changes; deploy only committed code"; }
SHA_FULL="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short=12 HEAD)"
TAG="$(git tag --points-at HEAD | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+-mainnet$' | head -1)"
if [ -n "${EXPECT_SHA:-}" ]; then
  case "$SHA_FULL" in "$EXPECT_SHA"*) ;; *) die "HEAD is $SHA_FULL, not EXPECT_SHA=$EXPECT_SHA" ;; esac
fi
# The release tag gate (audit REL-8): mainnet needs a signed vX.Y.Z-mainnet tag
# made by tag-release.sh on a pushed commit; testnet needs none. It only reads.
check=0
bash scripts/release/check-tag.sh "$ENV_NAME" || check=$?
[ "$check" -eq 0 ] || die "no valid release tag for $ENV_NAME (see the FAIL line above; docs/RELEASE.md section 6a)"
echo "commit $SHA_FULL ${TAG:-(no tag; testnet only)}"
# The previous upload copy is generated output. Remove it before any check
# runs so a stale copy can never affect the tests or the guards (a second
# deploy once failed on the SBOM left in it). Only this one folder; logs and
# history under .deploy are kept.
rm -rf .deploy/site
echo "removed the previous upload copy .deploy/site (generated; it is rebuilt in step 6; logs and history are kept)"

step "3/8 reproducible build ($NETWORK)"
check=0
RELEASE_NETWORK="$NETWORK" bash scripts/guards/mainnet-nulls.sh || check=$?
[ "$check" -eq 0 ] || die "the $NETWORK configuration is not releasable"
check=0
NETWORK="$NETWORK" bash scripts/release/repro-check.sh > .deploy/logs/repro.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/repro.log; die "repro-check failed (log: .deploy/logs/repro.log)"; }
grep -E '^(OK|FAIL)' .deploy/logs/repro.log

step "4/8 unit tests"
check=0
npm test > .deploy/logs/test.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/test.log; die "unit tests failed (full log: .deploy/logs/test.log)"; }
echo "tests passed"

step "5/8 guards"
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

step "6/8 assemble .deploy/site"
[ ! -e dist/status.json ] || die "dist/status.json exists. The status file is never part of the upload: the Worker reads it from KV (status-publish.sh). Remove it from the build and run again."
rm -rf .deploy/site
mkdir -p .deploy/site
cp -R dist/. .deploy/site/
check=0
NO_SECRETS_DIR=.deploy/site bash scripts/guards/no-secrets.sh || check=$?
[ "$check" -eq 0 ] || die "the upload directory contains something secret-looking"

step "7/8 confirm"
echo "Deploy to:     https://$HOST/  (wrangler env $ENV_NAME)"
echo "Commit:        $SHA_FULL ${TAG}"
echo "filesDigest:   $DIGEST  (covers dist and the Worker source)"
echo "worker source: $WORKER_DIGEST  (worker/index.ts, worker/notFound.ts, wrangler.jsonc)"
echo "status:        not part of a deploy; the live status file in KV is unchanged (status-publish.sh changes it)"
printf 'Type DEPLOY to continue: '
read -r answer
[ "$answer" = "DEPLOY" ] || die "not deployed"

step "8/8 wrangler deploy"
check=0
wrangler_refuse deploy || check=$?
[ "$check" -eq 0 ] || { unset DEPLOY_TOKEN; die "a file or variable wrangler would read appeared during the run (above); nothing was uploaded. Find out what wrote it before you deploy again"; }
check=0
wrangler_run "$DEPLOY_TOKEN" deploy --env "$ENV_NAME" 2>&1 | tee ".deploy/logs/wrangler-$ENV_NAME.log" || check=$?
unset DEPLOY_TOKEN
[ "$check" -eq 0 ] || die "wrangler deploy failed (log: .deploy/logs/wrangler-$ENV_NAME.log); the live site is unchanged unless the log says otherwise"
VERSION_ID="$(grep -oE 'Current Version ID: [0-9a-f-]+' ".deploy/logs/wrangler-$ENV_NAME.log" | sed 's/.*: //' | tail -1)"
printf '%s %s %s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SHA_FULL" "${TAG:--}" "${VERSION_ID:-unknown}" "$DIGEST" "status-in-kv" >> ".deploy/history/$ENV_NAME.log"
echo
echo "DEPLOYED $HOST"
echo "  version id:  ${VERSION_ID:-unknown (see the wrangler log)}"
echo "  commit:      $SHA_FULL ${TAG}"
echo "  filesDigest: $DIGEST"
echo "  worker source: $WORKER_DIGEST"
echo "  status:      unchanged (KV); publish a new one with status-publish.sh"
echo "  rollback:    docs/RELEASE.md section 8 (never to a version from before the status moved to KV)"
echo
bash scripts/release/verify-live.sh "$ENV_NAME"
