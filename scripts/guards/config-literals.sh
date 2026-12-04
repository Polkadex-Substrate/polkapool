#!/usr/bin/env bash
# Guard: network values live only in src/config, per network (runtime 394
# readiness, chain team note 2026-11-08: mainnet will have different asset ids
# and contract addresses). Fails on a hard-coded asset or token id, a chain
# id, a 0x and 40 hex characters address, or a decimals literal anywhere
# outside src/config, the tests and their fixtures (test/, e2e/) and the docs
# (*.md). Comment lines are not checked; a trailing comment on a code line is.
# Decimals 0 (a share count shown as a whole number) is not a network value.
#
# Files are listed by exclusion (lib.sh list_files), so a new source file is
# checked the moment it exists. Only code-like files are read.
GUARD_NAME=config-literals
. "$(dirname "$0")/lib.sh"

# One extended regex per kind. Boundaries are spelled out because BSD grep
# does not promise \b.
ASSET_KEY="(asset[A-Za-z]*|WithId|withId|localId|lpTokenId|tokenId)['\"]?[[:space:]]*(:|=|===|==|!==|\\(|,)[[:space:]]*['\"]?[0-9]+"
ASSET_TERNARY="asset[A-Za-z]*[^;]*\\?[[:space:]]*['\"][0-9]+['\"][[:space:]]*:"
ASSET_KNOWN="(^|[^0-9A-Za-z_])(777001|256008)([^0-9A-Za-z_]|\$)"
CHAIN_KEY="(chainId|ChainId|Evm|evm)['\"]?[[:space:]]*(:|=|===|==|!==)[[:space:]]*['\"]?(0x[0-9a-fA-F]+|[0-9]+)"
CHAIN_KNOWN="(^|[^0-9A-Za-z_])(11155111|0xaa36a7)([^0-9A-Za-z_]|\$)"
ADDRESS="(^|[^0-9A-Za-z_])0x[0-9a-fA-F]{40}([^0-9a-fA-F]|\$)"
DECIMALS_KEY="[dD]ecimals['\"]?[[:space:]]*(:|=|===|==|!==)[[:space:]]*[1-9][0-9]*"
DECIMALS_ARG="(toDecimalString|parseAmount|formatAmount)\\([^)]*[,?:][[:space:]]*[1-9][0-9]*[[:space:]]*[:),]"

scan_file() {
  _f="$1"
  case "$_f" in
    *.ts|*.tsx|*.mts|*.cts|*.js|*.mjs|*.cjs|*.jsx|*.html|*.sh|*.jsonc) ;;
    *) return 0 ;;
  esac
  # Line numbers first, then drop comment lines (//, /*, *, #).
  grep -InE "$ASSET_KEY|$ASSET_TERNARY|$ASSET_KNOWN|$CHAIN_KEY|$CHAIN_KNOWN|$ADDRESS|$DECIMALS_KEY|$DECIMALS_ARG" "$ROOT/$_f" 2>/dev/null \
    | grep -vE '^[0-9]+:[[:space:]]*(//|/\*|\*|#)' | while IFS= read -r hit; do
    _line="${hit%%:*}"
    _text="${hit#*:}"
    _kind=""
    if printf '%s\n' "$_text" | grep -qE "$ASSET_KEY|$ASSET_TERNARY|$ASSET_KNOWN"; then _kind="an asset or token id"
    elif printf '%s\n' "$_text" | grep -qE "$CHAIN_KEY|$CHAIN_KNOWN"; then _kind="a chain id"
    elif printf '%s\n' "$_text" | grep -qE "$ADDRESS"; then _kind="a contract or gateway address"
    else _kind="a decimals value"; fi
    echo "$_f:$_line: $_kind is written here; read it from src/config (per network)"
  done
}

FILES="$(list_files src/config test e2e scripts/guards package-lock.json | grep -vE '\.md$')"
require_files "$FILES"

REPORT="$(printf '%s\n' "$FILES" | while IFS= read -r f; do [ -n "$f" ] && scan_file "$f"; done)"
if [ -n "$REPORT" ]; then
  printf '%s\n' "$REPORT" | while IFS= read -r line; do printf 'FAIL %s: %s\n' "$GUARD_NAME" "$line"; done
  FAILS=$(printf '%s\n' "$REPORT" | wc -l | tr -d ' ')
fi
finish "Move the value into src/config/networks.ts, bridge.ts or contracts.ts for each network and read it from there." "no asset id, chain id, address or decimals written outside src/config, tests and docs"
