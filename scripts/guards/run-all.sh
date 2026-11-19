#!/usr/bin/env bash
# Runs every guard and reports each one. Exits 1 if any failed. Source guards
# run on the tree; dist guards need `npm run build` first and FAIL (never
# skip) when dist/ is missing, so a green run always means they looked.
cd "$(dirname "$0")/../.." || exit 1
# The list is every scripts/guards/*.sh on disk except lib.sh (shared helpers)
# and this file, so a new guard runs the day it is added; nobody keeps a list.
# `--list` prints the names and runs nothing.
GUARDS=""
for f in scripts/guards/*.sh; do
  [ -f "$f" ] || continue
  g="$(basename "$f" .sh)"
  case "$g" in lib|run-all) continue ;; esac
  GUARDS="$GUARDS $g"
done
GUARDS="${GUARDS# }"
if [ "${1:-}" = "--list" ]; then
  for g in $GUARDS; do echo "$g"; done
  exit 0
fi
if [ -z "$GUARDS" ]; then echo "FAIL run-all: no guard found under scripts/guards; nothing was checked"; exit 1; fi
FAILED=""
for g in $GUARDS; do
  check=0
  bash "scripts/guards/$g.sh" || check=$?
  if [ "$check" -ne 0 ]; then FAILED="$FAILED $g"; fi
done
echo
if [ -n "$FAILED" ]; then
  echo "GUARDS FAILED:$FAILED"
  exit 1
fi
echo "ALL GUARDS PASSED ($(echo $GUARDS | wc -w | tr -d ' '))"
