#!/usr/bin/env bash
# Guard: every workflow and composite-action `uses:` is pinned by a full commit SHA (PRD NFR-10; a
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
# Every workflow and every composite action file. A `uses` key counts anywhere
# on a line: block style, flow style ({ uses: x@y }) and quoted keys. Container
# and service images must carry an @sha256 digest.
report() {
  UNPINNED=$((UNPINNED + 1))
  if [ "$MODE" = "fail" ]; then
    fail "$1:$2: $3"
  else
    printf 'WARN %s: %s:%s: %s\n' "$GUARD_NAME" "$1" "$2" "$3"
  fi
  if [ -n "${GITHUB_ACTIONS:-}" ] && [ "$MODE" = "warn" ]; then
    printf '::warning file=%s,line=%s::%s\n' "$1" "$2" "$3"
  fi
}
FILES_TO_SCAN="$(
  for f in "$WF"/*.yml "$WF"/*.yaml; do [ -f "$f" ] && printf '%s\n' "$f"; done
  if [ -d "$ROOT/.github/actions" ]; then find "$ROOT/.github/actions" -type f \( -name 'action.yml' -o -name 'action.yaml' \) | LC_ALL=C sort; fi
)"
while IFS= read -r f; do
  [ -n "$f" ] || continue
  rel="${f#"$ROOT"/}"
  # "line:text" for each line that has a uses, image or container key; comment lines excluded.
  while IFS= read -r row; do
    n="${row%%:*}"
    text="${row#*:}"
    if printf '%s' "$text" | grep -Eq '(^[[:space:]]*(-[[:space:]]+)?|[{,][[:space:]]*)["'"'"']?uses["'"'"']?[[:space:]]*:'; then
      ref="$(printf '%s' "$text" | sed -E "s/.*[\"']?uses[\"']?[[:space:]]*:[[:space:]]*//; s/^[\"']//; s/[\"'[:space:],}#].*\$//")"
      case "$ref" in
        ./*) LOCAL=$((LOCAL + 1)); continue ;;
        docker://*@sha256:*) LOCAL=$((LOCAL + 1)); continue ;;
      esac
      if printf '%s' "$ref" | grep -Eq '@[0-9a-f]{40}$'; then
        PINNED=$((PINNED + 1))
      else
        report "$rel" "$n" "$ref is not pinned by commit SHA"
      fi
    fi
    # The string form `container: node:22` names an image with no image key (review S5 L3).
    if printf '%s' "$text" | grep -Eq '(^[[:space:]]*|[{,][[:space:]]*)["'"'"']?container["'"'"']?[[:space:]]*:[[:space:]]*[^[:space:]{#]'; then
      img="$(printf '%s' "$text" | sed -E "s/.*[\"']?container[\"']?[[:space:]]*:[[:space:]]*//; s/^[\"']//; s/[\"'[:space:],}#].*\$//")"
      if ! printf '%s' "$img" | grep -Eq '@sha256:[0-9a-f]{64}$'; then
        report "$rel" "$n" "container image $img is not pinned by digest (@sha256:)"
      fi
    fi
    if printf '%s' "$text" | grep -Eq '(^[[:space:]]*(-[[:space:]]+)?|[{,][[:space:]]*)["'"'"']?image["'"'"']?[[:space:]]*:'; then
      img="$(printf '%s' "$text" | sed -E "s/.*[\"']?image[\"']?[[:space:]]*:[[:space:]]*//; s/^[\"']//; s/[\"'[:space:],}#].*\$//")"
      if ! printf '%s' "$img" | grep -Eq '@sha256:[0-9a-f]{64}$'; then
        report "$rel" "$n" "container image $img is not pinned by digest (@sha256:)"
      fi
    fi
  done <<ROWS
$(grep -nE '(uses|image|container)' "$f" | grep -vE '^[0-9]+:[[:space:]]*#' || true)
ROWS
done <<FILES
$FILES_TO_SCAN
FILES

if [ "$UNPINNED" -gt 0 ] && [ "$MODE" = "warn" ]; then
  finish "" "$UNPINNED unpinned reference(s), warning only; run scripts/release/pin-actions.sh on your Mac, then set ACTIONS_PINNED_MODE=fail in scripts/guards/actions-pinned.conf"
fi
finish "Pin them: bash scripts/release/pin-actions.sh (on your Mac)." "every uses: is pinned by commit SHA ($PINNED pinned, $LOCAL local or digest)"
