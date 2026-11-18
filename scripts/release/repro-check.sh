#!/usr/bin/env bash
# Builds twice from the same tree and compares every output file byte for
# byte (PRD NFR-4: two people must get the same CID from independent builds;
# this is the same-machine half of that check). Prints a sha256 manifest.
# The not-found Worker source (worker/index.ts, worker/notFound.ts,
# wrangler.jsonc) is deployed code that is not in dist; its digest is
# recomputed here with stock tools from the source files and must equal the
# workerDigest in the manifest (filesDigest covers it).
# Builds for $NETWORK when set (default testnet), like npm run build.
# bash 3.2 safe. Exit 0 = identical, 1 = different.
cd "$(dirname "$0")/../.." || exit 1
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi

manifest() {
  (cd "$1" && find . -type f | LC_ALL=C sort | while IFS= read -r f; do $SHA "$f"; done)
}

# Two builds that read the same .env.local agree with each other and still
# differ from a clean clone: refuse before building (audit REL-3).
. scripts/release/lib/vite-env.sh
refuse_vite_env repro-check || exit 1
# Two builds from a stale or patched node_modules agree with each other, so
# compare it with the lockfile first (audit REL-9).
check=0
node scripts/release/lib/node-modules-check.mjs || check=$?
if [ "$check" -ne 0 ]; then echo "FAIL repro-check: node_modules does not match package-lock.json (reasons above); nothing was built"; exit 1; fi
rm -rf .repro && mkdir -p .repro
check=0
npm run build >/dev/null 2>&1 || check=$?
if [ "$check" -ne 0 ]; then echo "FAIL repro-check: first build failed (run npm run build to see why)"; exit 1; fi
cp -R dist .repro/first
npm run build >/dev/null 2>&1 || check=$?
if [ "$check" -ne 0 ]; then echo "FAIL repro-check: second build failed"; exit 1; fi
manifest .repro/first > .repro/first.sha256
manifest dist > .repro/second.sha256
if diff .repro/first.sha256 .repro/second.sha256 >/dev/null; then
  WORKER_NOW="$(for f in worker/index.ts worker/notFound.ts wrangler.jsonc; do $SHA "./$f"; done | $SHA | cut -d' ' -f1)"
  WORKER_MAN="$(sed -n 's/.*"workerDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json)"
  if [ "$WORKER_NOW" != "$WORKER_MAN" ]; then
    echo "FAIL repro-check: the Worker source digest in the manifest ($WORKER_MAN) is not what worker/index.ts, worker/notFound.ts and wrangler.jsonc hash to ($WORKER_NOW)"
    exit 1
  fi
  echo "OK   repro-check: two builds are byte-identical ($(wc -l < .repro/first.sha256 | tr -d ' ') files)"
  cat .repro/second.sha256
  echo "     manifest digest: $($SHA .repro/second.sha256 | cut -d' ' -f1)"
  echo "     worker source digest: $WORKER_NOW (worker/index.ts, worker/notFound.ts, wrangler.jsonc; part of filesDigest)"
  echo "     release filesDigest: $(sed -n 's/.*"filesDigest": "\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json) (Status page and deploy show this one)"
  exit 0
fi
echo "FAIL repro-check: the two builds differ:"
diff .repro/first.sha256 .repro/second.sha256
exit 1
