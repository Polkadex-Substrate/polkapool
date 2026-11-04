#!/usr/bin/env bash
# Packs the built dist/ into a CAR (content-addressed archive) and prints the
# root CID. Offline: nothing is uploaded and no IPFS node is needed. bash 3.2
# safe (macOS /bin/bash). Run it after a release build, on your Mac:
#   NETWORK=polkadex-testnet bash scripts/release/build.sh
#   bash scripts/release/ipfs-pack.sh
# Uses the ipfs-car version pinned in package.json (installed by npm ci), with
# its default settings, so the same files always give the same CID and the
# same CAR bytes; a second person who rebuilds the same commit and packs it
# must see the same CID (PRD NFR-4). The script packs twice and refuses if the
# two CARs differ, or if the CAR's own root is not the CID the tool printed.
#
# Output (OUT_DIR, default .release/, not committed):
#   polkapool-<network>-<commit>.car        the archive to upload to a pinner
#   polkapool-<network>-<commit>.pack.json  the release record: network, commit,
#     filesDigest, sbomSha256, sbomGenerator, cid, carSha256, carBytes, tool
# The CID is recorded here and not in dist/release-manifest.json on purpose:
# the CID covers every file in dist, the manifest included, so the manifest
# cannot contain it. Quote the record in the release notes.
# Test overrides: DIST_DIR, OUT_DIR, IPFS_CAR_BIN.
# Exit 0 = packed, 1 = refused or failed.
cd "$(dirname "$0")/../.." || exit 1
DIST="${DIST_DIR:-dist}"
OUT="${OUT_DIR:-.release}"
TOOL="${IPFS_CAR_BIN:-node_modules/.bin/ipfs-car}"
die() { echo "FAIL ipfs-pack: $1"; exit 1; }
if command -v sha256sum >/dev/null 2>&1; then SHA="sha256sum"; else SHA="shasum -a 256"; fi

[ -f "$DIST/release-manifest.json" ] || die "$DIST/release-manifest.json not found; build the release first (scripts/release/build.sh)"
[ -x "$TOOL" ] || die "$TOOL not found; run npm ci --ignore-scripts"
WANT="$(node -p "require('./package.json').devDependencies['ipfs-car']")"
HAVE="$("$TOOL" --version 2>/dev/null | sed 's/^.*, //')"
[ "$HAVE" = "$WANT" ] || die "ipfs-car is $HAVE but package.json pins $WANT; run npm ci --ignore-scripts"

NETWORK="$(node -p "JSON.parse(require('fs').readFileSync('$DIST/version.json','utf8')).network")"
COMMIT="$(node -p "JSON.parse(require('fs').readFileSync('$DIST/version.json','utf8')).commit")"
mkdir -p "$OUT" || die "cannot create $OUT"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/polkapool-pack.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

check=0
CID="$("$TOOL" pack "$DIST" --output "$WORK/one.car")" || check=$?
[ "$check" -eq 0 ] || die "ipfs-car pack failed (exit $check)"
check=0
CID2="$("$TOOL" pack "$DIST" --output "$WORK/two.car")" || check=$?
[ "$check" -eq 0 ] || die "ipfs-car pack failed (exit $check) on the second pack"
if [ "$CID" != "$CID2" ] || ! cmp -s "$WORK/one.car" "$WORK/two.car"; then
  die "two packs of the same dist gave different CARs ($CID, $CID2); do not publish"
fi
ROOT="$("$TOOL" roots "$WORK/one.car" | head -n 1)"
[ "$ROOT" = "$CID" ] || die "the CAR's root is $ROOT but pack printed $CID"

BASE="$OUT/polkapool-$NETWORK-$COMMIT"
cp "$WORK/one.car" "$BASE.car" || die "cannot write $BASE.car"
CARSHA="$($SHA "$BASE.car" | cut -d' ' -f1)"
CARBYTES="$(wc -c < "$BASE.car" | tr -d ' ')"
node -e '
const fs = require("fs");
const [dist, cid, carSha, carBytes, tool, out] = process.argv.slice(1);
const m = JSON.parse(fs.readFileSync(dist + "/release-manifest.json", "utf8"));
const rec = { v: 1, network: m.network, commit: m.commit, filesDigest: m.filesDigest,
  sbomSha256: m.sbom ? m.sbom.sha256 : null, sbomGenerator: m.sbom && m.sbom.generator ? m.sbom.generator : null, cid, carSha256: carSha, carBytes: Number(carBytes), tool };
fs.writeFileSync(out, JSON.stringify(rec, null, 2) + "\n");
' "$DIST" "$CID" "$CARSHA" "$CARBYTES" "ipfs-car@$HAVE" "$BASE.pack.json" || die "cannot write $BASE.pack.json"
echo "OK   ipfs-pack: root CID $CID"
echo "     CAR: $BASE.car ($CARBYTES bytes, sha256 $CARSHA)"
echo "     record: $BASE.pack.json (put it in the release notes; pin steps: docs/RELEASE.md section 10)"
