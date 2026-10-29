#!/usr/bin/env bash
# Guard: no test signer, dev account or dev seed ships (LLD 7.1 T13). The E2E
# wallet mock (M8) carries the marker POLKADEX_SWAP_TEST_SIGNER and lives
# only under test/; this guard fails if the marker or a well-known dev key
# appears in src/ or in the built bundle.
GUARD_NAME=no-test-signer
. "$(dirname "$0")/lib.sh"
TMP_OUT="$(mktemp "${TMPDIR:-/tmp}/guard.XXXXXX")"
trap 'rm -f "$TMP_OUT"' EXIT
require_dist

MARKERS='POLKADEX_SWAP_TEST_SIGNER|//Alice|//Bob|//Charlie|bottom drive obey lake curtain smoke basket hold race lonely fit walk|0xe5be9a5092b81bca64be81d212e7f2f9eba183bb7a90954f7b76361f6edb5c0a'
for d in src dist; do
  [ -d "$ROOT/$d" ] || continue
  (cd "$ROOT" && grep -rnoE "$MARKERS" "$d" 2>/dev/null) | while IFS= read -r hit; do
    printf 'FAIL %s: %s (test signer or dev key; it must stay under test/)\n' "$GUARD_NAME" "$(printf '%s\n' "$hit" | cut -c1-200)"
  done
done > "$TMP_OUT"
if [ -s "$TMP_OUT" ]; then
  cat "$TMP_OUT"
  FAILS=$(grep -c . "$TMP_OUT")
fi
rm -f "$TMP_OUT"
finish "Remove the test signer from shipped code." "no test signer or dev key in src/ or dist/"
