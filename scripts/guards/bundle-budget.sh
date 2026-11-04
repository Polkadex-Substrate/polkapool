#!/usr/bin/env bash
# Guard: first-load size of the built app (PRD NFR-16). The budget is the
# measured size plus 10% (scripts/guards/bundle-budget.conf), for the raw
# bytes and for gzip -9. Override for one run with BUNDLE_BUDGET_BYTES and
# BUNDLE_BUDGET_GZIP_BYTES; BUNDLE_BUDGET_CONF points at another conf file
# (the self-tests use it). With no budget at all the guard prints the sizes
# and passes.
GUARD_NAME=bundle-budget
. "$(dirname "$0")/lib.sh"
require_dist

BUDGET_FIRST_LOAD_BYTES=""
BUDGET_FIRST_LOAD_GZIP_BYTES=""
CONF="${BUNDLE_BUDGET_CONF:-$(dirname "$0")/bundle-budget.conf}"
if [ -f "$CONF" ]; then
  . "$CONF"
fi
BUDGET="${BUNDLE_BUDGET_BYTES:-$BUDGET_FIRST_LOAD_BYTES}"
BUDGET_GZ="${BUNDLE_BUDGET_GZIP_BYTES:-$BUDGET_FIRST_LOAD_GZIP_BYTES}"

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
if [ -n "$BUDGET" ] || [ -n "$BUDGET_GZ" ]; then
  if [ -n "$BUDGET" ] && [ "$FIRST" -gt "$BUDGET" ]; then
    fail "first load is $FIRST bytes, over the budget of $BUDGET bytes"
  fi
  if [ -n "$BUDGET_GZ" ] && [ "$FIRST_GZ" -gt "$BUDGET_GZ" ]; then
    fail "first load is $FIRST_GZ bytes gzip, over the gzip budget of $BUDGET_GZ bytes"
  fi
  finish "Code-split or remove weight before release, or raise the budget in bundle-budget.conf with the reason in docs/DECISIONS.md." "first load $FIRST bytes within budget ${BUDGET:-none} (gzip $FIRST_GZ within ${BUDGET_GZ:-none})"
fi
finish "" "budget not set; measured first load $FIRST bytes ($FIRST_GZ gzip)"
