#!/usr/bin/env bash
# Guard: first-load size of the built app (PRD NFR-16). Spike S1 measures the
# Swap route after code-splitting @polkadot/api and sets the budget to the
# measured size plus 10%; until then this prints the sizes and passes.
# Set BUNDLE_BUDGET_BYTES (or BUDGET_FIRST_LOAD_BYTES in bundle-budget.conf)
# to enforce a budget on the first-load JS (bytes, before compression).
GUARD_NAME=bundle-budget
. "$(dirname "$0")/lib.sh"
require_dist

BUDGET_FIRST_LOAD_BYTES=""
if [ -f "$(dirname "$0")/bundle-budget.conf" ]; then
  . "$(dirname "$0")/bundle-budget.conf"
fi
BUDGET="${BUNDLE_BUDGET_BYTES:-$BUDGET_FIRST_LOAD_BYTES}"

size_of() { wc -c < "$1" | tr -d ' '; }
gz_of() { gzip -9 -c "$1" | wc -c | tr -d ' '; }

FIRST=0
FIRST_GZ=0
for rel in $(grep -oE '(src|href)="\./assets/[^"]+\.(js|css)"' "$ROOT/dist/index.html" | sed -E 's/.*"\.\/(assets\/[^"]+)"/\1/'); do
  f="$ROOT/dist/$rel"
  [ -f "$f" ] || { fail "index.html references $rel but the file is missing"; continue; }
  s=$(size_of "$f"); g=$(gz_of "$f")
  FIRST=$((FIRST + s)); FIRST_GZ=$((FIRST_GZ + g))
  info "first load: $rel $s bytes ($g gzip)"
done
TOTAL=0
for f in "$ROOT"/dist/assets/*.js; do
  [ -f "$f" ] || continue
  TOTAL=$((TOTAL + $(size_of "$f")))
done
info "first-load JS+CSS: $FIRST bytes ($FIRST_GZ gzip); all JS chunks: $TOTAL bytes"
if [ -n "$BUDGET" ]; then
  if [ "$FIRST" -gt "$BUDGET" ]; then
    fail "first load is $FIRST bytes, over the budget of $BUDGET bytes"
  fi
  finish "Code-split or remove weight before release." "first load $FIRST bytes within budget $BUDGET"
fi
finish "" "budget not set yet (spike S1 sets it); measured first load $FIRST bytes ($FIRST_GZ gzip)"
