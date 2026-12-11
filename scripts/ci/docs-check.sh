#!/usr/bin/env bash
# The checks a documentation-only pull request still needs (CI job "docs",
# chosen by scripts/ci/docs-only.sh): the guards that scan docs, the secret scan
# of the source tree, and the tests that read docs. Everything else (types,
# build, coverage, reproducibility, browser suite) cannot change when only
# Markdown under docs/ or README.md changes. A test outside test/guards that
# reads a doc must be listed here (test/guards/ciDocsOnly.test.ts checks it).
cd "$(dirname "$0")/../.." || exit 1
check=0
bash scripts/guards/dashes.sh || check=1
bash scripts/guards/internal-names.sh || check=1
bash scripts/guards/banned-words.sh || check=1
bash scripts/guards/ignore-hints.sh || check=1
bash scripts/guards/tracked-paths.sh || check=1
bash scripts/guards/keyed-url.sh || check=1
NO_SECRETS_SOURCE_ONLY=1 bash scripts/guards/no-secrets.sh || check=1
# hostileEnv runs the deploy and publish scripts in a hostile environment; it
# reads no doc and needs minutes, so the full check keeps it.
npx --no-install vitest run test/guards test/unit/roundtripCore.test.ts test/unit/releaseFiles.test.ts --exclude test/guards/hostileEnv.test.ts || check=1
exit "$check"
