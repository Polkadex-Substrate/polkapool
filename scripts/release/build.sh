#!/usr/bin/env bash
# Release build for ONE network (LLD 8.1). bash 3.2 safe (macOS /bin/bash).
#   NETWORK=polkadex-testnet bash scripts/release/build.sh
#   NETWORK=polkadex bash scripts/release/build.sh   (refused while mainnet config has nulls)
# Writes dist/ with version.json, _headers and release-manifest.json, and
# prints the manifest's filesDigest. Exit 0 = built, 1 = refused or failed.
# Refuses while .env, .env.local, .env.production or .env.production.local
# exists or VITE_POLKADEX_RPC_URL is set (lib/vite-env.sh): Vite would read
# them into the release. Refuses a node_modules that differs from package-lock.json
# (lib/node-modules-check.mjs; run npm ci --ignore-scripts first).
#
# IPFS backup address (later, not part of the Cloudflare deploy): pack the
# SAME dist into a CAR and pin it; the CID is then quoted next to filesDigest.
#   bash scripts/release/ipfs-pack.sh
# See docs/RELEASE.md, section 10.
cd "$(dirname "$0")/../.." || exit 1
NETWORK="${NETWORK:-}"
case "$NETWORK" in
  polkadex-testnet|polkadex) ;;
  *) echo "FAIL build: set NETWORK=polkadex-testnet or NETWORK=polkadex (got '${NETWORK}')"; exit 1 ;;
esac
# No .env file or RPC override may reach release bytes (audit REL-3).
. scripts/release/lib/vite-env.sh
refuse_vite_env build || { echo "FAIL build: nothing was built"; exit 1; }
# node_modules must be what package-lock.json says (audit REL-9).
check=0
node scripts/release/lib/node-modules-check.mjs || check=$?
if [ "$check" -ne 0 ]; then echo "FAIL build: node_modules does not match package-lock.json (reasons above); nothing was built"; exit 1; fi
check=0
RELEASE_NETWORK="$NETWORK" bash scripts/guards/mainnet-nulls.sh || check=$?
if [ "$check" -ne 0 ]; then
  echo "FAIL build: the $NETWORK configuration is not releasable (reasons above); nothing was built"
  exit 1
fi
# The stamped commit is the commit the bytes come from (audit REL-17): a clean
# tree, or ALLOW_DIRTY=1 for a throwaway build stamped <sha>-dirty.
. scripts/release/lib/git-state.sh
check=0
STAMP="$(release_commit_stamp build)" || check=$?
if [ "$check" -ne 0 ]; then echo "$STAMP"; echo "FAIL build: nothing was built"; exit 1; fi
case "$STAMP" in *-dirty) echo "WARN build: ALLOW_DIRTY=1, stamping $STAMP; never deploy or publish this build" ;; esac
export NETWORK
APP_COMMIT="$STAMP"
export APP_COMMIT
check=0
npm run build || check=$?
if [ "$check" -ne 0 ]; then echo "FAIL build: npm run build failed for $NETWORK"; exit 1; fi
BUILT="$(sed -n 's/.*"network": "\([^"]*\)".*/\1/p' dist/version.json)"
if [ "$BUILT" != "$NETWORK" ]; then echo "FAIL build: dist/version.json says '$BUILT', expected '$NETWORK'"; exit 1; fi
DIGEST="$(sed -n 's/.*"filesDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json)"
COMMIT="$(sed -n 's/.*"commit": "\([^"]*\)".*/\1/p' dist/version.json)"
echo "OK   build: $NETWORK commit $COMMIT filesDigest $DIGEST"
