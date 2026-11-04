#!/usr/bin/env bash
# Makes the release tag (PRD NFR-4): a signed annotated git tag named
# vX.Y.Z-testnet or vX.Y.Z-mainnet on the commit that dist/ was built from.
# Run it on your Mac AFTER the deploy, from the clean release checkout; the
# Cloudflare version id is printed by the deploy. bash 3.2 safe.
#   bash scripts/release/tag-release.sh v0.1.0-testnet <cloudflare-version-id>
# The tag message carries the commit, network, filesDigest, the SBOM sha256 and
# the version id, read from dist/release-manifest.json and dist/version.json.
# With git config user.signingkey set it runs `git tag -s`; otherwise
# `git tag -a`, which git still signs when tag.gpgSign is true. Whether the tag
# is signed is then read from the tag object itself, not guessed from the
# config: a signed tag ends with OK and exit 0, an unsigned one with a WARN line
# and exit 2 (the tag exists; the line says how to delete it). A key that is
# configured but fails to sign stops the script (no silent unsigned tag).
# It never pushes: it prints the push command for you to run.
cd "$(dirname "$0")/../.." || exit 1
die() { echo "FAIL tag-release: $1" >&2; exit 1; }
TAG="${1:-}"
VERSION_ID="${2:-}"
if [ "$#" -lt 2 ]; then
  echo "usage: bash scripts/release/tag-release.sh vX.Y.Z-testnet|vX.Y.Z-mainnet <cloudflare-version-id>"
  exit 1
fi
echo "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+-(testnet|mainnet)$' \
  || die "the tag name must look like v1.2.3-testnet or v1.2.3-mainnet (got '$TAG')"
echo "$VERSION_ID" | grep -Eq '^[0-9A-Za-z][0-9A-Za-z-]{7,63}$' \
  || die "the Cloudflare version id must be letters, digits and hyphens (8 to 64 characters), as the deploy printed it (got '$VERSION_ID')"
git rev-parse --git-dir >/dev/null 2>&1 || die "not inside a git repository"
[ -f dist/version.json ] && [ -f dist/release-manifest.json ] \
  || die "dist/version.json and dist/release-manifest.json not found; build the release first (scripts/release/build.sh)"

NETWORK="$(sed -n 's/.*"network": *"\([^"]*\)".*/\1/p' dist/version.json | head -1)"
BUILT="$(sed -n 's/.*"commit": *"\([0-9a-f]*\)".*/\1/p' dist/version.json | head -1)"
DIGEST="$(sed -n 's/.*"filesDigest": *"\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json | head -1)"
SBOM="$(sed -n 's/.*"sbom": *{[^}]*"sha256": *"\([0-9a-f]*\)".*/\1/p' dist/release-manifest.json | head -1)"
if [ -z "$SBOM" ]; then
  # Pretty-printed manifests put the sbom object on several lines.
  SBOM="$(tr -d '\n' < dist/release-manifest.json | sed -n 's/.*"sbom": *{[^}]*"sha256": *"\([0-9a-f]*\)".*/\1/p' | head -1)"
fi
[ -n "$NETWORK" ] && [ -n "$BUILT" ] && [ -n "$DIGEST" ] || die "dist/version.json or dist/release-manifest.json is missing network, commit or filesDigest"
case "$TAG" in
  *-testnet) WANT="polkadex-testnet" ;;
  *) WANT="polkadex" ;;
esac
[ "$NETWORK" = "$WANT" ] || die "$TAG says ${TAG##*-} but dist/ was built for $NETWORK"

HEAD_FULL="$(git rev-parse HEAD)"
case "$HEAD_FULL" in
  "$BUILT"*) ;;
  *) die "dist/ was built from commit $BUILT but HEAD is $(echo "$HEAD_FULL" | cut -c1-12); check out the commit that was released" ;;
esac
[ -z "$(git status --porcelain)" ] || die "the working tree is not clean; the tag must name exactly the released commit"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then die "tag $TAG already exists; a release tag is never moved or replaced"; fi

. scripts/release/lib/tmp.sh
make_tmp TMP tag-release dir polkapool-tag || exit 1
trap 'rm -rf "$TMP"' EXIT
{
  echo "polkapool $TAG"
  echo
  echo "commit:        $HEAD_FULL"
  echo "network:       $NETWORK"
  echo "filesDigest:   $DIGEST"
  if [ -n "$SBOM" ]; then echo "sbom sha256:   $SBOM"; else echo "sbom sha256:   none (this release has no SBOM)"; fi
  echo "cloudflare:    version id $VERSION_ID"
} > "$TMP/message"

KEY="$(git config --get user.signingkey 2>/dev/null || true)"
check=0
if [ -n "$KEY" ]; then
  git tag -s -F "$TMP/message" "$TAG" 2> "$TMP/err" || check=$?
  if [ "$check" -ne 0 ]; then
    cat "$TMP/err" >&2
    die "git could not sign the tag with the configured key; nothing was created. Fix the key (gpg --list-secret-keys, or the ssh signing setup) and run this again"
  fi
else
  git tag -a -F "$TMP/message" "$TAG" || die "git could not create the tag"
fi
SHORT="$(echo "$HEAD_FULL" | cut -c1-12)"
# What git made, read from the tag object: a PGP, SSH or X.509 signature block.
SIGNED=0
git cat-file tag "$TAG" 2>/dev/null | grep -Eq '^-----BEGIN (PGP|SSH|SIGNED) ' && SIGNED=1
echo
git show --no-patch --format=fuller "$TAG" 2>/dev/null | sed -n '1,14p'
echo
if [ "$SIGNED" -eq 1 ]; then
  echo "This script does not push. When you have checked the tag, run:"
  echo "  git push origin $TAG"
  echo "OK   tag-release: signed tag $TAG created on $SHORT"
  echo "     verify it:   git tag -v $TAG"
  exit 0
fi
echo "Anyone can make an unsigned tag. Set up a signing key (docs/RELEASE.md section 6a), delete this tag with"
echo "'git tag -d $TAG' if it has not been pushed, and run this again. To publish it unsigned anyway: git push origin $TAG"
echo "WARN tag-release: $TAG is an UNSIGNED annotated tag on $SHORT (no signing key configured: git config user.signingkey)"
exit 2
