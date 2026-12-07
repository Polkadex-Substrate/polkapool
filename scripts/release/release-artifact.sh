#!/usr/bin/env bash
# The verified release that the GitHub testnet deploy uploads (DECISIONS 271,
# docs/RELEASE.md section 5b). The verify job (no secret) builds and checks
# it; the deploy job (the token) only checks and uploads it. bash 3.2 safe.
#
#   bash scripts/release/release-artifact.sh stage testnet DIR
#   bash scripts/release/release-artifact.sh check testnet DIR DIGEST
#
# stage (verify job, after repro-check.sh left dist/ for the network): runs
# the mainnet-nulls guard and every guard for that network (RELEASE_NETWORK),
# checks that dist names the network and HEAD, holds no status.json and
# nothing secret-looking, and that its filesDigest, recomputed here with stock
# tools (the definition in scripts/release/lib/manifest.ts), is the one in
# dist/release-manifest.json. Then it copies dist and the Worker source
# (worker/index.ts, worker/notFound.ts, wrangler.jsonc) to DIR, which must not
# exist, and writes files_digest=<hex> to GITHUB_OUTPUT (the job output).
#
# check (deploy job, before the upload; runs no package): DIR holds exactly
# dist/ and the three Worker source files, regular files and folders only (no
# symlink); the Worker source there is byte-identical to this checkout;
# dist names the network and HEAD and holds no status.json; the filesDigest
# and the Worker source digest recomputed from DIR are the manifest's, and the
# filesDigest is DIGEST (the verify job's output). Any difference: FAIL, exit 1.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
die() { echo "FAIL release: $1"; exit 1; }
usage() { echo "usage: bash scripts/release/release-artifact.sh stage testnet|mainnet DIR | check testnet|mainnet DIR DIGEST"; exit 1; }
MODE="${1:-}"
case "${2:-}" in
  testnet) NETWORK="polkadex-testnet" ;;
  mainnet) NETWORK="polkadex" ;;
  *) usage ;;
esac
DIR="${3:-}"
case "$MODE" in
  stage) [ $# -eq 3 ] || usage ;;
  check) [ $# -eq 4 ] || usage ;;
  *) usage ;;
esac
[ -n "$DIR" ] || usage
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi
WORKER_SOURCES="worker/index.ts worker/notFound.ts wrangler.jsonc"

# The lines whose sha256 is the Worker source digest; $1 holds the three files.
worker_lines() { (cd "$1" && for f in $WORKER_SOURCES; do $SHA "./$f"; done); }
# filesDigest (scripts/release/lib/manifest.ts): every file of $1/dist except
# the manifest, paths sorted bytewise, then the Worker source lines of $1.
files_digest() {
  { (cd "$1/dist" && find . -type f ! -path ./release-manifest.json | LC_ALL=C sort | while IFS= read -r f; do $SHA "$f"; done) && worker_lines "$1"; } | $SHA | cut -d' ' -f1
}
json_field() { sed -n "s/.*\"$1\": \"\\([^\"]*\\)\".*/\\1/p" "$2" | head -1; }

# Checks dist under $1 against the network, HEAD and its own manifest; prints the filesDigest.
check_dist() {
  local d="$1" short net commit man_digest man_worker now worker_now
  short="$(git rev-parse --short=12 HEAD)" || die "not a git checkout"
  [ -f "$d/dist/version.json" ] && [ -f "$d/dist/release-manifest.json" ] || die "$d/dist has no version.json or release-manifest.json; it is not a release build"
  net="$(json_field network "$d/dist/version.json")"
  commit="$(json_field commit "$d/dist/version.json")"
  [ "$net" = "$NETWORK" ] || die "the release is for '$net', not $NETWORK"
  [ "$commit" = "$short" ] || die "the release names commit '$commit', not HEAD $short"
  [ ! -e "$d/dist/status.json" ] || die "the release holds status.json; the status file is never part of a release (the Worker reads it from KV)"
  man_digest="$(json_field filesDigest "$d/dist/release-manifest.json")"
  man_worker="$(json_field workerDigest "$d/dist/release-manifest.json")"
  printf '%s' "$man_digest" | grep -Eq '^[0-9a-f]{64}$' || die "the release manifest has no filesDigest"
  printf '%s' "$man_worker" | grep -Eq '^[0-9a-f]{64}$' || die "the release manifest has no workerDigest"
  now="$(files_digest "$d")" || die "could not hash the release"
  worker_now="$(worker_lines "$d" | $SHA | cut -d' ' -f1)"
  [ "$worker_now" = "$man_worker" ] || die "the Worker source hashes to $worker_now, but the manifest says $man_worker"
  [ "$now" = "$man_digest" ] || die "the release files hash to filesDigest $now, but the manifest says $man_digest"
  echo "$now"
}

if [ "$MODE" = "stage" ]; then
  [ ! -e "$DIR" ] && [ ! -L "$DIR" ] || die "$DIR exists; stage writes a new folder"
  [ ! -L dist ] && [ -d dist ] || die "dist/ is missing or a symlink; run NETWORK=$NETWORK bash scripts/release/repro-check.sh first"
  check=0
  env RELEASE_NETWORK="$NETWORK" bash scripts/guards/mainnet-nulls.sh || check=$?
  [ "$check" -eq 0 ] || die "the $NETWORK configuration is not releasable"
  check=0
  env RELEASE_NETWORK="$NETWORK" npm run guards || check=$?
  [ "$check" -eq 0 ] || die "guards failed for $NETWORK"
  DIGEST="$(check_dist .)" || { echo "$DIGEST"; exit 1; }
  mkdir -p "$DIR/worker" || die "cannot create $DIR"
  cp -R dist "$DIR/dist" || die "cannot copy dist to $DIR"
  for f in $WORKER_SOURCES; do cp "$f" "$DIR/$f" || die "cannot copy $f to $DIR"; done
  STAGED="$(files_digest "$DIR")"
  [ "$STAGED" = "$DIGEST" ] || die "the copy in $DIR hashes to $STAGED, not $DIGEST"
  [ -z "${GITHUB_OUTPUT:-}" ] || echo "files_digest=$DIGEST" >> "$GITHUB_OUTPUT"
  echo "OK   release: staged $NETWORK $(git rev-parse --short=12 HEAD) in $DIR; filesDigest $DIGEST"
  exit 0
fi

EXPECT="$4"
printf '%s' "$EXPECT" | grep -Eq '^[0-9a-f]{64}$' || die "the expected filesDigest '$EXPECT' is not 64 hex characters (the verify job's output files_digest)"
[ -d "$DIR" ] && [ ! -L "$DIR" ] || die "$DIR is not a folder (the release artifact of the verify job)"
[ -d "$DIR/dist" ] && [ ! -L "$DIR/dist" ] || die "$DIR has no dist folder"
ODD="$(find "$DIR" ! -type f ! -type d | head -3)"
[ -z "$ODD" ] || die "the release holds something that is not a regular file or a folder (a symlink?): $ODD"
EXTRA="$(cd "$DIR" && find . -type f ! -path './dist/*' | LC_ALL=C sort | tr '\n' ' ')"
[ "$EXTRA" = "./worker/index.ts ./worker/notFound.ts ./wrangler.jsonc " ] || die "outside dist the release must hold exactly worker/index.ts, worker/notFound.ts and wrangler.jsonc, found: ${EXTRA:-nothing}"
for f in $WORKER_SOURCES; do
  cmp -s "$DIR/$f" "$f" || die "$f in the release differs from this checkout of the same commit"
done
DIGEST="$(check_dist "$DIR")" || { echo "$DIGEST"; exit 1; }
[ "$DIGEST" = "$EXPECT" ] || die "the release hashes to filesDigest $DIGEST, but the verify job published $EXPECT; nothing is uploaded"
echo "OK   release: $DIR is the release the verify job built and checked ($NETWORK $(git rev-parse --short=12 HEAD)); filesDigest $DIGEST, recomputed here"
