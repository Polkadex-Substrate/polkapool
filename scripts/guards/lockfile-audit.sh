#!/usr/bin/env bash
# Guard: dependency pinning and lockfile integrity (LLD 7.3). The checks are
# in lockfile-audit.mjs (JSON is not a job for bash); this wrapper exists so
# every guard runs the same way. CI installs with npm ci --ignore-scripts only.
GUARD_NAME=lockfile-audit
. "$(dirname "$0")/lib.sh"
exec node "$(dirname "$0")/lockfile-audit.mjs" "$ROOT"
