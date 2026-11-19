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
# The record must name a commit the bytes were built from (audit REL-17).
case "$COMMIT" in
  unknown|*-dirty)
    [ "${ALLOW_DIRTY:-}" = "1" ] || die "dist is stamped $COMMIT, not a clean commit; build again from a clean checkout, or set ALLOW_DIRTY=1 for a throwaway pack" ;;
  *)
    HEAD_SHA="$(git rev-parse --short=12 HEAD 2>/dev/null || true)"
    if [ "${ALLOW_DIRTY:-}" != "1" ]; then
      [ -n "$HEAD_SHA" ] || die "this is not a git checkout with a commit, so the pack cannot be tied to one; set ALLOW_DIRTY=1 for a throwaway pack"
      [ "$COMMIT" = "$HEAD_SHA" ] || die "dist was built from commit $COMMIT but HEAD is $HEAD_SHA; build again from this checkout, or set ALLOW_DIRTY=1 for a throwaway pack"
      [ -z "$(git status --porcelain 2>/dev/null | head -1)" ] || die "the working tree has uncommitted changes; the pack would name a commit its files were not built from. Commit or stash them, or set ALLOW_DIRTY=1 for a throwaway pack"
    fi ;;
esac
mkdir -p "$OUT" || die "cannot create $OUT"
. scripts/release/lib/tmp.sh
make_tmp WORK ipfs-pack dir polkapool-pack || exit 1
trap 'rm -rf "$WORK"' EXIT

check=0
CID="$("$TOOL" pack "$DIST" --hidden --output "$WORK/one.car")" || check=$?
[ "$check" -eq 0 ] || die "ipfs-car pack failed (exit $check)"
check=0
CID2="$("$TOOL" pack "$DIST" --hidden --output "$WORK/two.car")" || check=$?
[ "$check" -eq 0 ] || die "ipfs-car pack failed (exit $check) on the second pack"
if [ "$CID" != "$CID2" ] || ! cmp -s "$WORK/one.car" "$WORK/two.car"; then
  die "two packs of the same dist gave different CARs ($CID, $CID2); do not publish"
fi
ROOT="$("$TOOL" roots "$WORK/one.car" | head -n 1)"
[ "$ROOT" = "$CID" ] || die "the CAR's root is $ROOT but pack printed $CID"
# Every file in dist, and only those, with the folders above them (ipfs-car ls
# lists both). --hidden keeps dot-files such as .well-known/; without it they
# would be left out of the pinned copy with no error.
(cd "$DIST" && find . -type f) | awk '{ n = split($0, p, "/"); s = p[1]; print s; for (i = 2; i <= n; i++) { s = s "/" p[i]; print s } }' | LC_ALL=C sort -u > "$WORK/want.txt" \
  || die "cannot list $DIST"
check=0
"$TOOL" ls "$WORK/one.car" > "$WORK/have.raw" || check=$?
[ "$check" -eq 0 ] || die "ipfs-car ls failed (exit $check)"
LC_ALL=C sort -u "$WORK/have.raw" > "$WORK/have.txt"
if ! cmp -s "$WORK/want.txt" "$WORK/have.txt"; then
  DIFF="$(comm -3 "$WORK/want.txt" "$WORK/have.txt" | tr -d '\t' | head -n 5 | tr '\n' ' ')"
  die "the CAR does not hold exactly the files in $DIST; missing or extra: $DIFF"
fi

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
