#!/usr/bin/env bash
# Guard: every workflow `uses:` is pinned by a full commit SHA (PRD NFR-10; a
# tag can be moved, a SHA cannot). Local actions (./x) and docker:// references
# with an @sha256 digest are allowed. Mode: scripts/guards/actions-pinned.conf
# (warn or fail); warn prints WARN lines (and GitHub ::warning annotations in
# CI) and passes. scripts/release/pin-actions.sh does the pinning, on a Mac.
GUARD_NAME=actions-pinned
. "$(dirname "$0")/lib.sh"

FROM_ENV="${ACTIONS_PINNED_MODE:-}"
ACTIONS_PINNED_MODE="warn"
[ -f "$(dirname "$0")/actions-pinned.conf" ] && . "$(dirname "$0")/actions-pinned.conf"
MODE="${FROM_ENV:-$ACTIONS_PINNED_MODE}"
case "$MODE" in
  warn|fail) ;;
  *) fail "ACTIONS_PINNED_MODE must be warn or fail, got $MODE"; finish "" ;;
esac

WF="$ROOT/.github/workflows"
if [ ! -d "$WF" ]; then
  fail "no .github/workflows folder under $ROOT"
  finish "Nothing was checked."
fi

PINNED=0
LOCAL=0
UNPINNED=0
for f in "$WF"/*.yml "$WF"/*.yaml; do
  [ -f "$f" ] || continue
  rel=".github/workflows/$(basename "$f")"
  # "line<TAB>reference" for each step that uses an action; comments excluded.
  while IFS= read -r row; do
    n="${row%%:*}"
    ref="$(printf '%s' "${row#*:}" | sed -E "s/^[[:space:]]*(-[[:space:]]+)?uses:[[:space:]]*//; s/[[:space:]]*#.*\$//; s/[\"']//g")"
    case "$ref" in
      ./*) LOCAL=$((LOCAL + 1)); continue ;;
      docker://*@sha256:*) LOCAL=$((LOCAL + 1)); continue ;;
    esac
    if printf '%s' "$ref" | grep -Eq '@[0-9a-f]{40}$'; then
      PINNED=$((PINNED + 1))
      continue
    fi
    UNPINNED=$((UNPINNED + 1))
    msg="$ref is not pinned by commit SHA"
    if [ "$MODE" = "fail" ]; then
      fail "$rel:$n: $msg"
    else
      printf 'WARN %s: %s:%s: %s\n' "$GUARD_NAME" "$rel" "$n" "$msg"
    fi
    if [ -n "${GITHUB_ACTIONS:-}" ] && [ "$MODE" = "warn" ]; then
      printf '::warning file=%s,line=%s::%s\n' "$rel" "$n" "$msg"
    fi
  done <<ROWS
$(grep -nE '^[[:space:]]*(-[[:space:]]+)?uses:' "$f" || true)
ROWS
done

if [ "$UNPINNED" -gt 0 ] && [ "$MODE" = "warn" ]; then
  finish "" "$UNPINNED unpinned reference(s), warning only; run scripts/release/pin-actions.sh on your Mac, then set ACTIONS_PINNED_MODE=fail in scripts/guards/actions-pinned.conf"
fi
finish "Pin them: bash scripts/release/pin-actions.sh (on your Mac)." "every uses: is pinned by commit SHA ($PINNED pinned, $LOCAL local or digest)"
