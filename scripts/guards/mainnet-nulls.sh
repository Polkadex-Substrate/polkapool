#!/usr/bin/env bash
# Guard: a mainnet release is refused while any required mainnet value is null
# (LLD 3.2). Set RELEASE_NETWORK=polkadex for a mainnet release; the default
# checks a testnet release and reports how many mainnet values are still null.
# Proved failing: RELEASE_NETWORK=polkadex on today's config fails.
GUARD_NAME=mainnet-nulls
. "$(dirname "$0")/lib.sh"
exec node --no-warnings --experimental-strip-types "$(dirname "$0")/mainnet-nulls.mts" "$ROOT" "${RELEASE_NETWORK:-polkadex-testnet}"
