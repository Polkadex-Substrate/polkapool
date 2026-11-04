#!/usr/bin/env bash
# Guard: Ethereum wallet and bridge code is not in the Swap first load (PRD
# FR-W2, LLD 9.6: loaded only on the Move and route screens). Reads the entry
# graph of dist/ (index.html scripts and modulepreloads, then every static
# import between chunks) and fails if a chunk in it holds Ethereum code; a
# dynamic import() is a separate chunk and is not first load. See
# swap-first-load.mts for the marker list and the stale-list check.
GUARD_NAME=swap-first-load
. "$(dirname "$0")/lib.sh"
require_dist
exec node --no-warnings --experimental-strip-types "$(dirname "$0")/swap-first-load.mts" "$ROOT"
