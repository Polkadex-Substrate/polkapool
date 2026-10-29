#!/usr/bin/env bash
# Guard: the development-only status bypass is compiled out of the build
# (src/chain/statusGate.ts). A production build (vite build sets
# import.meta.env.DEV to false) must contain neither the bypass marker nor the
# bypass path. The guard also requires the gate itself (its id string) to be in
# the build, so a bundle that dropped the whole gate cannot pass by accident.
GUARD_NAME=no-dev-bypass
. "$(dirname "$0")/lib.sh"
require_dist

BYPASS_MARKER='POLKADEX_SWAP_DEV_STATUS_BYPASS'
GATE_ID='status-gate-v1'

HITS="$(cd "$ROOT" && grep -rnoE "$BYPASS_MARKER" dist 2>/dev/null | cut -c1-200)"
if [ -n "$HITS" ]; then
  printf '%s\n' "$HITS" | while IFS= read -r hit; do
    printf 'FAIL %s: %s (the dev status bypass is compiled into this build; it must exist only when import.meta.env.DEV is true)\n' "$GUARD_NAME" "$hit"
  done
  FAILS=$(printf '%s\n' "$HITS" | grep -c .)
fi

if ! (cd "$ROOT" && grep -rqF "$GATE_ID" dist 2>/dev/null); then
  fail "gate id '$GATE_ID' not found in dist/; the status gate is missing from the build, so the absence of the bypass proves nothing"
fi

finish "Build for production (npm run build, not a development mode build) and keep the bypass behind import.meta.env.DEV." "bypass marker absent, status gate present in dist/"
