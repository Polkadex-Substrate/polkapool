#!/usr/bin/env bash
# Guard: @hyperbridge/sdk stays out (LLD 3.8a H1). In this release it is not a
# dependency at all; from M5 it may be imported ONLY by src/bridge/hbWorker.ts,
# and no main-thread chunk in dist/ may contain SDK code.
GUARD_NAME=sdk-confinement
. "$(dirname "$0")/lib.sh"
make_tmp TMP_OUT "$GUARD_NAME" file guard || exit 1
trap 'rm -f "$TMP_OUT"' EXIT

ALLOWED_IMPORTER='src/bridge/hbWorker.ts'
if grep -qE '"@hyperbridge/sdk"' "$ROOT/package.json" 2>/dev/null; then
  fail "package.json lists @hyperbridge/sdk; it is not allowed before M5 (LLD 3.8a)"
fi
ALL_FILES="$(list_files test/guards)"
require_files "$ALL_FILES"
printf '%s\n' "$ALL_FILES" | grep -E '^src/' | while IFS= read -r f; do
  [ "$f" = "$ALLOWED_IMPORTER" ] && continue
  grep -InE "['\"]@hyperbridge/sdk" "$ROOT/$f" | while IFS= read -r hit; do
    echo "$f:${hit%%:*}: imports @hyperbridge/sdk; only $ALLOWED_IMPORTER may (inside the hash-checked worker)"
  done
done > "$TMP_OUT"
if [ -d "$ROOT/dist" ]; then
  (cd "$ROOT" && grep -rlE '@hyperbridge/sdk|postRequestTimeoutStream|createQueryClient|tronweb' dist 2>/dev/null) | while IFS= read -r f; do
    echo "$f: contains Hyperbridge SDK code (marker strings); it must only be in the worker file"
  done >> "$TMP_OUT"
else
  info "dist/ not built; source checks only"
fi
if [ -s "$TMP_OUT" ]; then
  while IFS= read -r l; do fail "$l"; done < "$TMP_OUT"
fi
rm -f "$TMP_OUT"
finish "Keep the SDK inside the worker (LLD 3.8a)." "no Hyperbridge SDK in source or bundle"
