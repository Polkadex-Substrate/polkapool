# Decisions and deviations from the LLD (M1)

Reference: LLD "PDEX Swap and Bridge" revision 2, 2026-10-28, and the PRD of
the same date. Each entry says what differs, why, and what follows from it.

## Inputs

1. **Testnet values.** The testnet swap note itself was not available to this
   build; every value was taken from the LLD and the facts file, which quote
   it (genesis, RPC, spec 393, PDEX 12 decimals and 1 PDEX minimum, tUSDT
   777001 with 6 decimals and minimum 1, share token 256008, pool account).
   The reference tests reproduce the note's two swaps (10 PDEX gives 1,786,584
   tUSDT base units; 5 PDEX costs 896,659) and the state_call hex exactly, so
   any transcription error would have shown.
2. **The 393 metadata snapshot already existed.** The explorer's
   `test/fixtures/metadata-392.json` is in fact testnet spec 393 (fetched
   2026-10-27, genesis matches). It is committed here as
   `test/fixtures/metadata-393.json`. It answers **U1**: `Ismp` (68),
   `IsmpGrandpa` (69), `HyperFungibleToken` (72) and `IsmpParams` (73) are in
   393; `Hyperbridge` (70) and `TokenGateway` (71) are not. The S2 script
   refreshes the file. The explorer's file name is misleading; that repo was
   not changed.
3. **One error not in LLD Appendix A.** `hyperFungibleToken.ErcDecimalsBelowLocal`
   exists in 393; it is mapped to "Moving USDT is not set up on this network".

## Maths

4. `swapOverflowLimit` and `exactOutOverflowLimit` take both reserves (the
   LLD signatures take one) so every checked step of the pallet formula is
   bounded, not only the numerator. Boundary tests prove the limits exact.
5. LLD E5 computes the smallest quote as ceil(1e12 / 0.995) = 1,005,025,125,629.
   Because the minimum received itself rounds up, the exact smallest quote is
   1,005,025,125,628. The app uses the exact inverse and a binary search over
   the pallet formula; the smallest spend is 180,721 either way.
6. The pallet's `checked_add(1)` in `get_amount_in` cannot overflow (the
   numerator fits u128 and the denominator is at least 997), so it is not a
   separate branch. The pallet's `amount1_optimal <= amount1_desired` check is
   kept but is unreachable; it carries a coverage-ignore with the proof.

## Lifecycle, status, quotes

7. The transaction machine implements the full LLD 3.9 table (including
   `rejected`, `invalid`, `unconfirmed`). `FinalityTimeout` before inclusion
   is ignored: the explicit mortal era decides "dropped".
8. `mayStart` honours the `off` list in `normal` mode too (the LLD text only
   mentions it for `maintenance`). Stricter, fails closed.
9. Status signature checking is implemented (sr25519 and ed25519 through
   `@polkadot/util-crypto`), not stubbed. Fetching, caching and the signing
   script are M7. **Consequence:** testnet status keys are `null`, so new
   operations stay off until M7 issues testnet keys. M2 needs either testnet
   keys early or a testnet-only bypass flag. Decision 29 adds the bypass, in
   development builds only.
10. Cross-check and deviation guard: the pure rules are in `src/core/quotes`;
    the validator-endpoint wiring is M2.

## Config and build

11. `bridge` is `null` on testnet as well in M1 (the LLD lists Sepolia values);
    Move is off, and the contract allowlist is empty, so no Ethereum address is
    in this release. M5 adds them with the EIP-55 guard.
12. `pool.account` added to the network config (the testnet pool account).
13. The CSP has no `worker-src blob:` unless the `hbSdkWorker` flag is on.
14. No `og:image` yet (no card image exists); static title and description
    tags only. M7 adds the card.
15. System font stack instead of self-hosted Inter in M1.
16. TanStack Query is not installed yet: nothing in M1 holds server state.
    Added in M2 at 5.101.4 exact.
17. `chain/liteRead.ts` (spike S1) is not built; the hand-written SCALE
    encoders and decoders it needs are in `src/core/encoding` and tested.
18. Source imports use explicit `.ts` extensions and `erasableSyntaxOnly`, so
    Node 22.6+ can run config and core directly with `--experimental-strip-types`.
    The `mainnet-nulls` guard and the live quote check rely on this; engines
    is `>=22.6.0 <23`.

## Dependencies

19. The npm cache in the build sandbox was empty, but the registry answered,
    so every package was installed from registry.npmjs.org and pinned exactly.
    Nothing was stubbed and no package is missing.
20. `lockfile-lint` and `osv-scanner` are not used; `lockfile-audit.mjs`
    implements the registry, https, sha512 and override-coverage checks.
    A vulnerability scan joins CI in M7.
21. `@vitest/coverage-v8` 3.2.4 (dev only) enforces 100% coverage of
    `src/core`. It pulls a deprecated `glob` 10.5.0, dev only, not shipped.
22. Overrides pin every loose spec in the resolved tree that names an
    installed package (13 entries). Loose optional peers of packages we do not
    install (sass, jsdom and similar) are counted, not pinned.

## Copy

23. Two Appendix A lines were reworded to pass the banned-words list:
    "Your wallet signed for a different network version." became "Your wallet
    approved this for a different network version." and "The price is moving
    too fast to swap safely." became "...too fast to swap now."
24. The banned list includes inflections the glossary implies (signed,
    signing, signatures, finalised, keepalive) and bans "block" and "blocks"
    in copy outright (the glossary bans them "as time"). A line may use a
    banned word only with a `// banned-ok:` comment naming the PRD line that
    makes it true; one Help line uses it for "bridge contract".

## Reuse

25. `src/chain/txExtensions.ts` is the explorer module verbatim plus type
    annotations and one `void` for an unused binding. The explorer's three
    test files run here unchanged through a small node:test-to-Vitest shim,
    except one line (Vitest has no `import.meta.resolve`) and the explorer's
    server/script wiring block, replaced by `test/chain/client.test.ts`.
26. The explorer's wallet session is ported now (storage keys renamed), ahead
    of M4, because it is small and tested.

## Reproducibility

27. Two builds of the same tree are byte-identical on the build machine
    (`scripts/release/repro-check.sh`). `version.json` carries no timestamp;
    the commit id is embedded, so each commit has its own stable output.
    Identity across different machines (the PRD's two-person CID check) is
    not verified yet; that is M7.

## Open

28. Licence: `package.json` says UNLICENSED; the licence is a decision for
    the owners before the repository goes public.

## M1 review fixes

29. **Development-only status bypass.** Testnet status keys do not exist until
    M7, so `statusGate` (`src/chain/statusGate.ts`) wraps `mayStart` with one
    exception: `import.meta.env.DEV && network.isTestnet && reason === 'noKeys'`.
    Every other case (a bad signature, expiry, rollback, wrong network, an
    unreachable file, mainnet, a verified halt) stays closed. `vite build` sets
    `DEV` to false, so the branch and its marker string
    `POLKADEX_SWAP_DEV_STATUS_BYPASS` are removed from production output.
    `scripts/guards/no-dev-bypass.sh` greps `dist/` for the marker and also
    requires the gate's id (`status-gate-v1`, rendered on the Status page) to be
    present, so a build that lost the whole gate cannot pass by accident. The
    guard is proved failing on broken trees and on a real development-mode
    build (`test/guards/guards.test.ts`). A shell that exports
    `NODE_ENV=development` while running `vite build` would compile the bypass
    in; the guard fails that build.
30. **Provider dialling.** With the library's auto-connect off, `new
    WsProvider(url, 0)` never dials and its `isReady` promise never settles or
    rejects. `openProvider` calls `connect()`, then waits for open, a socket
    error or close, or a timeout, and disconnects the provider on failure. A
    timeout is reported as the `timeout` attempt so failover moves on. Tested
    against real local sockets (`test/chain/provider.test.ts`).
31. **Retraction resets inclusion.** A `Retracted` pool status clears the
    "included" flag in `submit`, so the mortal-era check can still end a
    transaction that was included, retracted and never re-included.
32. **Invalid settings block the app.** When `validateNetwork` fails, `App`
    renders only a blocking screen (no router, so no swap or pool route), not
    a banner over a working app. The shipped mainnet config fails validation
    while its values are null, so a mainnet build shows this screen.
33. **CI.** `.github/workflows/ci.yml` runs `npm ci`, `npm run check`, the
    reproducibility check, and no secrets. Actions are pinned by major
    version; pinning by commit SHA is required before the repository is public.
34. `@polkadot/keyring` moved to dev dependencies: only tests import it (it
    stays in the production tree through `@polkadot/api`).
