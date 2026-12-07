#!/usr/bin/env bash
# Deploys one release (the app code) to Cloudflare Workers static assets (M7).
# Run on your Mac by the person who holds the deploy token of that network,
# or (testnet only, --upload-only) by the GitHub deploy job. bash 3.2 safe.
#
#   CLOUDFLARE_ACCOUNT_ID=... bash scripts/release/deploy-cloudflare.sh testnet
#   CLOUDFLARE_ACCOUNT_ID=... bash scripts/release/deploy-cloudflare.sh mainnet
#
# The deploy token (one per network, docs/RELEASE.md section 1) is NEVER taken
# from the environment (review S3 M2): the environment a process starts with
# can be read by every program of the same user (Linux /proc/<pid>/environ,
# macOS ps eww), and unset does not clear it. The script refuses every token
# variable, asks for the token after you type DEPLOY (or, with
# TOKEN_FROM_KEYCHAIN=1, reads the macOS Keychain entry polkapool-deploy-testnet
# or polkapool-deploy-mainnet), keeps it in an unexported shell variable, and
# gives it to the `wrangler deploy` process only, as CLOUDFLARE_API_TOKEN
# (scripts/release/lib/wrangler.sh). The build, the tests, the guards and the
# live check run while no token exists anywhere.
#
# Environment:
#   CLOUDFLARE_ACCOUNT_ID  required; not a secret
#   EXPECT_SHA             optional: the commit the release notes name
#
# From GitHub Actions (testnet only; .github/workflows/deploy-testnet.yml,
# docs/RELEASE.md section 5b, DECISIONS 271):
#   bash scripts/release/deploy-cloudflare.sh testnet --upload-only DIR
# with GITHUB_ACTIONS=true, the marker DEPLOY_FROM_GITHUB=testnet,
# DEPLOY_TOKEN_FILE naming a 0600 file directly in RUNNER_TEMP that the
# workflow wrote from the environment secret, EXPECT_SHA (the run's commit)
# and EXPECT_DIGEST (the filesDigest the verify job published). DIR is the
# release the verify job built and checked (release-artifact.sh stage). This
# job builds nothing and runs no test or guard: steps 3 to 5 are replaced by
# release-artifact.sh check (the recomputed filesDigest must be EXPECT_DIGEST
# and the manifest's), and wrangler is the one of scripts/release/deploy-tools
# (install-deploy-tools.sh). The token is read from the file into the same
# unexported variable and the file deleted before anything starts; the
# approval in the GitHub Environment "testnet" replaces typing DEPLOY.
# Outside GitHub Actions those variables and --upload-only are refused, in
# GitHub Actions only --upload-only is accepted, and mainnet is refused by
# name: mainnet stays the manual release from the Mac.
#
# The status file is NOT part of a deploy (audit REL-7): the Worker reads it
# from the STATUS KV namespace and scripts/release/status-publish.sh writes
# it. A deploy (or a rollback) never changes it; the script refuses a
# status.json in dist and the old STATUS_FILE variable.
#
# Refuses unless: no token, and no file or variable wrangler would read
# beyond its command line (lib/wrangler.sh, review S3 H1); wrangler.jsonc names a STATUS KV
# namespace id for this environment; the tree is clean; mainnet HEAD carries a
# signed vX.Y.Z-mainnet release tag (scripts/release/check-tag.sh, REL-8); two builds are byte-identical (repro-check, it also leaves dist/ for
# what follows); the unit tests pass; every guard passes; dist names this
# network and commit and holds no status.json; the upload directory has
# nothing secret-looking.
# Then it shows a summary, asks you to type DEPLOY (on the Mac; the GitHub
# Environment approval in GitHub Actions), runs wrangler deploy, prints the
# version id and filesDigest, and checks the live site.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
ENV_NAME="${1:-}"
USAGE="usage: bash scripts/release/deploy-cloudflare.sh testnet|mainnet   (the GitHub deploy job only: testnet --upload-only DIR)"
case "$ENV_NAME" in
  testnet) NETWORK="polkadex-testnet"; HOST="swap-testnet.polkadex.ee" ;;
  mainnet) NETWORK="polkadex"; HOST="swap.polkadex.ee" ;;
  *) echo "$USAGE"; exit 1 ;;
esac
UPLOAD_ONLY=0
UPLOAD_DIR=""
if [ $# -gt 1 ]; then
  [ "$2" = "--upload-only" ] && [ $# -eq 3 ] && [ -n "$3" ] || { echo "$USAGE"; exit 1; }
  UPLOAD_ONLY=1
  UPLOAD_DIR="$3"
fi
# The wrangler of the deploy tools (install-deploy-tools.sh); used with --upload-only only.
TOOLS_WRANGLER="scripts/release/deploy-tools/node_modules/wrangler/bin/wrangler.js"
die() { echo "FAIL deploy: $1"; exit 1; }
. scripts/release/lib/wrangler.sh
. scripts/release/lib/tmp.sh
step() { echo; echo "== $1"; }
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
[ ! -L .deploy ] && [ ! -L .deploy/site ] || die ".deploy must be a real directory, not a symlink (deploy removes .deploy/site and would follow it)"
mkdir -p .deploy/logs .deploy/history

step "1/8 environment"
# No token is read here on a Mac: it is asked for after DEPLOY (step 7). A
# token variable in the environment is refused by wrangler_refuse below.
unset DEPLOY_TOKEN
FROM_GITHUB=0
[ "${GITHUB_ACTIONS:-}" = "true" ] && [ "$ENV_NAME" = "mainnet" ] && die "mainnet is never deployed from GitHub Actions (CEO decision 2026-12-06). Mainnet is the manual release from the Mac with the signed tag check (docs/RELEASE.md sections 5 and 6a); nothing has run."
[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ] || die "CLOUDFLARE_ACCOUNT_ID is not set (Cloudflare dashboard, Workers and Pages, right-hand column)."
[ -z "${STATUS_FILE:-}" ] && [ -z "${NO_STATUS:-}" ] || die "STATUS_FILE is set, but the deploy no longer publishes the status file: the Worker reads it from KV. Publish it with bash scripts/release/status-publish.sh $ENV_NAME <file> (docs/RELEASE.md section 7), and deploy without STATUS_FILE or NO_STATUS."
KV_ID="$(wrangler_kv_id "$ENV_NAME")"
printf '%s' "$KV_ID" | grep -Eq '^[0-9a-f]{32}$' || die "wrangler.jsonc env.$ENV_NAME has no STATUS KV namespace id (32 hex characters; found '${KV_ID:-nothing}'). Create the namespace and write its id there first (docs/RELEASE.md section 1b)."
# Files and variables wrangler would read that the release does not control
# (review S3 H1). Checked again immediately before wrangler starts (step 8),
# because the build, the tests and the guards run in between.
check=0
wrangler_refuse deploy || check=$?
[ "$check" -eq 0 ] || die "remove what is named above and run again; nothing has run yet"
# The GitHub path (DECISIONS 271). The job that has the token builds nothing
# and runs no test or guard: it uploads the release the verify job built
# (--upload-only). The token file is read and deleted here, before any child
# starts, and the token goes to the wrangler process only. That keeps it out
# of logs, files and child environments; it does not hide it from code that
# runs in the job (the runner holds every secret of the job in memory), which
# is why only the project's scripts and wrangler run here.
if [ -n "${DEPLOY_FROM_GITHUB:-}" ] || [ -n "${DEPLOY_TOKEN_FILE:-}" ]; then
  [ "${GITHUB_ACTIONS:-}" = "true" ] || die "DEPLOY_FROM_GITHUB or DEPLOY_TOKEN_FILE is set, but this is not GitHub Actions. They are only for .github/workflows/deploy-testnet.yml, where the approval of the GitHub Environment replaces typing DEPLOY. On your Mac the script asks for the token after you type DEPLOY (or reads the Keychain): run unset DEPLOY_FROM_GITHUB DEPLOY_TOKEN_FILE and run again; nothing has run."
  [ "${DEPLOY_FROM_GITHUB:-}" = "$ENV_NAME" ] || die "DEPLOY_FROM_GITHUB must name the network being deployed ($ENV_NAME), found '${DEPLOY_FROM_GITHUB:-nothing}'; nothing has run."
  [ "${GITHUB_REF:-}" = "refs/heads/main" ] || die "the GitHub deploy runs only from refs/heads/main, not ${GITHUB_REF:-an unknown ref}; nothing has run."
  [ "$UPLOAD_ONLY" = "1" ] || die "in GitHub Actions the deploy only uploads the release the verify job built: run with --upload-only DIR (.github/workflows/deploy-testnet.yml). No build, test or guard runs in the job that has the token (DECISIONS 271); nothing has run."
  printf '%s' "${EXPECT_SHA:-}" | grep -Eq '^[0-9a-f]{40}$' || die "EXPECT_SHA must be the run's full commit (40 hex characters), found '${EXPECT_SHA:-nothing}'; nothing has run."
  printf '%s' "${EXPECT_DIGEST:-}" | grep -Eq '^[0-9a-f]{64}$' || die "EXPECT_DIGEST must be the filesDigest the verify job published (64 hex characters), found '${EXPECT_DIGEST:-nothing}'; nothing has run."
  [ -f "$TOOLS_WRANGLER" ] || die "the deploy tools are not installed ($TOOLS_WRANGLER is missing): bash scripts/release/install-deploy-tools.sh runs before this step; nothing has run."
  case "${RUNNER_TEMP:-}" in /*) ;; *) die "RUNNER_TEMP is not an absolute path ('${RUNNER_TEMP:-}'); the token file must be in the runner's temporary folder; nothing has run." ;; esac
  case "${DEPLOY_TOKEN_FILE:-}" in
    "${RUNNER_TEMP%/}"/*/*|*/..|*/../*|"${RUNNER_TEMP%/}"/) die "DEPLOY_TOKEN_FILE must name a file directly in RUNNER_TEMP ($RUNNER_TEMP), found '${DEPLOY_TOKEN_FILE:-nothing}'; nothing has run." ;;
    "${RUNNER_TEMP%/}"/*) ;;
    *) die "DEPLOY_TOKEN_FILE must name a file directly in RUNNER_TEMP ($RUNNER_TEMP), found '${DEPLOY_TOKEN_FILE:-nothing}'; nothing has run." ;;
  esac
  [ -f "$DEPLOY_TOKEN_FILE" ] && [ ! -L "$DEPLOY_TOKEN_FILE" ] || die "DEPLOY_TOKEN_FILE is not a regular file (missing, or a symlink): $DEPLOY_TOKEN_FILE; nothing has run."
  [ -n "$(find "$DEPLOY_TOKEN_FILE" -maxdepth 0 -type f -perm 600 -user "$(id -u)" 2>/dev/null)" ] || die "DEPLOY_TOKEN_FILE must have mode 0600 and belong to this user: $DEPLOY_TOKEN_FILE; nothing has run."
  IFS= read -r DEPLOY_TOKEN < "$DEPLOY_TOKEN_FILE"
  rm -f "$DEPLOY_TOKEN_FILE"
  [ ! -e "$DEPLOY_TOKEN_FILE" ] || { unset DEPLOY_TOKEN; die "could not delete the token file $DEPLOY_TOKEN_FILE; nothing has run."; }
  [ -n "${DEPLOY_TOKEN:-}" ] || die "the token file is empty: set the environment secret CLOUDFLARE_API_TOKEN_TESTNET of the GitHub Environment testnet (docs/RELEASE.md section 5b); nothing has run."
  FROM_GITHUB=1
  echo "token: read from the GitHub Environment secret file, which is deleted; this job builds nothing and runs no test (the verify job did); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK); status KV namespace: $KV_ID"
else
  [ "$UPLOAD_ONLY" = "0" ] || die "--upload-only is only for the GitHub deploy job (.github/workflows/deploy-testnet.yml, with its marker and token file). On your Mac run bash scripts/release/deploy-cloudflare.sh $ENV_NAME, which builds and checks the release itself; nothing has run."
  echo "token: asked for after you type DEPLOY (never from the environment; only wrangler gets it); account: $CLOUDFLARE_ACCOUNT_ID; target: $HOST ($NETWORK); status KV namespace: $KV_ID"
fi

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
release_child bash scripts/release/check-tag.sh "$ENV_NAME" || check=$?
[ "$check" -eq 0 ] || die "no valid release tag for $ENV_NAME (see the FAIL line above; docs/RELEASE.md section 6a)"
echo "commit $SHA_FULL ${TAG:-(no tag; testnet only)}"
# The previous upload copy is generated output. Remove it before any check
# runs so a stale copy can never affect the tests or the guards (a second
# deploy once failed on the SBOM left in it). Only this one folder; logs and
# history under .deploy are kept.
rm -rf .deploy/site
echo "removed the previous upload copy .deploy/site (generated; it is rebuilt in step 6; logs and history are kept)"

if [ "$UPLOAD_ONLY" = "1" ]; then
step "3/8 the verified release ($NETWORK; built and checked by the verify job, nothing is built here)"
[ ! -L dist ] || die "dist is a symlink; the release is copied there for verify-live.sh"
check=0
release_child bash scripts/release/release-artifact.sh check "$ENV_NAME" "$UPLOAD_DIR" "$EXPECT_DIGEST" > .deploy/logs/release-check.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/release-check.log; die "the release from the verify job is refused (log: .deploy/logs/release-check.log); nothing was uploaded"; }
grep -E '^(OK|FAIL)' .deploy/logs/release-check.log
rm -rf dist
cp -R "$UPLOAD_DIR/dist" dist || die "could not copy the release to dist"
echo "dist: the verified release (verify-live.sh compares the live site with it)"

step "4/8 unit tests"
echo "not here: npm run check ran them in the verify job, which has no token"

step "5/8 guards"
echo "not here: they ran in the verify job (npm run check and release-artifact.sh stage)"
else
step "3/8 reproducible build ($NETWORK)"
check=0
release_child env RELEASE_NETWORK="$NETWORK" bash scripts/guards/mainnet-nulls.sh || check=$?
[ "$check" -eq 0 ] || die "the $NETWORK configuration is not releasable"
check=0
release_child env NETWORK="$NETWORK" bash scripts/release/repro-check.sh > .deploy/logs/repro.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/repro.log; die "repro-check failed (log: .deploy/logs/repro.log)"; }
grep -E '^(OK|FAIL)' .deploy/logs/repro.log

step "4/8 unit tests"
check=0
# The output goes to a temporary file outside .deploy and is moved to
# .deploy/logs/test.log when the tests end: the REL-22 test snapshots .deploy,
# and a log growing inside it while the tests run made that test flaky.
make_tmp TEST_LOG deploy file polkapool-test-log || exit 1
release_child npm test > "$TEST_LOG" 2>&1 || check=$?
mv -f "$TEST_LOG" .deploy/logs/test.log
[ "$check" -eq 0 ] || { tail -20 .deploy/logs/test.log; die "unit tests failed (full log: .deploy/logs/test.log)"; }
echo "tests passed"

step "5/8 guards"
check=0
release_child env RELEASE_NETWORK="$NETWORK" npm run guards > .deploy/logs/guards.log 2>&1 || check=$?
[ "$check" -eq 0 ] || { grep -E '^FAIL' .deploy/logs/guards.log; die "guards failed (log: .deploy/logs/guards.log)"; }
grep -E '^ALL GUARDS' .deploy/logs/guards.log
fi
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
release_child env NO_SECRETS_DIR=.deploy/site bash scripts/guards/no-secrets.sh || check=$?
[ "$check" -eq 0 ] || die "the upload directory contains something secret-looking"

step "7/8 confirm"
echo "Deploy to:     https://$HOST/  (wrangler env $ENV_NAME)"
echo "Commit:        $SHA_FULL ${TAG}"
echo "filesDigest:   $DIGEST  (covers dist and the Worker source)"
echo "worker source: $WORKER_DIGEST  (worker/index.ts, worker/notFound.ts, wrangler.jsonc)"
echo "status:        not part of a deploy; the live status file in KV is unchanged (status-publish.sh changes it)"
if [ "$FROM_GITHUB" = "1" ]; then
  echo "Confirmed:     approved in the GitHub environment $ENV_NAME (its required reviewer); GitHub Actions has no typed DEPLOY"
else
  printf 'Type DEPLOY to continue: '
  read -r answer
  [ "$answer" = "DEPLOY" ] || die "not deployed"
  wrangler_read_token DEPLOY_TOKEN "$ENV_NAME deploy token" "polkapool-deploy-$ENV_NAME" deploy "nothing was uploaded" || exit 1
fi

step "8/8 wrangler deploy"
check=0
wrangler_refuse deploy || check=$?
[ "$check" -eq 0 ] || { unset DEPLOY_TOKEN; die "a file or variable wrangler would read appeared during the run (above); nothing was uploaded. Find out what wrote it before you deploy again"; }
check=0
if [ "$UPLOAD_ONLY" = "1" ]; then
  wrangler_run_tools "$TOOLS_WRANGLER" "$DEPLOY_TOKEN" deploy --env "$ENV_NAME" 2>&1 | tee ".deploy/logs/wrangler-$ENV_NAME.log" || check=$?
else
  wrangler_run "$DEPLOY_TOKEN" deploy --env "$ENV_NAME" 2>&1 | tee ".deploy/logs/wrangler-$ENV_NAME.log" || check=$?
fi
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
if [ "$FROM_GITHUB" = "1" ] && [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    printf '### Deployed %s\n\n' "$HOST"
    printf -- '- commit: `%s`\n' "$SHA_FULL"
    printf -- '- Cloudflare version id: `%s`\n' "${VERSION_ID:-unknown}"
    printf -- '- filesDigest: `%s`\n' "$DIGEST"
    printf -- '- worker source: `%s`\n' "$WORKER_DIGEST"
    printf -- '- status file: unchanged (KV; published by hand, docs/RELEASE.md section 7)\n'
  } >> "$GITHUB_STEP_SUMMARY"
fi
check=0
release_child bash scripts/release/verify-live.sh "$ENV_NAME" || check=$?
# The upload copy is generated and one directory serves both hosts: a hand-run
# `wrangler deploy --env mainnet` after this would publish this build there with
# no check (audit REL-19). Logs and history stay.
rm -rf .deploy/site
echo "removed the upload copy .deploy/site (a hand-run wrangler deploy cannot publish it to the wrong host)"
exit "$check"
