#!/usr/bin/env bash
# Guard: a network's status.minSeq (src/config/networks.ts) is a safe whole
# number and never goes down (DECISIONS 264). A release that lowered it would
# let an older open status file, put back in KV after a halt, open new swaps
# again for a first visit. Compares this tree's values with the highest value
# among the release tags reachable from HEAD and with the merge base of HEAD
# and the main branch (refs/remotes/main/main or refs/remotes/origin/main),
# each read from that commit's own config module.
# It is a pull request gate, not a deploy gate: on main itself the merge base
# is HEAD, and at deploy time the release tag is on HEAD too, so both compare
# HEAD with itself (review L2).
# It FAILS only when there is no release tag and no main branch ref at all. A
# depth 1 clone whose main ref is HEAD passes, comparing HEAD with itself
# (review L3); CI checks out the full history and the tags (fetch-depth 0).
GUARD_NAME=status-min-seq
. "$(dirname "$0")/lib.sh"
exec node --no-warnings --experimental-strip-types "$(dirname "$0")/status-min-seq.mts" "$ROOT"
