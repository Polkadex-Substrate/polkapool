# Pending decisions from the release lows sprint (s5c)

Numbered when merged into docs/DECISIONS.md (next gap-free numbers).

- **s5c-1. A build is stamped with the commit it came from, or it is stamped
  dirty.** build.sh and ipfs-pack.sh refuse a working tree with uncommitted
  changes, a tree that is not a git checkout, and (ipfs-pack) a dist whose
  commit is not HEAD. ALLOW_DIRTY=1 is the escape hatch for a throwaway build
  and stamps `<sha>-dirty` (or `unknown-dirty`); the app's manifest reader
  accepts that stamp so the About row shows what it is. Why: audit REL-17, a
  version.json or pack record that names a commit the bytes were not built
  from. The Cloudflare path was already protected by deploy step 2; the IPFS
  path relied on a human running git status.

- **s5c-2. A status file whose minCommit is not the live build is refused.**
  status-publish.sh reads the live version.json (it already did, for the
  rules warning) and refuses a body with a minCommit that neither is a prefix
  of nor extends the live commit, unless MIN_COMMIT_MISMATCH_OK=1; an
  unreadable live commit is a WARN. Why: audit REL-18, the app compares the
  commit by prefix, so such a file turns the app off for everyone. Publishing
  it after the new build is live (the normal order) needs no override.

- **s5c-3. REL-21 is not done: scripts/*.mjs stay outside typecheck and
  coverage.** Checking them with `checkJs` under the repository's strict
  settings gives 347 errors (almost all missing parameter types; the rest are
  `die()` not typed as `never`, which breaks the Result narrowing in
  status-sign, status-combine and status-rewrap). Under non-strict settings it
  gives 84. Coverage cannot include cli.mjs while its tests run it as a child
  process. Recommendation: a separate sprint that renames them to .mts
  (erasable syntax is already enforced and the scripts run with
  --experimental-strip-types) and types the helpers once; behaviour tests
  exist and killed the mutations the audit tried.

- **s5c-4. REL-12 stays open for the CEO's Mac.** The action SHAs in ci.yml
  cannot be checked from the sandbox (no GitHub access). Run, on the Mac:
  `git ls-remote https://github.com/actions/checkout 'refs/tags/v7.0.1^{}'`
  (also actions/setup-node v7.1.0 and actions/upload-artifact v7.0.2) and
  compare with the pinned commits; `bash scripts/release/pin-actions.sh`
  rewrites them. The two guard bypasses are closed (flow style, quoted keys,
  composite action files, container image digests; REL-12 part 2).

- **s5c-5. `/* v8 ignore if */` in src/core/pool/plan.ts:133 and
  src/core/amm/liquidity.ts:48 against AGENTS.md rule 4 (REL-23, third bullet)
  is for the money-path reviewer.** Either the two branches get a test that
  reaches them, or rule 4 gets a written exception with the reasoning that
  they are unreachable. Not touched here (src money code is another sprint's).

- **s5c-6. The source-tree secret scan has two markers.** A line carrying
  `secret-scan: test-fixture` (test data) or `secret-scan: format-header` (a
  key file's first line, used once in status.ts) is skipped; scripts/guards
  and test/guards are never scanned because they hold the patterns. The names
  CLOUDFLARE_API_TOKEN and POLKAPOOL_TEST_SIGNER are only checked in dist, as
  they are legitimate in scripts and docs. keyed-url has the same kind of
  marker for tests that feed the config validator a bad URL
  (`keyed-url: fixture`, test/ files only), and its path-key floor is 32
  characters, or 20 when the segment holds a digit, so hyphenated words in
  documentation URLs are not read as keys.
