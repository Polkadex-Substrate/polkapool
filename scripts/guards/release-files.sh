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
#   dist/<page>.html: one per share address of the network (version.json), each
#     dist/index.html with only its link-preview tags changed, no-cache, and its
#     image in dist/previews (issue #187, src/config/pages.ts).
GUARD_NAME=release-files
. "$(dirname "$0")/lib.sh"
require_dist
exec node --no-warnings --experimental-strip-types "$(dirname "$0")/release-files.mts" "$ROOT"
