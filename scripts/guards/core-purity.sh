#!/usr/bin/env bash
# Guard: src/core is import-free pure TypeScript (LLD 3.1, UX rule 10.1).
# Every import in src/core must resolve inside src/core (no packages, no
# chain, config, copy or UI code), and no file may touch browser or network
# globals. Comment lines are not checked.
GUARD_NAME=core-purity
. "$(dirname "$0")/lib.sh"

if [ ! -d "$ROOT/src/core" ]; then
  fail "src/core not found"
  finish
fi
CORE_ABS="$(cd "$ROOT/src/core" && pwd)"
# Explicit boundaries instead of \b, which BSD grep does not promise.
NAMES='window|document|fetch|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|navigator|location|globalThis|process|require|self|crypto|setTimeout|setInterval|performance|console|eval'
FORBIDDEN="(^|[^A-Za-z0-9_\$.])($NAMES)([^A-Za-z0-9_\$]|\$)"
# Nondeterminism and the window aliases that are also ordinary words: only the
# forms that reach a global (top.x, parent.x, Date.now(), Math.random(), a
# Function constructor), so an object key or a local named top is not flagged.
FORBIDDEN2="(^|[^A-Za-z0-9_\$.])(top\.|parent\.|Date\.now|Math\.random|new[[:space:]]+Function[[:space:]]*\(|Function[[:space:]]*\()"

check_file() {
  f="$1"
  case "$f" in
    *.ts) ;;
    *) echo "$f:1: only .ts files belong in src/core"; return 0 ;;
  esac
  grep -InE "(from|import)[[:space:]]*\(?[[:space:]]*['\"][^'\"]+['\"]" "$f" | grep -vE '^[0-9]+:[[:space:]]*(//|\*|/\*)' | while IFS= read -r hit; do
    check_import "$f" "$hit"
  done
  grep -InE "$FORBIDDEN" "$f" | grep -vE '^[0-9]+:[[:space:]]*(//|\*|/\*)' | while IFS= read -r hit; do
    n="${hit%%:*}"
    word="$(printf '%s\n' "${hit#*:}" | grep -oE "$FORBIDDEN" | head -1 | grep -oE "$NAMES")"
    echo "$f:$n: uses '$word'; core must not touch browser, network or process globals; inject it from the caller"
  done
  grep -InE "$FORBIDDEN2" "$f" | grep -vE '^[0-9]+:[[:space:]]*(//|\*|/\*)' | while IFS= read -r hit; do
    n="${hit%%:*}"
    word="$(printf '%s\n' "${hit#*:}" | grep -oE "$FORBIDDEN2" | head -1 | sed -E 's/^[^A-Za-z]//; s/\.$//; s/^new[[:space:]]+//; s/[[:space:]]*\($//')"
    echo "$f:$n: uses '$word'; core must be deterministic and global-free; inject the clock, randomness or window from the caller"
  done
}

check_import() {
  f="$1"
  hit="$2"
  n="${hit%%:*}"
  spec="$(printf '%s\n' "$hit" | sed -E "s/.*(from|import)[[:space:]]*\(?[[:space:]]*['\"]([^'\"]+)['\"].*/\2/")"
  case "$spec" in
    ./*|../*)
      dir="$(dirname "$f")/$(dirname "$spec")"
      if [ ! -d "$dir" ]; then echo "$f:$n: import '$spec' does not resolve"; return 0; fi
      abs="$(cd "$dir" && pwd)"
      case "$abs" in
        "$CORE_ABS"|"$CORE_ABS"/*) ;;
        *) echo "$f:$n: import '$spec' leaves src/core; core may import only core" ;;
      esac ;;
    *) echo "$f:$n: imports package '$spec'; core may import only core" ;;
  esac
}

cd "$ROOT"
REPORT="$(find src/core -type f | LC_ALL=C sort | while IFS= read -r f; do check_file "$f"; done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r l; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$l"; done
  FAILS=$(printf '%s\n' "$REPORT" | grep -c .)
fi
finish "Move the dependency out of src/core or pass it in as an argument." "src/core imports only src/core and touches no globals"
