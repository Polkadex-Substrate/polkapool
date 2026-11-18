#!/usr/bin/env bash
# The release tag gate (audit REL-8, review S3 M3). The deploy runs it in
# step 2; it only reads. bash 3.2 safe.
#   bash scripts/release/check-tag.sh testnet|mainnet
# testnet: no tag is required.
# mainnet: HEAD must carry a vX.Y.Z-mainnet tag that
#   - is an annotated tag object, not a lightweight one (a lightweight tag is
#     made in a second by anyone and proves nothing),
#   - was made by scripts/release/tag-release.sh (its message names this
#     commit and the network), so the tag records what was built,
#   - is signed with an SSH key listed in scripts/release/allowed-signers AS
#     COMMITTED IN HEAD (git's allowed signers format). The local git config
#     (gpg.ssh.allowedSignersFile, gpg.ssh.program) and the local GPG keyring
#     are not trusted: anything on this Mac could change them, while a
#     change to the committed file needs a reviewed commit on main. GPG
#     signatures are refused for that reason.
# and HEAD must be an ancestor of (or equal to) refs/remotes/main/main, the
# remote main branch, so the deployed commit is the reviewed one: run
# git fetch main first; this script does not touch the network.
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
SIGNERS="scripts/release/allowed-signers"
REMOTE_MAIN="refs/remotes/main/main"
TAG_OBJ="$(git cat-file -p "refs/tags/$TAG" 2>/dev/null)"
if ! echo "$TAG_OBJ" | grep -Fxq -- "-----BEGIN SSH SIGNATURE-----"; then
  echo "$TAG_OBJ" | grep -Fxq -- "-----BEGIN PGP SIGNATURE-----" \
    && die "$TAG is signed with GPG; only SSH signatures checked against $SIGNERS are accepted (a GPG signature is trusted through the local keyring, which the repository does not pin). Delete the tag (git tag -d $TAG), set up an SSH signing key (docs/RELEASE.md section 6a) and make the tag again"
  die "$TAG is not signed or its signature does not verify (git tag -v $TAG). Set up SSH signing (docs/RELEASE.md section 6a) and make the tag again"
fi
git cat-file -e "HEAD:$SIGNERS" 2>/dev/null \
  || die "$SIGNERS is not in HEAD. The release signers are pinned in the repository: add your SSH public key there in a reviewed commit on main (docs/RELEASE.md section 6a)"
. scripts/release/lib/tmp.sh
make_tmp SIGNERS_FILE check-tag file polkapool-signers || exit 1
trap 'rm -f "$SIGNERS_FILE"' EXIT
git show "HEAD:$SIGNERS" > "$SIGNERS_FILE" 2>/dev/null || die "could not read $SIGNERS from HEAD"
grep -Eq '^[[:space:]]*[^#[:space:]]' "$SIGNERS_FILE" \
  || die "$SIGNERS lists no signer. Add the release person's SSH public key (one line: email, then the key) in a reviewed commit on main (docs/RELEASE.md section 6a)"
# The -c settings override any local, global or system setting of the same
# name for this one command; ssh-keygen is the one from PATH, never a
# program named in the local config.
git -c gpg.ssh.allowedSignersFile="$SIGNERS_FILE" -c gpg.ssh.program=ssh-keygen tag -v "$TAG" >/dev/null 2>&1 \
  || die "$TAG is not signed by a key listed in $SIGNERS (as committed in HEAD), or its signature does not verify. Sign with a listed key, or add yours there in a reviewed commit on main (docs/RELEASE.md section 6a)"
git merge-base --is-ancestor HEAD "$REMOTE_MAIN" 2>/dev/null \
  || die "$SHORT is not on main/main ($REMOTE_MAIN); merge it into main, then run git fetch main, so the deployed commit is the reviewed one"
echo "OK   check-tag: $TAG is made by tag-release.sh on $SHORT, signed by a key in $SIGNERS, and that commit is on main/main"
