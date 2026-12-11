#!/usr/bin/env bash
# Guard: the release files written by scripts/release/postbuild.mjs are
# present and consistent (M7):
#   dist/_headers: CSP header equals the index.html meta CSP plus
#     frame-ancestors 'none'; the fixed security headers; hashed assets
#     immutable; index.html, version.json, release-manifest.json no-cache;
#     status.json no-store and readable cross-origin; nothing caches under /*.
#   dist/release-manifest.json: lists every other file with its real sha256,
#     its filesDigest recomputes, and commit and network match version.json.
#   dist/sbom.cdx.json: CycloneDX with components, hash recorded in the manifest.
#   dist/<tab>.html and dist/og/<tab>.png: one each per share tab of the network
#     in version.json and no other (DECISIONS 285); each page is dist/index.html
#     with only its own head values, byte for byte (DECISIONS 289).
GUARD_NAME=release-files
. "$(dirname "$0")/lib.sh"
require_dist
exec node --no-warnings --experimental-strip-types "$(dirname "$0")/release-files.mts" "$ROOT"
