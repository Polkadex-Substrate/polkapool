#!/usr/bin/env bash
# Sourced by build.sh and repro-check.sh (and so by the deploy, which runs
# repro-check). bash 3.2 safe.
#
# `vite build` (mode production) reads .env, .env.local, .env.production and
# .env.production.local from the repository root, and vite.config.ts also
# reads VITE_POLKADEX_RPC_URL from the environment. Any of them changes the
# release bytes (an RPC override narrows the shipped config), while git
# ignores the files, so the tree looks clean and a second person's build of
# the same commit differs (audit REL-3, PRD NFR-4). A release build refuses
# instead and names each one; the variable's value is never printed.
# .env.example and mode-specific files for other modes are not read.

# refuse_vite_env LABEL: prints one FAIL line per problem; returns 1 if any.
refuse_vite_env() {
  local label="$1" found=0 f
  for f in .env .env.local .env.production .env.production.local; do
    if [ -e "$f" ] || [ -L "$f" ]; then
      echo "FAIL $label: $f is present; Vite would read it into the build, so the release would not match a clean clone of this commit. Move it out of the repository (for example mv $f ~/polkapool$f.off) and run again; npm run dev does not need it for testnet."
      found=1
    fi
  done
  if [ -n "${VITE_POLKADEX_RPC_URL:-}" ]; then
    echo "FAIL $label: VITE_POLKADEX_RPC_URL is set in the environment; it would be built into the release. Run unset VITE_POLKADEX_RPC_URL and run again."
    found=1
  fi
  if [ -n "${MAINNET_PREVIEW:-}" ]; then
    echo "FAIL $label: MAINNET_PREVIEW is set; it makes the look-only mainnet preview, which is never a release (docs/RELEASE.md section 11a). Run unset MAINNET_PREVIEW and run again."
    found=1
  fi
  return "$found"
}
