#!/usr/bin/env bash
# Guard: no new line clearly breaks docs/UX-RULES.md (scripts/ux-check.mjs, the
# same file in every Polkadex product repository; the settings are beside it).
# It compares the branch with the main branch, or a pull request with its base.
GUARD_NAME=ux-check
. "$(dirname "$0")/lib.sh"

out="$(node "$(dirname "$0")/../ux-check.mjs" 2>&1)" || fail "a new line breaks a rule, or the check could not run"
printf '%s\n' "$out"
finish "Fix the lines above, or give the reason in a ux-ok comment." "no new clear break of the UX rules"
