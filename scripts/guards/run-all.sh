#!/usr/bin/env bash
# Runs every guard and reports each one. Exits 1 if any failed. Source guards
# run on the tree; dist guards need `npm run build` first and FAIL (never
# skip) when dist/ is missing, so a green run always means they looked.
cd "$(dirname "$0")/../.." || exit 1
GUARDS="keyed-url config-literals banned-words dashes core-purity lockfile-audit mainnet-nulls sdk-confinement csp-present release-files no-secrets no-test-signer no-dev-bypass tracked-paths bundle-budget actions-pinned swap-first-load"
FAILED=""
for g in $GUARDS; do
  check=0
  bash "scripts/guards/$g.sh" || check=$?
  if [ "$check" -ne 0 ]; then FAILED="$FAILED $g"; fi
done
echo
if [ -n "$FAILED" ]; then
  echo "GUARDS FAILED:$FAILED"
  exit 1
fi
echo "ALL GUARDS PASSED ($(echo $GUARDS | wc -w | tr -d ' '))"
