#!/usr/bin/env bash
# Guard: user-facing copy uses none of the PRD section 14 banned words, and UI
# components do not carry their own text (every string lives in
# src/copy/en.ts, PRD FR-M2).
#
# The banned list is read from src/copy/en.ts between the BANNED-WORDS markers
# (one source of truth). A copy line may allow specific words with a trailing
# `// banned-ok: word, word` comment that points at the PRD line making it true.
GUARD_NAME=banned-words
. "$(dirname "$0")/lib.sh"

COPY_FILE="$ROOT/src/copy/en.ts"
if [ ! -f "$COPY_FILE" ]; then
  fail "src/copy/en.ts not found; all user-facing strings must live there"
  finish
fi

extract_list() {
  sed -n "/$1-BEGIN/,/$1-END/p" "$COPY_FILE" | grep -oE "^[[:space:]]*'[^']+'," | sed -E "s/^[[:space:]]*'([^']+)',/\1/"
}
WORDS="$(extract_list BANNED-WORDS)"
EXACT="$(extract_list BANNED-EXACT)"
if [ -z "$WORDS" ]; then
  fail "no banned words found between the BANNED-WORDS markers in src/copy/en.ts; the list must not be empty"
  finish
fi

# Copy entries: lines between COPY-BEGIN and COPY-END that look like 'key': 'text',
# One awk pass (POSIX awk): whole-word match, case-insensitive for WORDS and
# case-sensitive for EXACT; words named in a banned-ok comment are skipped.
REPORT="$(awk -v words="$WORDS" -v exact="$EXACT" -v q="'" -f "$(dirname "$0")/banned-words.awk" "$COPY_FILE")"
if [ -n "$REPORT" ]; then REPORT="$REPORT
"; fi

# UI text outside the copy file: JSX text nodes with letters in .tsx files.
TSX="$(list_files | grep -E '^src/.*\.tsx$' || true)"
for f in $TSX; do
  out="$(grep -nE '>[^<>{}]*[A-Za-z]{2,}[^<>{}]*<' "$ROOT/$f" | grep -vE '^[0-9]+:[[:space:]]*(//|\*)' || true)"
  if [ -n "$out" ]; then
    REPORT="${REPORT}$(printf '%s\n' "$out" | sed -E "s#^([0-9]+):.*#$f:\1: text written in the component; move it to src/copy/en.ts and use t()#")
"
  fi
done

if [ -n "$REPORT" ]; then
  printf '%s' "$REPORT" | while IFS= read -r l; do [ -n "$l" ] && printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$(printf '%s' "$REPORT" | grep -c . | tr -d ' ')
fi
COUNT=$(printf '%s\n' "$WORDS" "$EXACT" | grep -c .)
finish "Rewrite the copy, or add a banned-ok comment with the PRD pointer." "copy is free of the $COUNT banned words; no text in components"
