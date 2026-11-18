#!/usr/bin/env bash
# The release tag gate (audit REL-8). The deploy runs it in step 2; it only
# reads. bash 3.2 safe.
#   bash scripts/release/check-tag.sh testnet|mainnet
# testnet: no tag is required.
# mainnet: HEAD must carry a vX.Y.Z-mainnet tag that
#   - is an annotated tag object, not a lightweight one (a lightweight tag is
#     made in a second by anyone and proves nothing),
#   - was made by scripts/release/tag-release.sh (its message names this
#     commit and the network), so the tag records what was built,
#   - is signed and verifies (`git tag -v`; for SSH signing set
#     gpg.ssh.allowedSignersFile), and
# and HEAD must be on a remote-tracking branch, so the deployed commit has been
# pushed (run git fetch first; this script does not touch the network).
# Make the tag with: bash scripts/release/tag-release.sh vX.Y.Z-mainnet
cd "$(dirname "$0")/../.." || exit 1
die() { echo "FAIL check-tag: $1"; exit 1; }
ENV_NAME="${1:-}"
case "$ENV_NAME" in
  testnet) echo "OK   check-tag: testnet deploy; no release tag required"; exit 0 ;;
  mainnet) ;;
  *) echo "usage: bash scripts/release/check-tag.sh testnet|mainnet"; exit 1 ;;
esac
HEAD_FULL="$(git rev-parse HEAD 2>/dev/null)" || die "not inside a git repository"
SHORT="$(echo "$HEAD_FULL" | cut -c1-12)"
TAGS="$(git tag --points-at HEAD | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+-mainnet$')"
[ -n "$TAGS" ] || die "no vX.Y.Z-mainnet tag on HEAD ($SHORT). A mainnet deploy needs a signed tag made by tag-release.sh: bash scripts/release/tag-release.sh vX.Y.Z-mainnet (a plain 'git tag v1.0.0' is not accepted)"
TAG="$(echo "$TAGS" | head -1)"
[ "$(git cat-file -t "refs/tags/$TAG" 2>/dev/null)" = "tag" ] \
  || die "$TAG is a lightweight tag. Delete it (git tag -d $TAG) and make the release tag with: bash scripts/release/tag-release.sh $TAG"
BODY="$(git cat-file -p "refs/tags/$TAG" 2>/dev/null)"
echo "$BODY" | grep -Fxq "polkapool $TAG" \
  && echo "$BODY" | grep -Fxq "commit:        $HEAD_FULL" \
  && echo "$BODY" | grep -Fxq "network:       polkadex" \
  || die "$TAG was not made by tag-release.sh (its message does not name this commit and network). Delete it (git tag -d $TAG) and run: bash scripts/release/tag-release.sh $TAG"
git tag -v "$TAG" >/dev/null 2>&1 \
  || die "$TAG is not signed or its signature does not verify (git tag -v $TAG). Set up signing (docs/RELEASE.md section 6a; for SSH keys also gpg.ssh.allowedSignersFile) and make the tag again"
[ -n "$(git branch -r --contains HEAD 2>/dev/null)" ] \
  || die "$SHORT is on no remote branch; push it and run git fetch first, so the deployed commit is the reviewed one"
echo "OK   check-tag: $TAG is a signed tag made by tag-release.sh on $SHORT, and that commit is on a remote branch"
