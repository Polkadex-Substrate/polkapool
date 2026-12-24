#!/usr/bin/env bash
# Guard: the coverage ignore hints are exactly the ones documented (AGENTS.md
# and docs/DECISIONS.md 252 allow two `v8 ignore if` branches that are proved
# unreachable). A third hint would pass the coverage gate silently, so
# any hint under src/, worker/, scripts/release/lib/ or scripts/spikes/lib/ (the files coverage
# measures) that is not one of the two below, by file and following line, fails.
# So does a documented one that has gone: the docs say two, so they change
# with the code. Spellings caught: v8, istanbul and c8 "ignore".
GUARD_NAME=ignore-hints
. "$(dirname "$0")/lib.sh"

# file|text the line right after the hint must contain
ALLOWED='src/core/pool/plan.ts|if (pdexOptimal > plan.pdexDesired)
src/core/amm/liquidity.ts|if (amount1Optimal > a1Desired)'
DOCUMENTED=2

FILES="$(list_files | grep -E '^(src|worker|scripts/release/lib|scripts/spikes/lib)/' | grep -E '\.(ts|tsx|mts|mjs|js)$')"
require_files "$FILES" "src, worker, scripts/release/lib, scripts/spikes/lib"
FOUND=0
TMP_SEEN=""
for f in $FILES; do
  hits="$(grep -InE '(v8|istanbul|c8)[[:space:]]+ignore' "$ROOT/$f" 2>/dev/null | cut -d: -f1)"
  [ -z "$hits" ] && continue
  for n in $hits; do
    line="$(sed -n "${n}p" "$ROOT/$f")"
    next="$(sed -n "$((n + 1))p" "$ROOT/$f")"
    allowed=0
    if [ "$(printf '%s' "$line" | sed 's/^[[:space:]]*//')" = '/* v8 ignore if -- @preserve */' ]; then
      while IFS='|' read -r af frag; do
        [ "$af" = "$f" ] || continue
        case "$next" in *"$frag"*) allowed=1; TMP_SEEN="$TMP_SEEN|$f|" ;; esac
      done <<EOF2
$ALLOWED
EOF2
    fi
    if [ "$allowed" -eq 1 ]; then FOUND=$((FOUND + 1)); else
      fail "$f:$n: an ignore hint that is not one of the $DOCUMENTED documented (AGENTS.md, Coverage; DECISIONS 252); cover the branch with a test instead"
    fi
  done
done
if [ "$FAILS" -eq 0 ] && [ "$FOUND" -ne "$DOCUMENTED" ]; then
  missing=""
  while IFS='|' read -r af frag; do
    case "$TMP_SEEN" in *"|$af|"*) ;; *) missing="${missing:+$missing, }$af has none" ;; esac
  done <<EOF3
$ALLOWED
EOF3
  fail "found $FOUND hint(s), the docs say $DOCUMENTED ($missing); update AGENTS.md and DECISIONS 252 together with the code"
fi
finish "Remove the hint and test the branch; if a hint is truly unreachable, record it in DECISIONS and update this guard and AGENTS.md." "exactly the $DOCUMENTED documented ignore hints"
