#!/usr/bin/env bash
# Installs the deploy tool of the GitHub testnet deploy job, and nothing else
# of the project (DECISIONS 271, docs/RELEASE.md section 5b): wrangler and
# the packages it needs, from scripts/release/deploy-tools. bash 3.2 safe.
#
#   bash scripts/release/install-deploy-tools.sh
#
# 1. scripts/release/deploy-tools.mjs --check: the lock there is what the
#    project's package-lock.json gives (same paths, versions, tarballs and
#    integrity); plain Node and the project's own code.
# 2. npm ci --ignore-scripts there: npm checks every tarball against that
#    integrity, and no install script runs.
# 3. node-modules-check.mjs there: the installed tree is exactly that lock.
# 4. The installed wrangler is the version the lock names.
# The deploy job runs this before the step that writes the token file.
set -o pipefail
cd "$(dirname "$0")/../.." || exit 1
die() { echo "FAIL deploy-tools: $1"; exit 1; }
T=scripts/release/deploy-tools
[ -d "$T" ] && [ ! -L "$T" ] || die "$T is missing or a symlink"
[ ! -e "$T/node_modules" ] && [ ! -L "$T/node_modules" ] || die "$T/node_modules already exists; the install starts from nothing (rm -rf $T/node_modules and run again)"
check=0
node --no-warnings --experimental-strip-types scripts/release/deploy-tools.mjs --check || check=$?
[ "$check" -eq 0 ] || die "the deploy tools lock is not what package-lock.json gives (above); nothing was installed"
check=0
(cd "$T" && npm ci --ignore-scripts --no-audit --no-fund) || check=$?
[ "$check" -eq 0 ] || die "npm ci --ignore-scripts failed in $T (above)"
check=0
node scripts/release/lib/node-modules-check.mjs "$T" || check=$?
[ "$check" -eq 0 ] || die "the installed deploy tools are not their lock (above)"
WANT="$(sed -n 's/^    "wrangler": "\([^"]*\)".*/\1/p' "$T/package.json" | head -1)"
HAVE="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$T/node_modules/wrangler/package.json" 2>/dev/null | head -1)"
[ -n "$WANT" ] && [ "$HAVE" = "$WANT" ] || die "the installed wrangler is '${HAVE:-missing}', not '${WANT:-unknown}' from $T/package.json"
[ -f "$T/node_modules/wrangler/bin/wrangler.js" ] || die "$T/node_modules/wrangler/bin/wrangler.js is missing"
echo "OK   deploy-tools: wrangler $HAVE and only what it needs, installed in $T/node_modules"
