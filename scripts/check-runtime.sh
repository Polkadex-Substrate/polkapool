#!/usr/bin/env bash
# Run through bash before npm: even a broken Node installation can be diagnosed.
# Read-only: do not install packages, change PATH, or repair system libraries.
set -eu

if ! runtime_node=$(command -v node); then
  printf '%s\n' 'Node was not found on PATH. Select a working Node 22 installation, then retry.' >&2
  exit 1
fi
printf 'Node executable: %s\n' "$runtime_node"
if ! runtime_version=$("$runtime_node" --version); then
  printf '%s\n' 'Node could not start:' "$runtime_version" \
    'Select a working Node 22 installation or repair this installation before running npm.' \
    'A missing Homebrew library is a runtime installation problem, not an app connection problem.' >&2
  exit 1
fi
printf 'Node version: %s\n' "$runtime_version"
if [[ ! "$runtime_version" =~ ^v22\.([0-9]+)\.([0-9]+)$ ]] || (( 10#${BASH_REMATCH[1]} < 10 )); then
  printf '%s\n' 'Node 22.10 or newer within Node 22 is required. Select that runtime on PATH and retry.' >&2
  exit 1
fi
if ! runtime_npm=$(command -v npm); then
  printf '%s\n' 'npm was not found on PATH. Use the npm shipped with the selected Node 22 installation.' >&2
  exit 1
fi
printf 'npm executable: %s\n' "$runtime_npm"
if ! runtime_npm_version=$("$runtime_npm" --version); then
  printf '%s\n' 'npm could not start:' "$runtime_npm_version" \
    'Repair or select a working npm installation before installing app dependencies.' >&2
  exit 1
fi
printf 'npm version: %s\n' "$runtime_npm_version"
if [[ ! "$runtime_npm_version" =~ ^10\.9\.[0-9]+$ ]]; then
  printf '%s\n' 'npm 10.9.x is required. With Node working, run npm install -g npm@10.9, then retry.' >&2
  exit 1
fi
printf '%s\n' 'Runtime ready. Run npm ci --ignore-scripts, then npm run check or npm run dev from the app checkout.'
