# Decisions and deviations from the LLD (M1, M2)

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
    the validator-endpoint wiring is M2 (done, decision 39).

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
    Superseded in M2 by decision 42 (not added at all).
17. `chain/liteRead.ts` (spike S1) is not built; the hand-written SCALE
    encoders and decoders it needs are in `src/core/encoding` and tested.
18. Source imports use explicit `.ts` extensions and `erasableSyntaxOnly`, so
    Node 22.6+ can run config and core directly with `--experimental-strip-types`.
    The `mainnet-nulls` guard and the live quote check rely on this; engines
    is `>=22.6.0 <23` (raised to `>=22.10.0 <23` by decision 115).

## Dependencies

19. The npm cache in the build sandbox was empty, but the registry answered,
    so every package was installed from registry.npmjs.org and pinned exactly.
    Nothing was stubbed and no package is missing.
20. `lockfile-lint` and `osv-scanner` are not used; `lockfile-audit.mjs`
    implements the registry, https, sha512 and override-coverage checks.
    Decision 74 adds a separate vulnerability scan to CI.
21. `@vitest/coverage-v8` enforces 100% coverage of `src/core`. The original
    3.2.4 version pulled deprecated `glob` 10.5.0 into development tooling;
    decision 74 upgrades the provider and removes that dependency.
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
    `POLKAPOOL_DEV_STATUS_BYPASS` are removed from production output.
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

## M2 (Swap)

35. **Pre-flight order.** LLD 3.6 lists the checks with the status file last
    and quote integrity near the end. The app runs the checks that no amount
    can fix first (settings and the chain self-check, approvals allowed on
    this address, connection, swap capability, status file, pool, price
    protection), then the amount, then wallet and recipient, then the fresh
    quote and **its integrity** (a lying connection is named before anything
    that depends on its figures: otherwise a consistency mismatch hid behind
    "Estimating the network fee"), then balances, fee, the receiving
    wallet's minimum and the single-source cap. Fee feasibility comes before
    the BelowMinimum rule because a fee shortfall blocks every amount (UX
    rule 5.11: name the constraint that actually bound, early).
36. **Fee shortfall names the whole gap.** A wallet holding 0.5 PDEX needs
    0.5 PDEX plus the fee, not the fee. `planFeePayer` (LLD 3.10) takes the
    keep-alive room unclamped (negative below the minimum) so `needPdex` and
    the "Add at least ..." line are right; the LLD text would understate it.
37. **BelowMinimum pre-flight** (`smallestInputForMinReceived`, LLD 6.2 E5) is
    wired for PDEX and for USDT with a minimum above 1. In M2 the recipient is
    always the signer, and an account with no PDEX cannot pay a PDEX fee, so
    with fee-in-USDT off the fee line binds first and the "Spend at least ...;
    a Polkadex wallet must keep at least 1 PDEX" line is reached only in unit
    tests (E5). It becomes visible with FR-S7.
38. **Fee in USDT (FR-S7)** stays behind its flag, off: the planner is built
    and tested, preflight takes its result, the controller passes
    `allowed: false` until spike S3 proves the wallets.
39. **Cross-check wiring.** Independent endpoints (`rpc.crossCheck`) are read
    over a small raw JSON-RPC client with the hand-written SCALE code (no
    metadata needed), at most every 6 s; an endpoint that does not answer,
    or answers for another genesis, is excluded and never counted as
    agreement; a dead socket is replaced on the next round (a stale
    cross-check must not freeze the app in single-source mode, UX rule
    7.2e). The testnet lists none, so it runs in single-source mode, said on
    the Swap form, in the review and on Status. Its cap is null on testnet;
    `requiredNulls` already demands endpoints or a cap before mainnet.
40. **Stored reference backstop** (LLD 3.5a step 3): the last finalized
    reserves are kept per network in local storage; on the first quote of a
    session a deviation from them can only ask for one more look, never
    refuse, so stale storage can never lock a user out.
41. **Pre-sign rule.** The call that goes to the wallet is the one built at
    review time, byte for byte (its minimum received / maximum paid are what
    the user saw); the fresh quote at the current head only decides whether
    it may still go out (refuse, review again, or proceed). The call data is
    compared again at send (`CallChangedError`, for a runtime upgrade at the
    last moment). A deviation warning already shown in the confirmed review
    does not re-open it again (no loop).
42. **No TanStack Query.** The Swap state lives in a plain store
    (`SwapController`) read with `useSyncExternalStore`, so no subscription
    depends on a handler's identity (UX rule 7.2a) and the logic is tested
    without a DOM. One dependency fewer in a funds path. The controller lives
    in the app provider, so a swap in flight survives page changes.
43. **Wallet without a library.** `@polkadot/extension-dapp` was not in the
    offline cache; the connection reads `window.injectedWeb3` directly with
    the LLD 3.11 signatures, which M4 keeps. Absent and empty are the same
    (UX rule 7.1, nothing is written to `window`); accounts are re-encoded to
    prefix 88 by public key and compared by key (UX rule 7.6); Ethereum-type
    and other-network accounts are left out; one account is used
    automatically unless the user disconnected (persistent opt-out).
44. **Test dependencies (dev only).** `@testing-library/react` 16.3.3,
    `@testing-library/dom` 10.4.2, `@testing-library/user-event` 14.6.7 and
    `happy-dom` 21.0.4, exact, with overrides for the loose peers. happy-dom
    21.0.4 is the first release without two high advisories (unsanitised
    import alias, SSRF when parsing untrusted HTML); it was 9 days old at
    install, under the usual two-week rule. It is dev only and renders only
    this app's own markup.
45. **react-router-dom 6.30.4 to 6.30.6** (production): fixes the open
    redirect leading to XSS (GHSA-jjmj-jmhj-qwj2, 6.30.2 to 6.30.5). Two
    advisories remain for every react-router below 7.18 (backslash open
    redirect in `<Link>`, SSR hydration); they do not apply here (hash router,
    fixed internal links, no SSR) but the router choice is open for M7.
46. **Bundle.** M2 is the first build that contains `@polkadot/api` (lazy
    chunks). The no-test-signer guard caught the library Keyring's
    development phrase in the bundle: `@polkadot/api` re-exports `Keyring`
    and a `Promise.all` of dynamic imports cannot be tree-shaken. One
    destructured `await import()` per module removes it. First load is
    329,479 bytes (105,191 gzip) with no polkadot code in it; the budget is
    still for spike S1 to set.
47. **csp-present guard** now allows a `rel="canonical"` link to another
    origin (it loads nothing) and still fails on any foreign script,
    stylesheet or preload, proved failing on both next to a canonical link.
48. **Brand and address** (decided 2026-10-29): Polkadex; mainnet `siteUrl`
    https://swap.polkadex.ee/ drives the canonical link and the link-preview
    tags (`og:site_name` Polkadex). The testnet build keeps
    https://swap-testnet.polkadex.ee/ (LLD A7: a separate origin keeps its
    storage and wallet permissions apart from the real app's).
49. **Status gate unchanged.** Testnet production builds keep new swaps off
    until M7 issues testnet status keys; the manual checklist uses
    `npm run dev`. A shared path gateway shows prices but opens no wallet
    (pre-flight `approvalsOff`).
50. **Activity v1** stores `kind: 'swap'` records with a `pair` field, the
    planned and actual amounts and the fee paid; records still in progress
    are re-checked on the network by hash once per visit (a record left in
    "waiting for your wallet" by a closed tab is checked as sent). The
    explorer link stays hidden while its URL template is null (Q-T13).
51. **Testnet metadata snapshot** refreshed by the maintainer on 2026-10-29
    (block 68,611, still spec 393) is committed on its own; all tests pass
    on it.
52. **Resolved by decision 74:** the earlier Vitest, Tinypool and mocker
    advisories were deferred to M7; the tooling upgrade and CI vulnerability
    scan are now included.

## Rename

53. **Renamed to Polkapool, 2026-10-29 (CEO).** The working name "Polkadex Swap"
    (repository and package `polkadex-swap`) became **Polkapool**, an existing
    Polkadex product name (the explorer footer links "Polkapool AMM"). The
    repository is now `polkapool`; package name, display name, page title and
    link-preview tags, wallet-approval name, console prefix `[polkapool]`,
    exported Activity file name, and the guard markers (`POLKAPOOL_*`) follow.
    The domain stays swap.polkadex.ee (swap-testnet.polkadex.ee for testnet),
    a CEO decision of 2026-10-29. Consequences:
    - Saved browser data moves once: `pdex-swap:*` keys (Activity history,
      stored reference, wallet choice) are copied to `polkapool:*` and the old
      keys deleted on first load (`src/core/storage/migrateKeys.ts`, tested).
      A value already under the new name is never overwritten.
    - The signing domain string of the service status file changed to
      `polkapool-status/v1`. No status file has been signed yet (M7), so
      nothing is invalidated; the M7 signer must use the new string.
    - Wallet extensions remember an approval per app name: testers approve
      "Polkapool" once more, and the old "Polkadex Swap" entry can be removed
      in the extension.
    - Git history keeps the old name; build output is unchanged in behaviour.

## Interface redesign (2026-10-29)

54. **Look and frame.** The CEO's first look at the testnet build read as an
    unstyled page. The interface is redone to the UX v2 standard
    ("compete with centralized exchanges; never look complicated"): Polkadex
    explorer brand tokens (pink #E6007A primary, near-black surfaces), Inter
    self-hosted from `public/fonts` (SIL OFL 1.1, licence file beside it, no
    third-party request, CSP unchanged), dark by default with a light theme
    from `prefers-color-scheme`; every text pair measured AA in both themes
    (values next to the tokens in `src/ui/styles.css`). Top bar with mark,
    segmented navigation, network pill and the wallet; the testnet notice is
    a slim strip that can be hidden for the visit. No money path changed:
    the controller, core and chain layers are untouched.
55. **One amount per field, no mode switch.** The "Spend exactly / Receive
    exactly" radios are gone: typing in "You pay" is exact-in and typing in
    "You receive" is exact-out (the controller's existing `setKind`, then
    `setText`). The other field shows the quote, ungrouped and rounded
    against the user, or stays empty while there is none (never a zero
    standing in for "not known", UX rule 1.5). Max stays an exact-in action.
56. **One primary button, a state machine** (`src/features/swap/view.ts`,
    tested): Get a wallet (none installed), Connect wallet, Enter an amount,
    Insufficient X, Review swap, Price change too high. Prior-step states are
    enabled and perform the step (UX rule 5.8); "Price change too high" still
    opens the review, whose acknowledgement and retyped amount (FR-S3) are
    unchanged.
57. **Tracker step labels keep the glossary.** The redesign brief named the
    steps "Signing, Sending, In a block, Finalized"; sign, block and
    finalized are banned words (PRD section 14), so the steps read "Approve
    in your wallet, Sending to the network, Included, Final confirmation"
    and the main line keeps the lifecycle copy. The explorer link appears
    only where the network config names an extrinsic URL; both configs are
    null today, so the record id is shown with a Copy button instead.


## M3 (Pool)

58. **Pallet source checked, two facts corrected.** The pool arithmetic was
    re-read from pallet-asset-conversion 27.0.0 (docs.rs source, the version
    the runtime pins). (a) A deposit must give MORE than 100 pool shares
    (`ensure!(lp_token_amount > MintMinLiquidity)`), not just more than 0;
    `addLiquidityAmounts` said "more than 0" and is fixed, with tests at
    100 and 101. (b) `ReserveLeftLessThanMinimal` compares what stays in the
    pool with each token's minimum balance (`T::Assets::minimum_balance`),
    not with the 100 locked shares: on testnet the pool keeps at least 1 PDEX
    and 1 base unit of tUSDT. `maxBurnForReserveLeft` is exact (exhaustive
    small-number test), so the sole holder of the testnet pool can withdraw
    942,385,729,964 of 942,809,041,582 shares and is told so before the
    wallet opens. The pallet moves both deposit tokens with
    `Preservation::Preserve`, so a deposit always leaves 1 PDEX and the
    token's minimum in the wallet.
59. **Minimums from what the pallet takes, not from what was typed.** For a
    deposit typed as 10 tUSDT the pallet takes 9.999999 tUSDT (its own
    floor, LLD E7); minimums are `ceil(x (1 - p))` of the amounts the pallet
    takes at the reviewed state. At 0% protection a minimum of the typed
    amount would refuse an unchanged pool. Expected withdrawal amounts are
    the pallet's `floor(burn R / S)`; their minimums round up.
60. **The reviewed call is replayed before the wallet opens**
    (`core/pool/plan.ts poolPresign`). After the fresh read at the head, the
    reviewed arguments are run through the pallet's checks against the new
    pool: they are sent byte for byte only if the pallet would accept them
    and nothing the user reviewed moved by more than `reconfirmIfWorseBps`
    (0.1%): for a deposit both amounts taken and the shares (either way:
    taking less is also a different deal), for a withdrawal each amount
    received (only worse counts). Otherwise the review re-opens with the new
    figures and "The pool price changed. Review again." (or "would no longer
    go through"). The balance check also runs against the reviewed call
    itself, not only the form's recomputed one.
61. **Price integrity applies to the pool too.** The swap's cross-check and
    deviation guard are reused: the pool read's mid price against the
    cross-checked finalized reserves (mismatch or 5% refuses, 2% shows the
    deviation in the review, a new deviation at confirm re-opens it), and
    the single-source label. The per-swap single-source cap is a swap rule
    and is not applied to deposits or withdrawals (it is null on testnet
    anyway); M9 decides whether mainnet wants a pool cap.
62. **Withdrawals never ask the status file** (PRD Appendix A: "you can still
    ... withdraw from the pool"); deposits ask `poolAdd`, the feature the
    status file already names. `AppServices` adds a second gate callback for
    it.
63. **No first deposit, on testnet either.** LLD 3.7 allows a first deposit
    into an empty pool on testnet behind Advanced. The Pool screen refuses
    it on both networks ("The first deposit sets the price, so this app does
    not offer it. See Status."): nothing in M3 needs it, and a wrong first
    price on the shared testnet pool would break every tester's swaps.
64. **Price protection is set per screen.** Pool has its own gear with the
    same presets, cap and default; the swap's setting is not shared. One
    shared store would couple the two controllers for one number.
65. **One read per head, only while the page is on screen.** Reserves, total
    pool shares and the account's shares are read at the same block hash
    (`ChainSession.poolState`); the deposit's other side and every
    withdrawal figure are computed locally, so typing costs no request. The
    Pool controller lives for the connection like the swap's (a change in
    flight survives a page change) but reads on each head only while the
    Pool page is mounted. "You now hold x% of the pool" is read in the block
    that included the deposit, not at whatever head comes next.
66. **Activity records grow two kinds.** `kind` is `swap`, `poolAdd` or
    `poolRemove` (record and leg must agree); pool records carry no `pair`
    and use the amount keys pdex, usdt, pdexMin, usdtMin, shares and their
    `...Actual` forms. Still `v: 1`: an older build that imports a pool
    record drops it as malformed, which it already does for anything it
    cannot read. Results come from `LiquidityAdded` / `LiquidityRemoved` and
    are shown only when the event names this pool (both tokens, in the pool
    id's one order, Native first) and the configured share token; amounts follow the call's
    argument order (PDEX, USDT), which is how the pallet reports them.
67. **Shared pieces extracted, no swap behaviour changed.** The tracker body
    (`ui/TxProgress.tsx`) and the modal keyboard handling
    (`ui/useModalDialog.ts`) are shared by Swap and Pool; `issueText` takes
    any issue with a copy key. The swap screen tests run unchanged.
68. **Not built in M3:** the depth line (FR-P3, Should) and 24 h volume
    (FR-P1, needs an indexer); pool shares are shown as whole base units
    because the share token has no decimals. A wallet already at the
    runtime's consumer limit (16) cannot receive pool shares
    (`assets.UnavailableConsumer`); the app maps that error, and since the
    follow-ups (decision 70) also refuses a first deposit beforehand.
69. **Runtime constants the maths hard-codes are checked at start and on
    every runtime change** (the same self-check as the asset checks, so a
    mismatch blocks swaps and pool actions as a settings problem): the pool
    withdrawal fee is 0, the minimum liquidity is 100, the existential deposit
    is the configured one, and the swap fee is 3 per thousand where the
    runtime exposes it. A constant that cannot be read fails closed.
70. **Consumer limit before the wallet opens.** The balance read returns the
    account's `consumers`; a first pool deposit (no shares held yet) is refused
    when it is at the runtime's limit, with plain copy, and again at confirm
    from a fresh read. The limit is the chain constant when the runtime
    exposes `system.maxConsumers`, else the configured 16 (spec 393 does not
    expose it). Only this action creates a non-sufficient holding: USDT is
    sufficient (self-checked), so swaps and withdrawals are never stopped by it.
71. **A change that settled by hash with no pool event** says "Done. Amounts
    will show in your pool position." instead of showing nothing.
72. **Dark theme only.** At the user's request, the app keeps its dark palette
    regardless of system appearance. The light-theme media query is removed,
    and the HTML color-scheme declaration advertises dark only. This
    supersedes the system-driven light theme in decision 54.
73. **Live connection in the header.** The network badge shows the chain
    connection state with text and a coloured dot on every page. It follows
    the chain session independently of the wallet connection, announces
    changes to assistive technology, and links to Status for details.
74. **Dependency security update, 2026-11-02.** Pin Vite to 6.4.5, Vitest and
    its V8 coverage provider to 4.1.12, and React Router DOM to 7.18.5.
    Vitest 4 removes Tinypool, vite-node, test-exclude, glob and minimatch
    from this dependency tree. Exact Vite and Vitest overrides prevent npm
    from choosing a second tool version through peer dependency resolution.
    React 18 and Node 22 remain supported. Navigation continues to use a
    static hash router; there are no server rendering or RSC features.
    CI now runs `npm run audit`, including development tooling, and fails
    on moderate or higher advisories. This network-dependent scan is separate
    from the deterministic pinning/integrity guard and `npm run check`.
    The exception policy and the fail-closed audit gate are in decision 219.
    Vitest 4 requires preserved coverage comments: the two documented,
    unreachable pallet parity branches use `v8 ignore if -- @preserve`.
    Only those already-excluded branches are ignored; the 100% core coverage
    thresholds and source include pattern remain unchanged.
    References: [Vitest 4 migration](https://v4.vitest.dev/guide/migration.html),
    [coverage comments](https://v4.vitest.dev/guide/coverage), and
    [React Router upgrade](https://github.com/remix-run/react-router/blob/react-router@7.18.5/docs/upgrading/v6.md).
75. **Bridge review fixes, 2026-11-03.** The **Across networks** tab is
    enabled only when the live runtime metadata has the HFT send call and the
    `IsmpParams` `BridgeFees`, `FeeCollector` and `Coprocessor` storages;
    otherwise it is disabled with "Coming with the next network upgrade", and
    the move controller refuses reviews and route checks before any wallet.
    The transfer window is 24 hours (`timeoutSeconds` 86400), shown in the
    review before approval; an expired delivery says so and links to Help.
    Recovery stays manual and is documented in `docs/TESTING-BRIDGE.md`.
    Swap and pool actions check their preconditions at run time instead of
    asserting them, and refuse with a plain notice when one is missing; the
    100% coverage thresholds are unchanged. Continue to swap prefills only
    the spendable part of an arrival. CI reports moderate dependency
    advisories without failing and blocks on high or critical ones, so an
    upstream moderate advisory alone cannot block unrelated work.
## M4 (Wallets)

76. **Several Polkadex extensions at once, grouped.** The picker lists every
    extension in the browser as a group (FR-W1, explorer `wallet-picker.js`);
    connecting one shows its accounts, the connected account is marked, and
    an extension that shares nothing explains how to allow an account, with
    "Refresh accounts" asking every connected extension again. The selection
    is an (address, extension) pair: the same key in two extensions is two
    rows, and the signer always comes from the picked extension. If that
    extension stops sharing the account, the app shows "not shared right now"
    instead of taking the key from the other extension, and a remembered
    account is never silently replaced by another single account (the
    trading-account lesson: apps list accounts they cannot sign with).
77. **Stale answers and cross-tab.** Each extension request carries a
    generation; Disconnect, unmount, or a newer request for the same
    extension make an older answer arrive into nothing. Another tab's
    connect, switch or disconnect arrives as a `storage` event and is
    followed without writing storage back, so tabs never echo each other.
    Disconnect stays a persistent opt-out (explorer `wallet-session.js`).
78. **A new signer is an account change.** Swap, Pool and Move close an open
    review when the signer changes for the same address (the same key picked
    in another extension), not only when the address changes.
79. **Ethereum wallets by EIP-6963.** The Move screen asks wallets to
    announce themselves while it is open and lists them by name; the chosen
    wallet's own provider is used, so MetaMask, Rabby, Talisman and SubWallet
    side by side no longer race over `window.ethereum`. `window.ethereum` is
    used only when nothing announces (older wallets, phone app browsers), as
    one entry. Icons are kept only as `data:` images (the CSP allows no image
    origin). Connecting switches to the configured chain (Sepolia on testnet)
    and adds it when the wallet does not know it (error 4902); a declined
    switch says so. If the wallet moves to another network mid-flow, the open
    review closes and a "Switch to Sepolia" button appears; an account change
    closes the review and adopts the new account; in-flight records keep the
    account that sent them.
80. **WalletConnect (spike S7): not shipped; the flag is refused.** The
    constraints (no hosted modal, no third-party scripts, images or wallet
    lists, the relay as the only extra `connect-src` origin) could not be
    proved in this environment. The official provider is a large new
    dependency tree that the dependency policy requires to be pinned and
    diffed, and recent versions of its core also contact a verification
    service and an events endpoint besides the relay, which would widen
    `connect-src`. Proving otherwise needs a real project id with the
    published domain on its allowlist and a phone wallet. The interface the
    Move screen would use is fixed in `src/wallets/walletconnect.ts`;
    `validateConfig` rejects `features.walletConnect: true`, so no build can
    turn it on by accident, and the CSP carries no relay origin. J7 Buy on a
    phone uses the fallback (open the app in the Ethereum wallet's own
    browser for the move-in leg). To revisit: run S7 on the real origin, then
    replace `walletConnectAvailability` and the validation line together.
81. **Phones (J7).** A phone browser with no Polkadex wallet shows "open this
    page in the browser inside Nova Wallet or SubWallet" with a copy-link
    button, and an Ethereum-only app browser says it has an Ethereum wallet
    only; install advice is kept for computers. Inside Nova's browser the
    accounts injected under the polkadot-js key are labelled Nova Wallet
    (Nova marks itself with `window.walletExtension.isNovaWallet`). On a
    phone with no Ethereum wallet, Move says where to open the page. The
    wallet panel scrolls inside itself and long names wrap, so nothing widens
    the page at 360 px. Not done here: the app-switch notice before each
    WalletConnect approval (needs S7), and a pasted Polkadex address for the
    move-in leg in the split fallback (Move still needs a connected Polkadex
    wallet as the recipient).

## M7 (Release)

82. **M7 review fixes, 2026-11-03.** `npm run check` and the deploy script
    build before anything that reads `dist/`; the guard tests build into a
    temp dir (`DIST_DIR` for postbuild) so a clean clone passes with no
    `dist/`. `wrangler.jsonc` uses `not_found_handling: "none"`: hash routing
    never requests another path, and a missing file must be a 404, not
    `index.html` under an immutable header (`verify-live.sh` checks it). The
    deploy's rollback floor is the live `status.json` (read-only fetch), with
    this machine's history as the fallback. **wrangler 4.153.0 is kept
    although it was published 2026-10-26, under 14 days before this review.**
    It is a dev-time deploy tool only (never in the shipped bundle), and it
    resolves `undici@7.30.1` through miniflare, the version the M7 pin was
    chosen for (the advisory text itself was not re-read in this fix).
    Trade-off: a very new release could carry a regression nobody has seen
    yet, against the undici advisory on an older wrangler. The exposure is
    limited to the release person's Mac, the lockfile pins the tree, and the
    deploy dry run and `verify-live.sh` check the result. Revisit once a
    release at least 14 days old exists that also resolves a fixed `undici`.

## M5 (Routes and move safety)

83. **Sell as one approval (FR-R4).** "Swap first" towards USDT on a move out
    becomes one Polkadex approval of `utility.batch_all([swap exact-in
    PDEX to USDT, keep alive, hyperFungibleToken.send])` when the flag
    `sellAsOneApproval`, the flag `routeSell`, the `utility` and
    `hyperFungibleToken` calls, the release 394 move fee settings and the
    batch adapter are all present; otherwise the staged two-approval path
    runs (every network today: flag off, DECISIONS 104). The move sends the swap's protected
    minimum (rounded up against the user) less the move fee and less the USDT
    wallet minimum, rounded down to what Ethereum holds, so the batch never
    relies on USDT held before. The quote is taken at the swap screen's head
    with its price protection; a quote mismatch, a cross-check mismatch, a
    deviation the swap screen would show, the single-source cap or a price
    change of 5% or more refuses it (the sell has no deviation or "Swap
    anyway" step of its own). At approval the quote and the cross-check are
    read again: a minimum at least as good keeps the reviewed call, a worse
    one asks for a new review. The sell route switch is re-read right before
    the wallet. The outcome is read from the finalized block of the reviewed
    call: `ExtrinsicSuccess` is required, `BatchInterrupted`, `ItemFailed` or
    `ExtrinsicFailed` is a failed sale (nothing sold or moved). The leftover
    is `SwapExecuted.amount_out` minus the `TokenSent` amount minus the move
    fee; if the sent amount differs from the reviewed one, the swap event is
    missing or ambiguous, or the result would be negative, the leftover is
    shown as unknown, never as a number. The record keeps the reviewed figures
    (amount in, minimum, quote, fee); executed figures are always re-read from
    the chain, including after a reload or an import. Known limit (M9
    review): the leftover subtracts the move fee as reviewed, not as charged;
    a governance change of the fee between review and inclusion would skew
    the displayed leftover by the difference. The batch itself is fixed at
    approval, so no amount moved changes; reading the fee at the finalized
    block is left until the 394 fee interface is confirmed (DECISIONS 104). "Move it too" (after
    delivery) and "Swap it back" each start a fresh reviewed transaction.
84. **Advisory caps (FR-B8)** are in `BridgeConfig.advisoryCaps`, per
    direction and token, in Polkadex base units, null for none, validated as
    positive u128. Measured on the Polkadex side: what leaves it (move out,
    sell send) or what arrives on it (move in). Above the cap the move is
    refused before any wallet with "This app limits each move to {cap} during
    launch. The network itself does not set this limit."; the review states
    the limit whenever one applies. The PRD names only a limit, so there is no
    separate warning threshold. Testnet: 10,000 tUSDT both ways (the PRD's
    example), no PDEX cap.
85. **Round down, never refuse, on the way out (FR-B10).** Polkadex to
    Ethereum amounts are rounded down to the token's Ethereum decimals before
    the call is built; the review shows the rounded amount and the typed one.
    An amount that rounds to zero is refused with the smallest amount that
    arrives. Moving in still refuses an amount the receiving side cannot hold
    exactly (the PRD asks for rounding only outbound).
86. **Issuer block list (FR-B10).** `BridgeConfig.blockListCheck` marks the
    tokens whose Ethereum contract has `isBlackListed(address)`; only those
    are asked (`eth_call` at latest). A listed recipient, a listed sender
    (moving in, LLD 3.8) or a listed token contract refuses before any
    approval. For a marked token, a revert or an answer that is not a boolean
    is "not checked" and the move is not offered (LLD 3.8: no guessed pass).
    An unmarked token shows "Not checked" in the review and is allowed; no
    Sepolia test token is marked, because Tether's getter is not assumed on
    it (LLD U13 still asks to confirm the mainnet getter name).
87. **Named routes and the J7 fallback (FR-R1, J7).** The Swap screen shows
    "Buy PDEX with USDT on Ethereum" and "Sell PDEX for USDT on Ethereum"
    beside the network tabs (flags `routeBuy`, `routeSell`), disabled with
    the existing "Coming with the next network upgrade" note while the move
    capability is absent. Each presets the staged journey (a move in flight or
    a saved swap is never replaced) and shows one tracker of its two legs;
    each leg still resumes on its own. Moving in with no Polkadex wallet
    connected accepts a pasted address (prefix 88, checksum) and requires
    "This is my Polkadex address" before the Ethereum wallet opens; a
    connected wallet always wins over a pasted address. Amended after the M9
    review (PRD J2 step 3): on a move out and on the one-approval sell, an
    Ethereum recipient that is not the connected Ethereum wallet (compared
    after normalising the letter case), or any typed recipient while no
    Ethereum wallet is connected, is reviewed as typed. The review labels the
    row "Typed or pasted address, not a connected wallet" with the tick "This
    is my address on {chain}", or "Your connected wallet" with no tick; the
    controller refuses `confirm()` without the tick, reads the tick again
    after the last checks and before the record and the wallet request, and
    the button stays disabled. The tick belongs to one review: a new review, a closed review,
    a changed address, a changed or disconnected Ethereum wallet or a changed
    runtime clears it. The recipient is not restored after a reload, neither
    from the move history (the record keeps it, the form does not) nor from
    the saved journey, and the journey file no longer stores it. EIP-55
    catches a typo only in a mixed-case address, so the tick is the only
    guard for an all-lower-case one. The Polkadex address copy button was
    subsequently added in M18 (141). App-switch notices still need
    WalletConnect (80).

## M6 (Status and pool)

90. **Keep-alive toggle (FR-S4) warns in plain words and cannot hide.** The
    Advanced toggle "Allow my wallet to go below 1 PDEX" was already in swap
    settings (exact-in with PDEX input). It is off by default (`keep_alive`
    true) and is not kept between visits: it lives in the form, and flipping
    the pair resets it. When on, settings and the review say the network can
    remove the wallet if it ends below 1 PDEX and the PDEX left in it can be
    lost. New: typing an exact receive amount (exact-out) hides the toggle, so
    it now also puts `keep_alive` back to true; before, a hidden `false` could
    ride along on an exact-out call. Both extrinsic shapes are tested with the
    flag true and false.
91. **Depth line (FR-P3, supersedes the "not built" part of 68).** The pool
    overview lists the PDEX sale sizes that move the price by 1%, 2% and 5%.
    Closed form from the swap formula: shortfall = 997x / (1000R + 997x), so
    x = bps * 1000 * R / (997 * (10000 - bps)), integer, rounded down
    (`sellSizeForImpactBps`). Tests run each size back through `getAmountOut`
    and `priceImpactBps` and accept the target within 1 bp, because that
    figure rounds up. It is the price change before the 0.3% pool fee, the
    same number the review shows. States: reading, not known yet, none (no
    pool or an empty one), value; no number outside the last. The PRD's
    "1,000 USDT trade" sentence is not used because the sale size, not a
    fixed trade, is what is known without a price feed.
92. **Fee in USDT (FR-S7) is a spike script only.**
    `scripts/spikes/fee-in-usdt-check.mjs` builds the swap, asks for the fee
    in PDEX and in tUSDT (`ChargeAssetTxPayment`, `WithId(777001)`), signs it
    with a dev account taken from `FEE_CHECK_SURI`, and dry-runs it with
    `system_dryRun`. It sends nothing unless `--submit` is given, and never
    after a failed step. The secret is read from the environment only and is
    never printed. `features.feeInUsdt` stays off and no wallet allowlist is
    filled; that needs the wallet round in `docs/TESTING-FEE-USDT.md`. Public
    nodes may refuse `system_dryRun`; the script then fails loudly rather
    than guessing.
93. **Status page completeness (FR-C2).** New rows: pool (exists, reserves,
    fee, or reading, not known yet, none), each transfer direction (open,
    paused, not available on this network, or not known yet, always with the
    reason), the status file (mode, number, expiry, what is switched off, the
    notice) or why it could not be verified, and release notes. Direction
    state comes from, in this order: transfer setup in config, the build's
    flag, the connected runtime, then the status gate. The Ethereum
    contract's own `paused()` and `frozen()` are not read on Status: that
    would add an Ethereum read on every page view, so they are still read at
    review time (`move.paused`). Status therefore says "open" with a note that
    the Ethereum side is checked again at review. The pool read runs while
    Status is open, like on the Pool page. The status file is called "status
    file" in copy because "signed" is on the banned list.
94. **Move message links to Status (FR-B9).** `src/features/bridge/*` belongs
    to another owner, so the link is rendered by the Swap screen beside the
    Move screen, not inside it. It shows when the chosen direction is closed
    (`allowsRoute` false) or the Move screen reports `move.paused`, which
    also covers the Ethereum contract's own pause. A local swap never shows it.
95. **Help answers (FR-C1).** Which wallets work, how long things take, how to
    get USDT back to Ethereum, and why a sell can leave USDT behind. Each
    says what is not available on the testnet yet (moving to Ethereum waits
    for the next network upgrade; WalletConnect is not available). Times are
    stated loosely ("usually within a minute or two") because no measured
    figures are committed yet; the 24 hour delivery window is the configured
    value.
96. **"Is this the real app?" panel (FR-C4) and release links.** Help shows
    the official address (`siteUrl`), this copy's release fingerprint
    (`filesDigest`, the same read as Status, shared in `useReleaseView`) and
    where releases are published. New config `release.notesUrl` and
    `release.publishUrl`, null placeholders on both networks, shown as "Not
    published yet"; when set they must be `https://` (validated) and open with
    `noopener noreferrer`. No content address is shown: none exists until the
    app is published that way.

## M8 (Quality gates)

97. **Browser tests: Playwright against a production build, chain faked in
    memory.** `@playwright/test` 1.64.1 and `@axe-core/playwright` 4.14.0 are
    exact devDependencies (`playwright-core` pinned by override, which the
    lockfile guard requires); both were published more than 14 days before
    this change. `npm run test:e2e` is separate from `npm test` and from
    `npm run check`: vitest only includes `test/**` and coverage measures
    `src/` and the release library, so e2e code is neither run nor counted
    there; CI runs it as its own `e2e` job (installs Chromium). The app under
    test is the real vite build plus postbuild of the current tree, served by
    `vite preview`, with ONE difference: three throwaway status public keys
    patched into a temp copy of `src/config/statusKeys.ts`. Without that the
    signed-status drills are impossible (empty keys keep new swaps off
    whatever the file says). The repository's slots stay empty, the private
    halves live in the test run's memory only, and a test proves both. The
    chain is `page.routeWebSocket` plus a JSON-RPC responder on the committed
    spec 393 metadata. **Not executed where this was written: there was no
    Chromium and none was downloaded.** The evidence is the typecheck, the
    26 listed tests (`playwright test --list`), and `test/e2eSupport/`, which
    proves the pieces without a browser: the fake chain brings the real
    `connectPolkadex` up on spec 393 and a wrong genesis is refused, every
    status scenario is accepted or refused by the app's own verifier for the
    intended reason, the variant build is production-shaped, vite preview
    serves it. Expect the first real run to need small fixes (selectors, a
    console warning treated as an error, an axe or 320 px finding on a
    screen); those are findings, not noise. The suite asserts console
    `error` messages only, not warnings from the Polkadot library.
98. **SBOM: `npm sbom`, normalised, in dist and hashed in the manifest.**
    `scripts/release/lib/sbom.ts` runs `npm sbom --sbom-format cyclonedx
    --package-lock-only` (reads only `package-lock.json`: offline, no
    install, no new dependency) and removes what varies per run or machine
    (random `serialNumber`, timestamp, the npm version, the checkout folder
    name used as the root name), then sorts, so two builds of one commit are
    byte-identical and the file can live in `dist/` under the manifest.
    `release-manifest.json` gains `sbom: { path, sha256 }` (the hash is also
    in `files`); the `release-files` guard requires the file, CycloneDX with
    components, and a matching hash. It covers the whole lockfile, build tools
    included, because `npm sbom --omit dev` was found to drop direct runtime
    dependencies (react, @polkadot/util) on this tree; dev-only components
    carry `cdx:npm:package:development=true`. The shape of npm's output is
    npm 10's; another npm major could change it, in which case
    `normalizeSbom` refuses rather than guessing.
99. **Workflow actions: a pin script for a Mac and a guard that warns first.**
    `scripts/release/pin-actions.sh` rewrites `uses: owner/repo@tag` to the
    commit SHA with the tag as a trailing comment using `git ls-remote`
    (peeled tag for annotated tags), all-or-nothing, `--dry-run` first. It was
    tested only against a stub `git`; the real network step was not run (the
    build sandbox cannot reach GitHub). `docker://` references are not
    rewritten (pin by hand with a digest). Guard `actions-pinned` is in
    `run-all.sh` at warning level (`WARN` lines, `::warning` annotations in
    CI, exit 0) because failing now would fail the repository on something
    only a Mac can fix; the switch to failing is one line
    (`ACTIONS_PINNED_MODE="fail"` in `scripts/guards/actions-pinned.conf`),
    documented in the conf and in RELEASE.md, to be made in the commit that
    pins. Both guard modes are proved on planted workflows.
100. **IPFS pack: pinned devDependency, CID recorded beside the CAR.**
    `ipfs-car` 3.1.0 is an exact devDependency (not `npx`, which would run an
    unlocked tree at release time; +69 locked packages, dev only, audit
    clean). `scripts/release/ipfs-pack.sh` packs `dist/` twice offline and
    refuses on different CARs, on a CAR whose root is not the printed CID, or
    on a tool version that is not the pinned one. The same files give the same
    CID wherever the folder lives. The CID is recorded in
    `.release/polkapool-<network>-<commit>.pack.json` (with `filesDigest`,
    `sbomSha256`, `carSha256`), not in `release-manifest.json`: the CID covers
    the manifest, so the manifest cannot contain it. RELEASE.md section 10 now
    has the two-pinner steps and says DNSLink needs its own hostname (a
    Workers Custom Domain name cannot also be a DNSLink name); nothing in the
    build assumes DNSLink.
101. **First-load budget set from a measurement.** Measured on the M7 release
    build: 557,194 bytes raw (165,540 gzip) for the files `index.html` names.
    Budgets are measured + 10%, rounded up: 612,914 raw, 182,094 gzip, both
    enforced (the gzip one is new; transfer size is what a phone pays).
    DECISIONS 46 recorded 329,479 bytes at M2; the first chunk has grown about
    70% since (not investigated here). `ApiPromise` is still only in lazy
    chunks, so the code split holds; the hand-written first-price read path
    (LLD `liteRead.ts`, DECISIONS 17) is still not built. The budget guards
    against growth from today and does not claim the NFR-16 aim is met. Any
    later feature merge that grows the first load past the budget fails the
    guard on purpose: raise it in `bundle-budget.conf` with the reason here.
    Lighthouse is a documented hand procedure (`docs/QUALITY.md`), not a
    dependency: its tree is large and the number that matters comes from a
    real phone.
102. **Private design documents were corrected, not copied here.** The LLD
    section 3.14 named a status host on IPFS and DNSLink that was never built;
    it now names the file the app actually reads (same Worker origin, then
    the app's own hostname for a backup copy). Runbooks RB-1 to RB-9 and a
    list of proposed PRD amendments were written outside this repository, for
    the Cloudflare Workers hosting that exists. The deviations listed there
    (dark theme only, 24 h transfer timeout, Workers instead of IPFS plus
    DNSLink, network fixed per origin, no network chooser in Settings) are
    proposals until the product owner accepts them; the PRD itself is not
    edited.
103. **What the quality gates still do not prove.** No browser has run the e2e
    suite yet (97). Nothing here exercised a real wallet, a live chain or a
    phone; Lighthouse has not been run on a mid-range Android phone; the SBOM
    and the CID have not been reproduced on a second machine; the real
    `pin-actions.sh` network step has not run. Each is a hand step with a
    procedure in RELEASE.md or QUALITY.md; none should be reported as done
    before its record exists.

## M9 review fixes

104. **The one-approval sell is off by default on every network.** BASE
    `sellAsOneApproval` was true, so mainnet inherited it and the batch would
    have gone live the day `routeSell` was turned on, without a decision of
    its own. It now defaults to false. The sell's "Arrives at least" assumes
    the release 394 `BridgeFees` is a flat fee in the moved token taken from
    the sender on top of `amount`; the vendored spec 393 pallet charges no
    token fee, so no file here proves it. A network turns the flag on only
    after its 394 run has read where the fee is taken from and replaced the
    hand-written `TokenSent` fixture with one decoded from the 394 metadata
    (`docs/TESTING-BRIDGE.md`, Deployment requirements). That metadata does
    not exist yet, so the decoded fixture is still to do.
105. **The SBOM is written by one pinned npm line.** `npm sbom` output (its
    `specVersion` and field set) follows the npm release, not the lockfile,
    and the SBOM is in `dist/`, hashed in the manifest and inside the CAR, so
    a Mac on npm 11 and CI on npm 10.9 would get different `filesDigest` and
    CID for the same commit (M9 review). Chosen: pin, rather than writing a
    generator of our own from `package-lock.json`, because the bill stays
    npm's own format and nothing new has to be audited. `package.json`
    `engines.npm` is `>=10.9.0 <10.10.0` (the line Node 22 ships, and what CI
    gets from setup-node 22); `generateSbom` reads `npm --version` first and
    refuses any other major.minor with the fix in the message, so
    `npm run build` stops instead of producing a release that cannot be
    reproduced elsewhere. It is the second gate: `.npmrc` has `engine-strict`,
    so `npm ci` stops first with `EBADENGINE`, and the fix is the same
    command, `npm install -g npm@10.9` (M10, decision 115). Patch releases within the line are accepted; if one
    ever changes the bytes, the second-person CID comparison in RELEASE.md
    section 10 shows it. The manifest's `sbom` object and the pack record
    carry the line as `generator` / `sbomGenerator` ("npm 10.9"), not the
    full version, so a patch difference does not change the manifest bytes.
    Moving to a new npm line is a deliberate change to `engines.npm` in its
    own commit.
106. **A route's switch covers every leg of the route.** Before the M9
    review, switching off `routeBuy` alone (flag or status file) left the Buy
    button enabled and the move-in leg running under `moveIn`; only the later
    "Swap it" leg was refused, so the switch did not do what Status said.
    Now, while a guided route is open, `prepare()` and both last checks before
    the wallet also require that route's switch (`routeBuy` for in,
    `routeSell` for out), for staged legs as well as the one-approval sell;
    each route button is disabled when its switch is off, with a link to
    Status beside the route buttons. The plain Move tab follows only the move
    switch (`moveIn`/`moveOut`), and so does its Status link; a route adds
    its own switch on top. Funds were never at risk (the move-in lands in the
    user's own wallet); this is about the switch meaning what it says.
107. **First-load budget re-measured after M9.** The M9 merge (routes, the
    status and pool screens, the quality gates) added about 29 KB to the
    first load, leaving 4.3% headroom under the M7 budget, so the next copy
    change would have tripped the guard (M9 review). Re-measured on the M9
    build with the review fixes: 588155 bytes raw, 173820 gzip (the fixes
    added about 1.6 KB, mostly copy). New budget, by the conf's rule of
    measured + 10% rounded up: 646971 raw, 191202 gzip. This is growth being
    recorded, not a claim that NFR-16 is met (see 101); the first chunk is
    still the place to look when it is next raised.

108. **The network indicator's spoken name starts with its visible text.** The
    first real-browser run (axe, WCAG 2.5.3 Label in Name) refused a link whose
    accessible name began with the network label while the screen showed the
    badge and the state word. The name is now "{badge} {state}. {network}. View
    connection details.", so what a sighted person reads is the opening of what
    a screen reader says, and the detail stays. The Status page keeps its live
    region, now on a span inside the value, because a role on a dd is invalid
    inside a dl. The e2e fake chain also answers state_queryStorageAt, which the
    client uses for plain and batched storage reads, from the same empty
    storage as its storage subscription.

## M10 (browser flows)

109. **The flows run on a stateful fake chain, kept apart from the start-up
    fake.** `e2e/support/fakeNode.ts` holds one ledger (PDEX, tUSDT 777001,
    the PDEX/tUSDT pool and share token 256008, accounts) and serves every
    read from it: `state_getStorage`, `state_queryStorageAt` and
    `state_subscribeStorage` at any block (each block keeps its own state),
    the AssetConversion runtime API (`get_reserves`, both quotes) and
    `TransactionPaymentApi_query_info` through `state_call`, heads, blocks
    and nonces. Values are encoded with the committed spec 393 metadata, so
    the real `@polkadot/api` decodes them. A signed extrinsic is decoded, its
    signature checked against a payload rebuilt from the extrinsic's own bytes
    (not with the library class the wallet used), its era and nonce checked,
    the fee taken, the call applied, and the block carries the pallet's events
    (`SwapExecuted`, `LiquidityAdded`, `LiquidityRemoved`,
    `TransactionFeePaid`, `ExtrinsicSuccess` or `ExtrinsicFailed` with the
    module or token error); the watcher gets ready, inBlock, finalized. A
    method it does not know is an error and is recorded (`unknownCalls`), and
    the tests insist on none. The start-up fake (`fakeChain.ts`) is unchanged
    and still serves `app.spec.ts` and `chaos.spec.ts`; the flows plug in
    through `ChainControl.attach`. A price move between the quote and
    inclusion is `armFrontRun`: the next block with a transaction first
    applies a large swap by a fixed other account.
110. **The fake's pool maths is a separate reference implementation.**
    `e2e/support/amm.ts` is written from pallet-asset-conversion 27.0.0
    (`get_amount_out`, `get_amount_in`, `quote`, `do_add_liquidity`,
    `do_remove_liquidity`, LPFee 3 per mille, no withdrawal fee,
    MintMinLiquidity 100), not imported from `src/core/amm`: a fake built on
    the app's own maths would agree with any mistake in it, and the app's
    "runtime quote equals the local recompute" check could never fail against
    it. The two are compared on 3000 random cases (they agree to the base
    unit, errors included), and the pallet checks the app does not model
    (deposit minimums, the first deposit, reserve left) are tested on their
    own. The network fee in the fake is one fixed amount (`FEE`) for every
    extrinsic, and `query_info` answers the same, so the expected balances
    are exact; a live chain's fee varies with weight and length.
111. **The e2e wallet's key stays in the test process.** `e2e/support/
    wallet.ts` injects one extension under the `polkadot-js` key with one
    account (`page.addInitScript`); its signer calls a function exposed by
    the test (`page.exposeFunction`), which signs in Node with a key derived
    from the public development phrase and a junction that carries the
    `POLKAPOOL_TEST_SIGNER` marker. The page never holds the key and no build
    contains it. Guard `no-test-signer` already fails on that marker in
    `src/` or `dist/`, so it was not changed (another change to the guards is
    in flight); `test/e2eSupport/walletLeak.test.ts` proves it on a real
    production build with the e2e signer planted in `src/main.tsx` (FAIL,
    naming the bundle file and the marker), passes the same build without the
    plant, and checks that nothing in `src/` imports from `e2e/` or `test/`,
    the only road into a build. The key is worthless by construction (anyone
    can derive it from the development phrase); what must not ship is the
    signer.
112. **The e2e status host signs its file once per test.** The M9 fixture
    signed a fresh file on every request. The app reads the status file
    again right before every wallet request, and a file with the same
    sequence number but a new body is refused as a rollback, so every flow
    would have stopped at its first confirmation with "paused". The host now
    signs with `StatusControl.signedAtS`, fixed when the test starts, as a
    real host serves one signed file until it is re-signed.
    `test/e2eSupport/statusHost.test.ts` shows both behaviours on the app's
    own status client. Found by the DOM rehearsal (113), not by a browser.
113. **A DOM rehearsal of the flows runs in the normal test suite.**
    `test/e2eSupport/flowsDom.test.tsx` mounts the real app (routes,
    controllers, chain session, `@polkadot/api`) in happy-dom against the
    fake node, with the wallet injected exactly as the init script injects
    it, and walks the spec's steps with the same accessible names and
    expectations: connect, swap exact in, Activity, swap exact out, the
    price-protection failure, add and remove liquidity, Max with the 1 PDEX
    minimum. It also fails on any `console.error` and any unknown RPC call,
    as the start-up spec does in a browser. `fakeNode.test.ts` drives the
    app's chain session and the real api with signed extrinsics from the
    e2e wallet (both swaps, both pool calls, the min-out and max-in
    failures, NotExpendable, a bad signature and a stale nonce refused, a
    storage subscription following a balance). Neither replaces the browser:
    layout, axe, real focus and real event timing are only in the spec.
114. **What is still not verified.** No browser has run `e2e/flows.spec.ts`
    (11 tests: connect, swap exact in with Activity, exact out, price
    protection, Max and the minimum, add, remove, and Swap and Pool with a
    connected wallet at 320x700 and 768x1024 under the reflow and axe
    checks); they type-check and list (37 in all), and their steps pass in
    the DOM rehearsal. Expect the first run to find something in the new
    layout and axe checks (the review sheet and the pool forms were never
    under axe before); those are findings. Simplifications of the fake that
    a live chain does not share: a fixed fee, a front-run that is an
    unsigned extrinsic placed by the fake, nonces ahead of the account
    refused rather than queued, no forks or retractions, one node. The
    wallet approves without a prompt, so cancelling in the wallet is still
    covered only by the vitest screens.

115. **The toolchain floor is Node 22.10 and npm 10.9, and `npm ci` is the
    first gate (M9 review L7, L8).** Node 22.6 to 22.9 ship npm 10.8, which
    decision 105 refuses, so `engines.node` was allowing a Node that its own
    `engines.npm` rejected. It is now `>=22.10.0 <23` (the first Node 22 with
    npm 10.9; raised to `>=22.12.0 <23` by decision 255), and every statement
    of the floor follows it: README, RELEASE.md,
    the testing notes, and the CI `setup-node` steps, which now carry the same
    range string instead of a bare `22` (a test compares them with
    `package.json`). The docs also said "`npm run build` stops" on a wrong
    npm; with `engine-strict=true` in `.npmrc` it is `npm ci` that stops first
    with `EBADENGINE`, and the build is the second gate. README, RELEASE.md and
    decision 105 now say that, with the one fix, `npm install -g npm@10.9`.
    Left to the e2e work: L9 to L11 of that review concern
    `test/e2eSupport/fakeChain.ts`, the connection link's spoken name and the
    e2e regex, none of which is on this base (the e2e fix round is on another
    branch) and all of which sit in files that other work owns.
116. **verify-live says what curl said, and checks the name resolves first
    (M10).** On the release person's Mac every check printed only "could not
    fetch" or "answered 000" while the site was served correctly from
    elsewhere, because curl's error was sent to `/dev/null`. Now every failed
    request prints curl's own error line, its exit code and the HTTP status
    (`000` means no response at all), and a served file that differs says so
    separately. Before any check the script prints the addresses the host
    resolves to on that machine and the curl in use. It asks `dig`, then
    macOS `dscacheutil`, then `getent`, and takes the first that answers
    (not only the first that exists: `dig` queries DNS directly and can fail
    where the system resolver, which follows VPN and split DNS, works). If none
    returns an address it stops with that one reason and fetches nothing,
    instead of six misleading failures; but not when `https_proxy`,
    `HTTPS_PROXY`, `all_proxy` or `ALL_PROXY` is set, because curl then lets the
    proxy resolve the name (only the variable's name is printed, its value can
    hold a password). With no resolver tool at all it says so and carries on. The pause between the six `version.json` tries is
    `VERIFY_LIVE_RETRY_SLEEP` (default 10 s) so the tests run in no time.
    Tested with a fake `curl` and fake resolvers on `PATH`
    (`test/guards/verifyLive.test.ts`), including the `dscacheutil` output
    format (`ip_address:` and `ipv6_address:` lines) and curl's LibreSSL error
    text; nothing touches the network.
117. **Ethereum wallet and bridge code left the Swap first load (FR-W2, gap
    audit).** The new `swap-first-load` guard read the real build and found
    all of it, the EIP-6963 discovery, the Ethereum JSON-RPC reader, the Move
    controller and the Move screen, in the one entry chunk: the requirement
    "loaded only on Move and route screens" had never been true. Now
    `src/features/bridge/loaders.ts` holds the only dynamic imports. The Move
    screen is a `React.lazy` chunk behind an error boundary with a retry; the
    Move controller and `EvmBridge` load into `AppServices` on demand
    (`svc.loadMove()`), called when Across or a route is opened and when the
    Activity page mounts (it lists and exports moves). Reload recovery is
    unchanged by construction: if the browser holds a saved move, an older
    move record or a saved swap-then-move journey, the controller loads at
    start (`hasStoredMoves`), so a transfer in flight is still tracked without
    the person opening Move. The route buttons used to ask the controller
    whether their switch was on; they now ask `svc.moveGate`, the same
    flag-and-status-file test the controller is given, so they are right
    before the controller exists. `MoveHistory` and `MoveProgress` moved to
    `MoveRecords.tsx` (no Ethereum code) so Activity can show them from the
    first load. The guard reads strings, not module ids, because a minified
    chunk keeps literals only and a module map in `dist/` would ship; each
    marker must also be found in some chunk so a renamed literal fails
    instead of blinding it, and it is proved failing on a planted static
    import in fixtures and in a copy of the real build. First load fell from
    588155 to 540152 bytes (173820 to 160932 gzip); the budget in
    `bundle-budget.conf` is re-set to measured + 10%: 594168 raw, 177026 gzip.
118. **Contract addresses, explorer links and Copy in the move review
    (NFR-12, gap audit).** The review's Details already held the token
    contract and the sending wallet but not the Ethereum token or the network
    host, had no links and no way to copy. Now Details lists the token
    gateway contract, the Ethereum token contract (`MoveReview.token`, set for
    a move in, a move out and the one-approval sell), the network host and
    the sending wallet, each with a link to the block explorer. The explorer
    comes from the network's bridge config (`explorerUrl`, and the new
    `explorerName`: Sepolia Etherscan today, Etherscan for a mainnet config;
    `validateConfig` requires the name), through `features/bridge/explorer.ts`,
    which links only a well-formed address or hash; the transfer link in the
    progress view used a hard-coded Sepolia address before and now uses the
    same helper. Every address the review and the progress view show (also
    the recipient) has a Copy button: visible text "Copy", accessible name
    "Copy address 0x...", so the name contains the visible text and says which
    address it copies. The result ("Copied." or the manual-copy message) is a
    separate status line, not a change of the button's text, which would break
    that rule. External links carry `rel="noopener noreferrer"`. The three
    copy-and-link strings live in the `m10-polish` block of the copy file.
119. **A signed release tag with the facts in its message (NFR-4, gap audit).**
    The release had a manifest and a filesDigest but no tag a reader could
    verify. `scripts/release/tag-release.sh vX.Y.Z-testnet|-mainnet
    <cloudflare-version-id>` (run on the release person's Mac after the
    deploy, which prints the version id) makes one annotated tag on the
    commit `dist/` was built from. Its message carries the commit, network,
    filesDigest, SBOM sha256 and the version id. It is signed (`git tag -s`)
    when `user.signingkey` is set; without a key it still tags, with a plain
    warning that the tag is unsigned and how to fix that, because a release
    must not be blocked by a missing key on a testnet Mac. A configured key
    that fails to sign stops the script: falling back to unsigned there
    would turn a broken setup into a quiet downgrade. It refuses a name that
    is not `vX.Y.Z` plus the network the build is for, a dirty tree, a
    `dist/` from another commit, a version id that is not letters, digits and
    hyphens, and a tag that already exists (a release tag is never moved). It
    never pushes; it prints `git push origin <tag>`. Tested in a throwaway git
    repo with a stub gpg and a recording `git` on `PATH` that shows no push
    was attempted. `docs/RELEASE-NOTES-TEMPLATE.md` is the notes page to fill
    per release, and RELEASE.md section 6a describes the steps. What this does
    not do: it cannot make the signing key trusted. Publishing the signer's
    public key where readers can get it, and a second person's reproduction
    of the filesDigest on another machine (DECISIONS 27), remain release-person
    work and are still open.
120. **What M10 polish leaves open.** Not done here, with the reason. (1) M9
    review L9 (the fake chain's header comment), L10 (the mainnet connection
    link says "Polkadex" twice) and L11 (anchoring the e2e regex): all three
    belong to the e2e fix round (`829735d`), which is on another branch and
    not on this base, and they sit in `test/e2eSupport/`, `e2e/` and the
    connection link's spoken name, which other work edits; they are to be done
    after that branch is merged. (2) Entries 108 to 114 are not in this
    branch (other work owns them), so the DECISIONS numbering test now checks
    ascending and unique from 97, not a gap-free run. (3) The Move controller
    now loads on demand, so the first Move screen on a slow connection shows
    "Connecting" a moment longer; nothing is prefetched on the Swap screen by
    design (FR-W2). (4) The release tag is signed only where the release person
    has a signing key; creating and publishing that key, and a second person's
    reproduction of the filesDigest, are not code. (5) `verify-live.sh` was
    tested with a fake curl and fake resolvers, not against the real site or
    a real macOS shell; its resolver parsing follows the documented output of
    `dig +short`, `dscacheutil -q host -a name` and `getent ahosts`.
    Update after the integration merge (M10 review L3): items (1) and (2) are
    done. L9 to L11 landed in `1d38606`, `b889c8f` and `7173709`, and the
    merge `8e6ec8a` restored the gap-free numbering test from 97 (since L4 of
    the same review it asserts a floor, not the last number). The "left to the
    e2e work" line at the end of 115 is closed by the same commits.
121. **Activity never presents a partial move history as complete (M10
    review H1).** The Move controller is a lazy chunk (FR-W2), so on the
    Activity page it is absent while the chunk loads and for good if the
    fetch fails. Until this entry the page then showed no moves and no reason,
    exported a backup without them and counted an imported file's moves as
    skipped. Now `readStoredMoves` in `src/features/bridge/shared.ts` (first
    load, no Ethereum code) is the single reader of the saved moves, used by
    the controller at start and by the Activity page without it. While the
    controller is absent the page says "Loading move history", or shows the
    failure line with Try again bound to `loadMove`; Export carries the moves
    read from storage, and refuses with a reason (`activity.movesUnreadable`)
    when they cannot be read rather than writing a file without them; an
    imported file's readable moves are reported as waiting, with the
    instruction to import it again once history has loaded, because merging
    them needs the controller. The flows spec and the DOM rehearsal assert
    the move history region on Activity, so a chunk that never lands fails
    them.
122. **The flows check price protection against limits computed outside the
    app (M10 review M1).** The flows spec and the DOM rehearsal took the pool
    minimums from the call the app made and the swap limits from
    `src/core/amm/protection.ts` with 50 bps typed in, so a deposit sent with
    `amount1Min = 0`, or a minimum rounded the wrong way, passed every
    assertion. `e2e/support/protection.ts` now restates LLD 6.1 in its own
    words (`atLeast`: the quote less its protection share rounded down;
    `atMost`: plus the share rounded down) without importing `src/`, and the
    flows expect `amountOutMin`, `amountInMax`, `amount1Min`, `amount2Min`,
    `amount1MinReceive` and `amount2MinReceive` from it applied to the
    reference maths, with the bps read from the network config. A new flow
    (and step in the rehearsal) arms a front-run before a deposit and expects
    the chain to refuse it with `AssetTwoDepositDidNotMeetMinimum`, the app
    to show the "price moved" line, and only the fee to be spent. Checked by
    mutation: with the pool plan's `pdexMin` forced to 0 the rehearsal fails
    on the refused deposit's `amount1Min`.
123. **The fake chain's keep_alive = false follows pallet_balances (M10
    review M2).** It used to let PDEX `free` drop under the existential
    deposit and keep the account. Now (following the review's reading of
    `reducible_balance` and `can_dec_provider`; the crates are not on this
    machine to check line by line), under `Expendable`, the ED stays
    untouchable while the account has a consumer (the non-sufficient pool
    share token, or a lock or reserve), so such a swap fails with
    `token.FundsUnavailable`; without a consumer a balance left under the ED
    is dust: `free` goes to 0 and, with no tUSDT (sufficient) and no shares
    left, the account is removed and its nonce starts again from 0.
    `System.Account` reports the same consumers, and no provider for an
    account without PDEX. `fakeNode.test.ts` shows both cases through the
    app's session and the e2e wallet. Not changed: the review also suggested
    that a swap draining the pool's out side should fail with
    `token.NotExpendable` instead of `ReserveLeftLessThanMinimal`. The
    pallet's swap path checks the reserve left against the asset minimum and
    returns `ReserveLeftLessThanMinimal` before it withdraws from the pool
    account (as far as the 27.0.0 source is known here; the crate is not on
    this machine), so the fake keeps that error until someone reads the
    crate and shows otherwise (decision 256 did: it is `token.NotExpendable`).
124. **The low findings of the M10 review.** L1: while the Move screen chunk
    or the controller loads, the screen says "Loading the Move screen.";
    "Connecting" is shown only when there is no connection. L2:
    `tag-release.sh` reads whether the tag it made carries a signature from
    the tag object (so `tag.gpgSign` with a default key is reported as
    signed) and ends an unsigned tag with a `WARN tag-release:` line and exit
    2, never `OK`. L3 and L4: see 120 and the numbering test. L6: when the
    Ethereum token address is the gateway itself (a PDEX move), Details says
    "Same as the token gateway contract" instead of listing the address
    twice. L5 (four earlier commits titled test-first carry their test and
    implementation together, and one red passes at its own commit) is a note
    on history that is already reviewed and merged into this branch; it is
    not rewritten. Every behaviour fix of this round is a red commit then a
    green one; L3 and these entries are documentation only.
125. **Unreadable saved moves: Export says it left them out, it does not keep
    them.** Review N1. Rows the move parser rejects (a newer build's row, a
    damaged one) cannot be shown or restored by this build, so Export writes
    the readable moves, adds `movesLeftOut: N` to the file, and the page shows
    a warning with N before and after the click; the "Export already
    includes" lines are replaced by "readable moves" lines while N is above 0.
    Raw rows are not copied into the file: they could be anything a future
    build wrote, and a backup that carries unvalidated rows is not one this
    build can promise to import. The count comes from the controller's
    `historyRejected` once it is loaded, because its first save writes only
    the readable rows back over the store. Corrected after the review's "N1
    fix check": that first save is not a later move save but the first
    automatic poll after a reload (it re-records any tracked move with a
    hash), so unreadable rows were gone seconds after the page loaded, and
    an unreadable journey (swap checkpoint) was dropped the same way at the
    next journey save without being counted at all; after the overwrite the
    count fell to 0 on the next visit. The "raw rows" reasoning above was a
    false choice: Import already skips rows it cannot read. Superseded by
    126. N2: with no connection the page says move history needs one,
    instead of "Loading" for as long as it is open.
126. **Unreadable saved rows are set aside verbatim and never deleted.**
    Review "N1 fix check 2026-11-04" (High, present since 34be32b). Any row
    a parser refuses (a newer build's move, a damaged store, a row saved
    before a chain reset, an unreadable journey or Activity row) is copied,
    before anything can write its store again, to
    `polkapool:v2:<network>:unreadable`: the stored text exactly as written
    (for an array store, each refused item as it appears in the text; for a
    store that no longer parses, the whole text), the key it came from, why
    it was refused (`notJson`, `tooLarge`, `otherChain` by genesis hash,
    `invalid`) and when it was first seen. One store per network, as the
    move, journey and Activity keys are per network, not per account.
    Append-only and de-duplicated by exact content (same key and same text),
    which is what a content hash would approximate, without the chance of a
    collision merging two different rows. A damaged copy of this store is
    itself kept as a row. When the copy cannot be written (full quota, or the
    store cannot be read), the source store is not written at all: the Move
    controller refuses every move and journey save (the "not saved" notice
    shows, and a line on the Move screen and on Activity says why), and the
    Activity list refuses its writes; nothing is saved over rows that exist
    only in their original key. Activity counts every set-aside row (and any
    still only in its own store, counted once) with an explanation, on every
    visit, not only the one in which the rows were refused. Export carries
    them raw under `movesUnreadable`, `journeysUnreadable`,
    `activityUnreadable` and `otherUnreadable` (a field with no rows is left
    out; `movesLeftOut` is gone), so the "Export includes the moves saved in
    this browser" lines are true again and the "readable moves" variants
    are removed. Import takes those fields back into the same store without
    loss or doubles (anything malformed in them is kept as its JSON text),
    and says so if they cannot be kept; refused rows in a file's `moves`
    stay reported as skipped and are not set aside, because the file the
    person imported still holds them. The rows leave their original key at
    that key's next save, so a newer build opened later finds them here and
    in Export, not in place; reading them back from here is that build's
    job. Export stops with the existing "could not be read" line whenever
    the browser storage cannot be read, now also with the Move controller
    loaded, since the file could then miss rows. Clearing: none in this
    build. The store only grows when a new unreadable row appears, and a person who
    wants it gone can clear the site's data in the browser after exporting.
    A Clear button is left for a later change, behind an explicit
    confirmation, if support asks for one. Not changed: a store that cannot
    be read at all (getItem throws) is still written over by a later save,
    as before; that storage normally refuses writes too.
127. **Temporary files come from one checked helper; a TMPDIR that points
    nowhere is named, not obeyed.** On the release Mac, `verify-live.sh`
    failed every check with "could not fetch" while `curl` by hand worked:
    `TMPDIR` named a missing or unwritable directory, `mktemp -d` printed
    nothing, and every curl wrote to `/`. The same setting broke five guards
    (banned-words, csp-present, no-secrets, no-test-signer, sdk-confinement)
    by making them write their findings nowhere: four of them (csp-present
    for an inline script tag, no-secrets, no-test-signer, sdk-confinement)
    said `OK` on a tree with a planted problem, and banned-words failed on
    every tree, clean or not, with the unreadable line `awk could not check
    the copy (exit 1): `. The tests plant a problem that the old scripts
    missed under the broken setting (for csp-present an inline `<script>`,
    not `unsafe-inline` in the CSP, which the old guard also caught). Every release script and guard now gets its temporary file or
    directory from `make_tmp` in `scripts/release/lib/tmp.sh` (guards through
    `scripts/guards/lib.sh`): it uses `TMPDIR` only when that is a writable
    directory, otherwise prints one note naming it and uses `/tmp`, checks
    that mktemp really made a writable file or directory, and when nothing
    can be made prints one `FAIL` line naming `TMPDIR` and the fix, and the
    script stops. A test fails if any script under `scripts/release` or
    `scripts/guards` calls `mktemp` itself. Alternatives: stop with an error
    whenever `TMPDIR` is unusable (rejected: the fallback is safe because the
    files are made with mktemp's private permissions, and the note says what
    happened); ignore `TMPDIR` and always use `/tmp` (rejected: a person who
    set a working `TMPDIR` on purpose should keep it).
128. **A missing file is a 404 that nothing may keep, answered by a Worker
    that runs only on a miss.** Live on testnet (Workers static assets,
    `not_found_handling` "none"), `verify-live.sh` found that
    `/assets/does-not-exist-9049.js` was a 404 sent with
    `public, max-age=31536000, immutable`: Cloudflare applies the `_headers`
    rule for `/assets/*` by path, to the 404 as well. A browser that asks a
    chunk name that is not deployed (an old tab after a deploy asking for the
    lazy Move chunk, or any name a later rollback serves again with the same
    bytes) could keep that 404 for a year. Chosen: `worker/index.ts` as the
    `main` of `wrangler.jsonc`, with no `run_worker_first` and no assets
    binding. Workers static assets run Worker code only when no file
    matches, and `_headers` is not applied to a Worker's response, so every
    miss gets exactly the Worker's headers: 404, `no-store, max-age=0`, the
    fixed security headers of the `/*` rule (a unit test compares them with
    `scripts/release/lib/headers.ts`) and a CSP of `default-src 'none';
    frame-ancestors 'none'` for the one line of plain text. The compatibility
    flag `assets_navigation_has_no_effect` sends navigations to a missing
    file to the Worker too (otherwise the asset layer would answer them). Real
    files are untouched: still served by the asset layer with `_headers`,
    `index.html` still byte-identical, hashed files still immutable, and no
    Worker request is used for them. The Worker imports nothing (about 1 KiB
    uploaded, checked with `wrangler deploy --dry-run`), and its entry exports
    only the handler. `verify-live.sh` now wants a 404 with `no-store` and
    names a cacheable 404 with its cause and the fix, instead of "answered
    404 (want 404)". Alternatives: (a) a Worker with `run_worker_first`
    `["/assets/*"]` that passes through `env.ASSETS.fetch` and sets the
    immutable header only on a 200 (rejected: every asset request becomes a
    Worker request, so past the free plan's 100,000 a day every asset
    request would get a 429 instead of the file (Cloudflare's static assets
    billing page says so for `run_worker_first`), and the Worker would have
    to rebuild every header of a real file, because the docs do not say whether `_headers` reaches a
    response fetched through the binding, so a mistake there would change the
    headers of real files; the miss-only Worker never touches them); (b) a
    purely static fix (rejected: `_headers` matches paths, not status codes,
    and has no way to detach a header from a 404 only; `not_found_handling`
    "404-page" serves `404.html` at the requested path, and nothing in the
    docs says the `/assets/*` rule would then stop applying, and "single-page-application" would answer a
    missing chunk with `index.html`, which is worse); (c) a shorter max-age
    without `immutable` for `/assets/*` (rejected: still caches a 404 for that
    long, and real hashed files lose `immutable` and revalidate for no gain).
    Cost: a miss now uses a Worker request (100,000 a day on the free plan);
    requests for real files stay free and unlimited and never reach the
    Worker, so a flood of misses cannot stop the site being served.
129. **A chunk that could not load also offers Reload page.** After a deploy
    an open tab still runs the old `index.html`, whose lazy chunk names (the
    Move screen, the Move controller) are no longer served; with 128 the
    browser no longer keeps that 404, but "Try again" still asks for the same
    missing name. The three places that say a chunk could not load (the Move
    screen, the Move controller on the Move screen, Move history on
    Activity) now show a "Reload page" button next to "Try again", and their
    text says to reload if the site was updated since the page was opened.
    A reload fetches the current `index.html` (served `no-cache`) and the
    chunk names it lists; saved moves, journeys and pending swaps survive it
    (reload recovery). The button only reloads when pressed: an automatic
    reload was rejected because a chunk can also fail on a flaky connection,
    where reloading in a loop would be worse than the message, and because a
    reload the person did not ask for discards what they were typing.
    Detecting "a newer release is live" (comparing `version.json`) was left
    out as more than this needs.
130. **The not-found Worker's source is part of the release fingerprint.**
    Decision 128 added deployed code that is not a file of `dist`, so
    `filesDigest` no longer described everything that goes live, and
    `docs/RELEASE.md` still said "there is no server code". Chosen:
    `release-manifest.json` also carries `workerFiles` (the sha256 and size
    of `worker/index.ts`, `worker/notFound.ts` and `wrangler.jsonc`, which
    holds `main`, the compatibility flag and the routes) and `workerDigest`,
    and `filesDigest` is now the sha256 of the dist lines followed by those
    three lines, so one number covers everything deployed. The Status page,
    the release notes and `tag-release.sh` keep using `filesDigest`
    unchanged. `postbuild.mjs` writes them; `release-files.sh` recomputes
    them from the checked tree and fails on a changed, missing or unlisted
    Worker file; `repro-check.sh` recomputes `workerDigest` with `shasum`
    from the source and fails when it is not the manifest's; the deploy
    summary prints it twice and `verify-live.sh` prints it next to the
    matching manifest (the served manifest is compared with `dist` byte for
    byte, so a manifest that names another Worker would show). The site
    files and the build output are unchanged, so the two builds stay
    byte-identical. `docs/RELEASE.md` now describes the Worker and the
    recompute recipe. Also corrected in 127: four guards said OK on a planted
    problem, and banned-words failed unreadably, not five lying guards.
    Alternatives: hash the bundle wrangler uploads (rejected: it needs
    wrangler and esbuild at one exact version on every machine, and the dry
    run output is not stable across versions; the source is what a reviewer
    reads and it determines the bundle); copy the Worker source into `dist`
    (rejected: it would be served publicly as files and would change
    `dist`, for no gain); a separate manifest for the Worker (rejected: a
    second number to quote, compare and forget).

131. **Max does not wait for a typed amount: the network fee is estimated
    from a one-token probe quote when the field is empty.**
    The fee estimate used to need a quote, a quote needs an amount, and Max
    needs the fee, so on an empty field Max was off with no reason (found by
    the real-browser e2e, keep-alive spec). Now an empty exact-in field
    plans a swap of one whole token only to ask the node for the fee; the
    probe is never shown as a price and the fee still gets the usual buffer,
    so Max still leaves the minimum after the fee. While the fee is unknown
    the card says "Working out the network fee."; if it failed it shows the
    existing error line with Try again, and the estimate is also retried at
    each new block.
    (rejected: a fixed fee constant, which would drift from the runtime; a
    hidden Max, which hides the reason instead of fixing it.)

132. **Confirm reads at one pinned block, and a review never closes without a
    word.**
    Confirm used to read the pool (or quote) at the current head and, if a
    new head landed before the read finished, read again, at most three
    times; after the third miss the review closed with no message, and the
    swap said "There is no price for this amount", which was not true. Under
    CPU pressure with heads every 500 ms this happened in CI. Now confirm
    pins the head current when Confirm was pressed and reads the pool or the
    quote at that block only; a later head does not void it. That is safe:
    the read is one consistent block, the reviewed call is replayed against
    it (poolPresign, presignDecision) and any move past 0.1% re-opens the
    review with new limits, and the chain enforces the same limits at
    inclusion, so a block-old read can cost no more than the protection the
    user chose, exactly as before (the wallet prompt itself takes longer
    than a block). Balances and the cross-check are still read again. A read
    of a later block that lands first counts too. If a read cannot be made
    (an RPC error, balances unreadable) the review stays open with "The
    latest prices could not be checked, so nothing was sent. Press Confirm
    to check again, or Cancel." (role=alert); pressing Confirm runs every
    read again and signs only if the fresh figures still fit the review, so
    nothing is ever signed straight after a re-read that changed them. A
    withdrawal whose holding shrank re-opens on what is held ("would no
    longer go through") instead of closing. Closes that remain (a pre-flight
    issue, a paused status) leave the reason on the page. Bridge reviews
    already read once at the swap screen's head and show every failure, so
    they are unchanged. The DOM flows test keeps heads every 3 s; a
    separate test makes a head land on every read during confirm.
    (rejected: more retries, which only moves the threshold; closing with a
    page notice, which loses the reviewed figures the user was reading; a
    staleness bound in blocks, which reintroduces the race and adds nothing
    the on-chain limits do not already guarantee.)

133. **A fee that cannot be worked out says so and can be retried; the note is
    a live region.**
    The Max button needs the network fee before any amount is typed, so a
    one-token probe quote stands in. Four gaps in that path are closed.
    Switching direction asks for the fee of the new direction at once, not at
    the next block. A probe that finds no price, or a quote that cannot be
    planned, is a failed fee (with the retry), where it used to leave "Working
    out the network fee" on screen for ever; only "no pool yet" and "no head
    yet" still wait, because those are about to change. The note sits in one
    polite live region (role=status) that stays in the page, so both the wait
    and the failure are announced. The failure sentence is written once: the
    note carries "Try again" only as the button, and drops its sentence when
    the issue line under the amount already says it.
    (rejected: retrying on a timer, which hides a persistent fault; an
    assertive alert, which interrupts typing for a condition the person can
    ignore.)

134. **Confirm names what it could not read, and does not pin a head stream
    that has stopped.**
    The notice after a failed fresh read now says which read: prices (or the
    pool), balances, or both, which is worded as the connection. Separately,
    Confirm pins the last head it saw; if no new head has arrived for longer
    than HEAD_STALL_MS = 30 s (five block times of 6 s; a healthy stream
    misses one or two blocks at most) it reads nothing, signs nothing and
    says the connection looks stalled; pressing Confirm again re-checks, and
    a new head clears the cause. Exactly 30 s still counts as live. This is
    a bound on the silence of the stream, not on the age of the block read,
    so it does not reopen the race that 132 closed.
    (rejected: refusing at any head older than one block, which is 132's
    race again; a longer limit, which lets a dead stream pin a block for a
    minute.)

135. **A file can add only a bounded number of set-aside rows; the rows this
    browser set aside itself are never dropped.**
    Import copies a file's set-aside rows into the same store that holds the
    on-chain proof rows from this browser (126). An imported file could fill
    the browser's storage with them and crowd out saving new records. A file
    may now add rows only while the network holds fewer than 500 rows and
    1,000,000 characters of row text (a fifth of a typical 5 MB quota);
    what is already held always stays, so the oldest rows are the ones
    kept. Rows that do not fit are refused whole, counted, and the Activity
    page says "N of the saved records in this file ... were not kept", while
    the rest of the file is imported. Rows set aside by this browser from its
    own stores are not subject to the cap and are never refused, since they
    can be the only local proof of a stuck transfer.
    (rejected: dropping the oldest to make room, which could discard proof
    rows from this browser; silently truncating, which hides the loss.)

136. **Signing refuses a transaction extension the app cannot encode
    (FR-W5).** Spec 393 lists ten transaction extensions, CheckMetadataHash
    among them (explicit part: a one-byte mode; additional-signed part:
    Option<[u8; 32]>). `test/chain/signingExtensions.test.ts` pins that list
    in the v14 and v16 metadata and proves, through the real api and the e2e
    fake node's own signature check, that the swap in and out, the pool add
    and withdraw, the bridge send and the sell batch all go out with mode 0
    and no hash; a wallet that signs with the hash enabled is refused, so the
    proof can fail. What was wrong: @polkadot/types encodes an extension it
    has no table entry for as if it had no fields, and the api starts with
    the warning switched off, so a runtime upgrade adding a field-carrying
    extension would have had the app collect signatures over the wrong bytes.
    `submit()` now checks the registry first (`unsignableExtensions` in
    `txExtensions.ts`, app-only, the explorer never signs) and, on any
    extension that is neither in the library's table nor overridden from
    metadata and not provably zero-sized, emits a failure with code
    `sign.UnknownExtension` before the wallet is asked: nothing is signed
    and nothing is spent, and the screen says to reload or wait for an
    update. Unreadable metadata, and metadata converted from v14/v15 (whose
    additional-signed type the library misreports), are refused the same way.
    The fake node now includes calls it does not apply without reading their
    arguments, so the bridge send and the batch can be checked there.
    Amended after the second review: the bridge send and the sell batch map
    the refusal to the same update copy as swap and pool (they showed the
    generic failure before); a KNOWN extension whose shape drifted is refused
    too, by comparing each metadata type's zero-sized-ness with the library's
    table entry for both the explicit and the additional-signed part (the
    additional-signed side is skipped on converted v14/v15 metadata; a
    same-arity widening such as u32 to u64 is not caught); and the fee-in-USDT
    assetId encoding (Some, WithId, u128) is pinned by a test. Surfacing the
    refusal at connect time instead of at approve is not done.
    Also amended: the `tracked-paths` guard (index holds no path named
    node_modules and no symlink out of the repository) after a worktree
    committed a node_modules symlink that the directory-only ignore line
    `node_modules/` did not match; the line is now `node_modules`.
    (rejected: refusing only by name, which would also block a harmless
    field-less extension; leaving it to the node, which would reject the
    transaction only after the wallet had asked the person to approve it.)

137. **The chain session left the Swap first load (NFR-16; 17, 46, 107,
    117).** Measured on the real build: @polkadot/api, its type registry,
    metadata expansion and crypto were already in lazy chunks (46), so
    `liteRead` (17) would not shrink the first load. What the entry chunk
    did hold that the Swap screen's first paint never uses: the chain
    session (`swapSession.ts` with its reads, quotes, cross-check and raw
    RPC), the submit path, the Polkadex bridge chain, keccak from
    `@noble/hashes` (for its address checks) and, since 136, the
    @polkadot/types extension table. All of it is useful only once a client
    exists. They were in the first load because `factories.ts` imported
    `createChainSession` statically and both controllers imported the
    `CallChangedError` class from `swapSession.ts`. The class now lives in
    `chain/callChanged.ts` (re-exported from `swapSession.ts`), and
    `connect()` loads the session module beside `chain/client.ts`, started
    together, so the connecting, offline and quote states are reached the
    same way. If the session chunk fails once the client is up, `connect()`
    closes that client (no open socket behind a failed load) and raises
    `SessionLoadError`; the app does not redial on a backoff, since the
    browser caches a failed import, and the Swap and Pool screens show the
    same Try again and Reload page pair as every other lazy chunk. Entry chunk 527363 to 498290 bytes; first load (JS + CSS)
    557106 to 528029 bytes raw, 165771 to 155865 gzip (base 3c694e6). Budget
    re-set to measured + 10%: 580832 raw, 171452 gzip. A test on the real
    build (`test/guards/swapFirstLoad.test.ts`) fails if session, submit,
    bridge-chain or @polkadot literals come back into a first-load chunk.
    Not done, and the next place to look: the Pool, Activity, Status and
    Help screens (about 80 KB of module code before minification) and react-router (the largest single
    module) are still in the entry; making routes lazy adds a loading and a
    chunk-failure state to four screens, a behaviour change left for its own
    review. (rejected: aliasing react-router's production build, measured
    the same size; `liteRead`, which removes nothing from the first load.)

138. **Secondary screens load on demand, with recovery inside the shared
    shell (M15, NFR-16).** Pool, Activity, Status and Help use dynamic imports
    in `ui/pageLoaders.ts`. Their keyed `DeferredPage` wrapper lives below
    `AppServicesProvider`, so navigation never replaces the wallet, connection
    or transaction controllers. Each pending load has a named polite status;
    an import failure offers Try again and Reload page. Retry starts a new
    attempt; Reload handles a browser-cached failed import after deployment.
    Cleanup ignores a late resolution or rejection after leaving that page.
    Successful imports use the browser module cache on later visits. Swap and
    the not-found screen remain immediately available, including navigation
    away from a failed page. Net and build props reach each loaded screen.
    A real-build regression proves all four page markers are absent from the
    entry graph and present in later chunks. Same-machine first load drops
    from 529364 to 486150 bytes raw (8.2%) and 156303 to 147318 gzip (5.7%).
    The byte budget is tightened to the new measurement plus 10%. The code
    still uses react-router, and measurements do not establish a mobile LCP
    or INP result. Test-first evidence, browser acceptance steps and execution
    limits are recorded in `docs/TESTING-M15.md`.

139. **Signing readiness is checked on connect and every runtime change
    (M16, FR-W5).** The same metadata extension check used immediately before
    signing now supplies a separate capability; balances, prices and tracking
    remain connected when approvals are unsupported. A notice below the header
    explains the app update and offers Reload page. Swap, pool deposit and
    withdrawal preflight, outgoing moves and guided Buy/Sell routes stop before
    review. A standalone incoming move still signs only on Ethereum. Runtime
    changes preserve controllers, accounts, amounts and submitted activity.
    This closes the connect-time gap recorded in 136 without replacing the
    final submission check. Review found that the SDK loads new metadata
    asynchronously after a version notification. Approvals now pause during
    that interval with separate checking copy; the SDK's decorated event
    authorizes rechecking only after the announced version is installed.
    Old clients and closed clients cannot overwrite current readiness. A
    test with the real SDK and recorded metadata exercises supported, loading,
    unsupported and recovered states. See `docs/TESTING-M16.md` for TDD evidence
    and remaining validation limits. The existing shape checker does not prove
    every possible encoding change, including a same-arity type widening.

140. **A stalled runtime update offers recovery without closing the socket
    (M17).** After a version announcement, a 30-second timer changes the
    checking notice to a delayed-update explanation and Reload page. It does
    not shorten an RPC request deadline, cancel a metadata response, send
    anything, or decide an existing transaction's outcome. Late metadata is
    still checked normally and can restore approvals or require an app update.
    Duplicate version notifications do not extend the deadline. A newer
    upgrade replaces it; successful decoration, disconnect, subscription
    failure and close cancel it. Timer generations reject already queued
    callbacks, and subscription generations reject notifications queued before
    a disconnect. Status now names the network approval check separately from
    connection and signed-status policy; offline or unknown support never
    displays the last connected result as current. An uncertain swap retains
    its hash and state across wallet disconnect and app remount. See
    `docs/TESTING-M17.md` for observed red/green cycles and browser limits.

141. **Receiving addresses are copyable from the connected wallet and the
    incoming move screen (M18; closes the copy gap in 89).** A shared control
    shows the full Polkadex address in a labeled read-only field. It writes
    only on an explicit action, disables repeat clicks while pending, and
    announces success only when the clipboard promise resolves. Missing or
    denied clipboard access selects the full field for manual copying and
    permits retry. Address and wallet-source identity reset feedback; cleanup
    invalidates late results so they cannot move focus or announce an old
    result after account changes or unmount. It does not cancel a clipboard
    write already handed to the browser. Copying never invokes wallet
    selection or a transaction. The shared component has no bridge dependency
    in the first-load bundle. Test-first evidence, manual acceptance steps and
    browser execution limits are in `docs/TESTING-M18.md`. WalletConnect and
    app-switch notices remain pending.

142. **Delivery-window guidance belongs to the saved transfer (M19).** The
    controller stores the reviewed `timeoutSeconds` before the wallet request
    for incoming moves, outgoing moves and the combined sell. An allowance
    approval stores null. History retains valid whole-second durations (0 is no timeout, 187)
    independently of today's configuration, with an exact-millisecond bound;
    malformed rows follow the existing preservation path. Older records with
    no duration normalize to null and remain trackable. Progress and backups
    never substitute the current timeout for a missing historical one.
    The progress row names the reviewed duration, and an elapsed-clock notice
    explicitly describes an estimate, not a proven expiry or refund: the saved
    start time precedes wallet approval and source inclusion. Tracking continues
    until network verification establishes an outcome. Import still discards
    completion claims and commitments. Help now distinguishes new settings from
    older transfers. See `docs/TESTING-M19.md` for TDD evidence, reload/import
    checks and browser limits. Timeout proof construction and refund submission
    remain outside this sprint.

143. **Activity's empty state describes all saved history for the selected
    wallet (M20).** Both local operations and bridge moves must be available
    and empty, with storage reads and unreadable-row preservation accounted
    for, before showing No activity yet. Bridge filtering uses the page's
    selected wallet immediately, independent of controller notification order;
    SS58 public keys establish account equivalence. Incoming records belong
    to the recipient and outgoing records to the sender. History summaries
    distinguish approvals, transfers and combined sales, and show start time
    plus exact reviewed units using each record's saved precision. Those
    amounts cannot establish delivery. A sorted display copy places newest
    transfers first with an ID tie break, leaving tracking and backup order
    unchanged. See `docs/TESTING-M20.md` for regression evidence and limits.

144. **Reference copying belongs to the exact displayed record (M21).**
    Swap and pool trackers and bridge history use one control that copies the
    complete reference and announces pending and completed writes separately.
    It remains available alongside configured explorer links. Sending and
    delivery references have independent labels and feedback. Missing values
    have no copy action. Clipboard denial or absence offers a read-only field
    with the full reference selected for manual copying, and permits retry.
    Record, network or reference changes reset feedback; unmount invalidates
    pending results so they cannot focus or announce an old value. A browser
    clipboard write already in flight cannot be cancelled. Copying never
    authorizes another send or establishes an outcome. Test-first evidence,
    reload checks and execution limits are in `docs/TESTING-M21.md`.

145. **Activity filters are a view of the selected account, not a new store
    (M22).** Search and type selection run after wallet scoping, preserve
    existing ordering and never write history or initiate a network check.
    Literal case-insensitive terms match the same record's assets, addresses
    and references. Combined sales match both assets. Counts describe only
    visible rows, and no matches has separate copy from no saved history;
    incomplete-history warnings remain visible. Changing account or network,
    disconnecting, navigation and reload reset the view. Import and tracking
    updates participate in the current filter, while Export retains the full
    browser backup for the network, including other accounts. No query or
    filter is persisted. See `docs/TESTING-M22.md` for TDD evidence and limits.

146. **A manual network-move check has an outcome separate from the transfer
    (M23).** The controller returns pending, complete, error, busy or unavailable.
    Complete can mean a verified failed transaction; a transport error retains
    the previous status. Busy never claims the requested move was checked and
    does not queue another read. The UI disables duplicate clicks, explains
    missing references and keeps temporary feedback scoped to its record,
    network, reference and controller. Stopping invalidates a read even if the
    controller subsequently restarts. Manual checks still reverify the source,
    retain the active transfer and never submit a transaction. Feedback is not
    persisted or exported. See `docs/TESTING-M23.md` for test-first evidence,
    browser scenarios and execution limits.

147. **Activity verification shares reads and preserves newer evidence (M24).**
    Automatic and manual checks of the same record and session share a request.
    Results apply only while the exact immutable stored record and request
    remain current, so removal, import and live updates cannot be overwritten
    by an older read. Separate records and stores remain independent. Temporary
    UI feedback is scoped to the session and sending reference and is discarded
    when its row leaves the view. Conclusive absence requires a complete,
    finalized sending window; an unreadable block or best-head advance is
    insufficient. An empty scan never changes a terminal state or claims
    nothing happened to a record whose included outcome is still unknown.
    Checks remain read-only network operations. See `docs/TESTING-M24.md` for
    test-first evidence, browser scenarios and validation limits.

148. **Activity persistence is separate from network outcomes (M25).** A
    successful network read does not establish that its result was saved in
    this browser. Activity observes local and move-history write status and
    offers separate retries of their current full in-memory records. Retries
    include hidden accounts and filtered records, preserve removals and do not
    read the network or submit transactions. Export does not clear a failed
    browser save. Move history has its own save flag; the existing aggregate
    move flag also requires checkpoint persistence, so one successful write
    cannot hide the other's failure. History that failed its initial load, or
    unreadable rows that could not be set aside, must not be overwritten by a
    retry. See `docs/TESTING-M25.md` for evidence and recovery limits.

149. **Protected history needs reload recovery, not a save retry (M26).**
    A failed initial history read remains incomplete for that store/controller's
    lifetime, even if later storage reads succeed. Activity explains why saving
    is paused and suppresses retries that cannot write without risking preserved
    data. The same guidance applies when unreadable rows could not be set aside.
    Empty and filtered views account for unavailable move history, and successful
    exports after failed initial loads explicitly report their partial scope.
    Users retain the available backup, restore storage access, reload the
    preserved history and import the backup. The app never initiates that reload
    automatically or treats recovery as proof of a transaction outcome. See
    `docs/TESTING-M26.md` for test-first evidence and execution limits.

150. **Staged-swap recovery has its own persistence status (M27).** Saving
    move history cannot imply that the swap checkpoint was saved. Across
    networks and Activity offer a separate retry of the latest recovery state
    and the connected owner's swap reference. A retry does not verify a swap,
    authorize continuation, request a signature or send a transaction. Failed
    initial reads and unpreserved unreadable rows block writes for the
    controller's lifetime. Clearing writes empty text, already understood as
    absent by both readers, so a retry of a failed clear cannot resurrect an
    old checkpoint or create an unreadable null-checkpoint record. Valid
    recovery details remain outside Activity exports. See `docs/TESTING-M27.md`
    for test-first evidence, reload checks and execution limits.

151. **Only the current Activity file read may import records (M28).** A new
    selection, cancellation, leaving Activity or replacing its network/store/
    storage invalidates pending results and failures before any writes. A
    completed read uses the current committed move controller, including one
    loaded or replaced during reading. Account changes do not alter the
    browser-wide backup scope. Reading progress and cancellation feedback
    are separate from export feedback; removing a focused Cancel control
    returns focus to Import. Cancellation discards an unfinished read, not
    records already merged. See `docs/TESTING-M28.md` for TDD evidence and
    browser execution limits.

152. **Backup feedback describes the download request and its actual scope
    (M29).** Export includes all accounts and hidden records for the network,
    but excludes valid staged-swap recovery details. A successful click cannot
    prove the file was saved. Each attempt replaces previous export feedback;
    partial-history and preserved-unreadable notices appear together. Context
    replacement clears the old feedback, while wallet changes and filters
    leave the backup scope intact. Download links are attached temporarily,
    and allocated URLs are released after a short grace period even on request
    failure. Optional CI report hosting has a bounded, warning-only failure;
    browser tests remain mandatory. See `docs/TESTING-M29.md` for TDD evidence
    and execution limits.

153. **Clipboard feedback belongs to the current record and copied value
    (M30).** Activity detail copying disables duplicate requests, reports
    progress and offers selected read-only text after clipboard failure.
    Reference and detail controls share lifecycle handling. Changing the value
    or removing the control invalidates unfinished replies; restoring a row
    cannot inherit old feedback. Copy state never changes saved history or
    transaction state. Keyboard order follows the action buttons before the
    manual field. See `docs/TESTING-M30.md` for TDD and validation evidence.

154. **Busy clipboard controls retain keyboard focus and describe their actual
    message (M31).** Bridge addresses, Activity details, transaction references
    and receiving addresses use focusable `aria-disabled` buttons with a
    synchronous handler guard against duplicate requests. Named live status
    regions contain a separate unlabelled message used by descriptions, so
    screen readers receive the instructions rather than the status name.
    Bridge progress keys address feedback by network and transfer as well as
    the address value. Copying cannot confirm or advance a transfer. See
    `docs/TESTING-M31.md` for test-first evidence and browser validation limits.

155. **Mobile handoff copies the actual current page URL (M32).** Copy page
    link preserves the origin, gateway path, query and hash route. Clipboard
    failure offers selected read-only text and accessible instructions. The
    shared clipboard handler prevents duplicate requests while retaining
    focus. Router/history navigation and menu closure discard stale feedback;
    copying never initiates a wallet request or writes application storage.
    See `docs/TESTING-M32.md` for test-first evidence and validation limits.

156. **The non-modal wallet panel closes when focus leaves its wrapper (M33).**
    Keyboard users can continue to the page without leaving an open panel
    behind. Outside focus dismisses without redirecting focus. The trigger is
    inside the wrapper so focus and click cannot accidentally reopen it.
    Escape/Close retain explicit focus return. Unmounting the panel invalidates
    unfinished clipboard replies. See `docs/TESTING-M33.md` for TDD evidence.

157. **Swap settings dismisses on outside focus without resetting protection
    (M34).** The non-modal panel closes when focus leaves both it and its
    trigger, preserving the destination. Reopening retains valid or invalid
    custom protection and its validation. Escape/Close explicitly return focus;
    trigger focus alone does not close, preventing a click-reopen race.
    See `docs/TESTING-M34.md` for TDD and validation evidence.

158. **Review focus wrapping respects closed Details ancestors (M35).** Hidden
    address controls cannot be wrap targets when Confirm is disabled. Only the
    first direct summary remains exposed in a collapsed section; nested
    descendants must be exposed by all ancestors. Eligibility is recomputed
    on Tab, preserving native disclosure changes. See `docs/TESTING-M35.md`.

159. **Review cleanup returns focus only when the dialog still owns it (M36).**
    Record the opener before initial heading focus. On cleanup, restore a
    connected, enabled opener only if focus remains in the old dialog or has
    fallen to the body. Preserve another screen or control’s focus. Removed
    and disabled openers are skipped. See `docs/TESTING-M36.md`.

160. **Pool settings shares Swap’s non-modal dismissal behavior (M37).** Focus
    leaving the panel and trigger closes settings without redirecting focus.
    Reopening retains protection, validation and deposit/withdrawal input.
    The trigger stays inside the focus boundary to avoid click-reopen races.
    See `docs/TESTING-M37.md` for test-first evidence and validation.

161. **Ethereum wallet chooser dismissal never selects a provider (M38).**
    Escape within the chooser and Close restore the connection trigger. The
    trigger exposes expanded state and the chooser ID. Existing arrow-key
    selection remains unchanged; dismissal cannot request accounts or signing.
    See `docs/TESTING-M38.md` for TDD evidence and validation limits.

162. **The bridge screen owns pending wallet-discovery work (M39).** Cancel
    its discovery timer on unmount or store replacement; ignore repeated
    clicks while it is scheduled. Reset the reference on completion and cleanup
    so later attempts work. This prevents a deferred account request after
    navigation without claiming to cancel an already-open provider prompt.
    See `docs/TESTING-M39.md` for test-first evidence and validation.

163. **Ethereum choices dismiss when the user moves outside them (M40).**
    The chooser and its trigger form the focus/pointer boundary. Outside
    departure preserves the destination; Escape/Close explicitly return to
    the trigger. Listener cleanup follows visibility. No dismissal requests
    a provider. See `docs/TESTING-M40.md` for test-first evidence and limits.

164. **Delayed clipboard failure preserves deliberate focus movement (M41).**
    Each copy attempt records its focused element. Automatically focus/select
    the fallback only if that element still owns focus. Otherwise expose the
    fallback and instructions without moving focus. A retry records a fresh
    focus owner. See `docs/TESTING-M41.md` for TDD evidence and validation.

165. **Wallet-list updates preserve the focused option as the Tab stop (M42).**
    While focus is in the list, it takes precedence over selected/first-option
    fallback for keyboard entry. Selection itself does not change. With focus
    outside, retain the selected/first entry point without stealing focus.
    See `docs/TESTING-M42.md` for TDD evidence and validation.

166. **Initial-letter wallet navigation moves focus without selection (M43).**
    A Unicode letter or number finds the next name with that initial, ignoring
    case and wrapping through matches. Repeated letters cycle. Enter/Space
    still activate; modifier shortcuts and composition remain untouched.
    This is not buffered search. See `docs/TESTING-M43.md` for TDD and limits.

167. **Modified and composing keys are handled before wallet-list navigation
    (M44).** Alt/Control/Meta shortcuts and input-method composition must not
    move wallet focus or have their default action prevented. Apply this to
    arrows and Home/End as well as initials. Ordinary explicit selection is
    unchanged. See `docs/TESTING-M44.md` for test-first evidence and limits.

168. **Composition events cannot dismiss transaction UI (M45).** Ignore
    composing Escape in settings, wallet menus and reviews; the modal focus
    trap also leaves composing Tab alone. Normal dismissal and focus return
    remain unchanged. Native listeners read `isComposing`; React handlers
    read the native keyboard event. See `docs/TESTING-M45.md` for validation.

169. **Unavailable review controls are not Tab boundaries (M46).** Recompute
    disabled, hidden/inert ancestor and explicit negative-tabindex filtering
    on every Tab event, alongside closed Details filtering. Restored controls
    rejoin navigation immediately. See `docs/TESTING-M46.md`.

170. **Empty wallet lists do not consume navigation (M47).** When no options
    exist, return before preventing default or attempting focus. Restored
    choices retain the normal roving tab stop and explicit selection behavior.
    See `docs/TESTING-M47.md`.

171. **Transaction results respect current keyboard focus (M48).** Focus the
    tracker heading only when the document body owns focus. Preserve focused
    controls inside or outside the tracker, while retaining polite result
    announcements. See `docs/TESTING-M48.md`.

172. **Recovery drafts belong to an unresolved transfer (M49).** Key the
    recovery field by network and transfer ID, and discard its state when
    the form disappears. Updates to the same unresolved transfer retain its
    draft and focus. See `docs/TESTING-M49.md`.

173. **Saved-swap recovery drafts follow checkpoint identity (M50).** Key the
    field by network, checkpoint account and checkpoint ID; discard the draft
    when recovery disappears. Preserve same-checkpoint edits and existing
    account/busy restrictions. See `docs/TESTING-M50.md`.

174. **Bridge source links follow network configuration (M51).** Incoming
    links name the configured Ethereum explorer; outbound links use the
    Polkadex transaction template only when configured. Require a full hex
    transaction hash and retain new-tab isolation. See `docs/TESTING-M51.md`.

175. **Activity network search uses configured names (M52).** Search local
    activity by local label/ID and bridge activity by both local and remote
    names. Preserve literal partial matching, all-term matching, account/type
    filters and complete backups. See `docs/TESTING-M52.md`.

176. **Pool history can be narrowed by operation (M53).** Offer separate
    deposit and withdrawal filters while retaining all pool changes. Apply
    existing search/account rules; exports always contain the full saved
    history. See `docs/TESTING-M53.md`.

177. **Approval history is distinct from transfer direction (M54).** Add
    incoming/outgoing transfer and token-approval filters, excluding approvals
    from both transfer-specific views. Keep Network moves as the combined
    view and exports complete. See `docs/TESTING-M54.md`.

178. **Activity status filters preserve outcome uncertainty (M55).** Keep
    in-block and unconfirmed local records, and unknown/source/delivery moves,
    pending. Completed means finalized locally or delivered/approved for
    bridge records; rejected/failed/invalid/dropped are stopped. Combine with
    type/search and keep complete exports. See `docs/TESTING-M55.md`.

179. **Activity ordering affects the view only (M56).** Retain newest-first
    defaults and offer stable oldest-first ordering within each existing
    section, after filtering. Sort copies, leave storage/backups untouched,
    and restore defaults on Clear filters. See `docs/TESTING-M56.md`.

180. **Wallet typeahead narrows focus without selecting (M57).** Match typed
    name prefixes within 700 ms; repeated initials cycle and unmatched prefixes
    fall back to the latest initial. Navigation and leaving the list reset the
    prefix. Enter/Space remain explicit activation. See `docs/TESTING-M57.md`.

181. **Diagnose the runtime before invoking npm (M58).** Use a read-only shell
    check so missing libraries and unsupported Node/npm versions are distinct
    from app failures. Report selected executable paths and preserve stderr.
    Document worktree ownership rather than forcing duplicate checkouts.
    See `docs/TESTING-M58.md` and `docs/STARTUP.md`.

182. **Page retry preserves keyboard position (M59).** Before removing a
    focused Try again button, focus the persistent main landmark. Async results
    never reclaim focus; programmatic retries leave outside focus alone.
    Preserve existing lazy-page cancellation and service lifetime rules.
    See `docs/TESTING-M59.md`.

183. **Code-load retry uses one focus rule (M60).** Share RetryLoadButton
    across deferred pages, network sessions, bridge screen/controller loads,
    and Activity bridge-history loads. Move focused-button activation to main
    before removal; leave outside focus and retry callbacks unchanged.
    See `docs/TESTING-M60.md`.

184. **Reference recovery supports native form submission (M61).** Enter and
    the recovery button invoke the same existing controller path. Prevent page
    navigation and retain the saved-swap busy/account guard at submission.
    Recovery remains read-only with respect to network transactions.
    See `docs/TESTING-M61.md`.

185. **Recovery format errors belong to their field (M62).** Use one keyed
    reference form for transfers and saved swaps. Reject malformed references
    locally with linked, announced feedback; clear feedback on editing or a
    record change. Keep controller validation and all network checks intact.
    See `docs/TESTING-M62.md`.

## Runtime 394 bridge readiness (chain team note, 2026-11-08)

186. **An Ethereum address is exactly 20 bytes, checked by the app (A).**
    The HFT `send` recipient is plain `Bytes` (393 metadata) and testnet 394
    does not check its length, so a 32-byte left-padded word or a byte too
    many or too few would be accepted on chain and the tokens could not be
    claimed. `src/core/bridge/evmAddress.ts` (`evmAddressProblem`,
    `evmAddress20`) accepts only 0x and 40 hex characters, not the zero
    address. It is applied where an address enters a move: the typed or
    pasted recipient (copy `move.evmAddress`, before the EIP-55 checksum,
    which keeps `move.invalid`), the account the Ethereum wallet gives on
    connect, account change, network change and switch
    (`move.evmWalletAddress`, the wallet is disconnected), restored move
    records (sender, recipient, contract and wallet call; a typed form
    recipient that fails is restored as empty, never as the row being
    dropped) and the restored journey. The bridge chain applies it again to
    the plan it encodes (`describe`, `fee`, `send` and the sell batch), so
    nothing is built, priced or signed with a wrong-length recipient even if
    a caller skipped the check. Moves in send to a 32-byte Polkadex key,
    which is correct and not touched.
187. **Bridge timeout from config per network; testnet 0 (B).** The chain
    team asked for timeout 0 on testnet sends; in Hyperbridge 0 is no
    timeout. `SEPOLIA.timeoutSeconds` is 0 and goes into both directions'
    calls (the Ethereum `sendCall` now accepts 0, still refuses negative or
    fractional). With 0 there is no expiry detection (`deliveryWindowElapsed` is false),
    no expired state and no refund-by-timeout path: the review says "None.
    This transfer cannot expire" and drops the "expired move is refunded"
    sentence; tracking keeps "waiting for delivery" with copy that it cannot
    expire and is not returned automatically, the support code and a Help
    link ("A transfer has not arrived: what to do", which replaces the
    expired answer on such a network). `validateConfig` accepts 0 on a
    testnet only; any other value stays within 1 to 24 hours. Mainnet has no
    bridge configuration yet, so nothing was changed there: its window is a
    decision still to make (0 has no refund path; a window makes stuck
    transfers recoverable but needs the manual recovery in
    `docs/TESTING-BRIDGE.md` to be proved first). Each record keeps the
    timeout it was reviewed and sent with (142), so a saved 0 reads as "no
    timeout" on reload, import and in Activity, never as a missing or
    invalid window, and `deliveryWindowElapsed` is false for it; records
    saved with a positive window keep that window. No testnet move could be
    sent with the old 24 hour window, because the capability gate was closed
    on 393.
188. **Network values only in `src/config`, enforced by a guard (C).**
    Mainnet will have different asset ids and contract addresses, so a value
    written anywhere else would silently carry testnet's into a mainnet
    build. `scripts/guards/config-literals.sh` fails on an asset or token id
    (`WithId`, `assetId`, `asset(6)`, a ternary like `? '0' :`, the known
    777001 and 256008), a chain id (`chainId`, `Evm`, 11155111, 0xaa36a7), a
    0x and 40 hex characters address, or a nonzero decimals literal, in any
    code-like file outside `src/config`, `test/`, `e2e/` (test fixtures),
    `scripts/guards` and the docs; comment lines are not read. It was proved
    failing on each kind before it ran on the real tree, where it found five:
    PDEX's HFT id `'0'` in the bridge chain and in the move history reader
    (now `BridgeConfig.nativeAssetId` through `moveAssetId(net, asset)`),
    Ether's 18 decimals and name in the wallet add-network request and the
    review's fee line (now `BridgeConfig.nativeCurrency`; the Polkadex side
    reads `assets.PDEX.decimals`), and the tUSDT id in the live quote spike
    (now read from `TESTNET`). Share counts shown with 0 decimals are an
    integer display, not a network value, and are not flagged.
189. **Runtime 394 readiness is reported by a read-only check; the gate stays
    (D).** Testnet runs 394 and the chain team says the bridge can go ahead,
    but no 394 metadata is in this repo, so nothing here can prove the fee
    storages, the send signature or which asset an arrival mints. The app
    already accepts 394: `minSpecVersion` is a minimum (393), the move
    capability is read from the live metadata (`ready()`: the HFT send call
    and the `IsmpParams` `BridgeFees`, `FeeCollector` and `Coprocessor`
    storages), and every route checks its registration both ways
    (`contractToAsset` must give back `777001`; on 393 the bridged USDT was
    asset 6, which the app refuses). Tests now pin that a 394 surface opens
    the swap, pool and move capabilities. `scripts/spikes/bridge-394-check.mjs`
    (pure parts in `bridge394.mjs`, tested on the 393 fixture and over a fake
    `call` with no socket) prints the spec, the pallets, the fee storage
    values, the HFT registrations and the asset an arrival mints, the send
    signature (393: recipient `Bytes`, timeout `u64`), and READY or NOT
    READY, and with `--write` saves `metadata-<spec>.json`. The bridge is not
    enabled for real until the CEO's run says READY; `sellAsOneApproval`
    stays off (104) until the 394 fixture replaces the hand-written
    `TokenSent` one.
190. **Chain swap fixes still to come (E).** The chain team expects later
    fixes to change very large swap amounts and pool creation a little. The
    app is not changed for them: its existing limits stay as they are, namely
    the price protection cap (5%), the price change warning and refusal, the
    single-source swap cap, the move advisory caps (10,000 tUSDT each way on
    testnet) and the refusal to offer the first deposit into an empty pool
    ("The first deposit sets the price, so this app does not offer it"). The
    swap reference tests (DECISIONS 1) are to be rerun against the testnet after
    those fixes land, before any limit is raised.
191. **The registered Sepolia token contracts are pinned in config (F, G).**
    The CEO's run on 2026-11-09 read the live 394 registry: tUSDT `777001`
    is Sepolia contract `0x48224cdca08dbeb1b388ad1d408584c23e33db3b` and
    PDEX `0` is `0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9`, each mapping
    back to its asset, with bridge fees of 1 tUSDT and 6 PDEX. Until now
    the app took the contract from the registry alone (checked both ways
    and against the configured host), so a governance re-registration to
    another contract that also maps back would have been followed silently.
    `BridgeConfig.tokens` now holds both addresses, `route()` refuses any
    other contract (`move.routeMismatch`) and `validateConfig` requires two
    distinct nonzero 20-byte addresses. The cost is that a legitimate
    re-registration needs a config change and a release; for a money path
    that is the intended trade. The same run showed the readiness check
    (189) misread storage values as plain hex, keeping the SCALE length
    byte of the contract and reading integers the wrong way round, so it
    said NOT READY; it now decodes from bytes and says READY on those
    values. The app reads storage through polkadot.js and was proved free
    of that fault against the 394 metadata and the same raw values
    (`test/chain/bridge394Route.test.ts`, `test/fixtures/storage-394.json`).
    PDEX moves stay offered as before; `sellAsOneApproval` stays off (104).
192. **A contract the move uses is never its Ethereum recipient (audit
    MON-4).** The 20-byte rule (186) lets through any 20-byte address, and a
    move out to the route's token gateway contract, the underlying ERC-20,
    the ISMP host or either pinned Sepolia token (191) is a certain loss: no
    wallet can claim it. `evmRecipientProblem` in
    `src/core/bridge/evmAddress.ts`, the same module every entry point and
    the boundary already use for the 20-byte rule, names such an address
    `contract`. The review (moves out and the one-approval sell) refuses it
    with `move.evmRecipientContract` right after the route's token is read,
    before anything is described, priced or signed, and `createBridgeChain`
    refuses the host and both pinned tokens again where it encodes the send,
    whoever the caller is. The underlying ERC-20 is known only on the
    Ethereum side, so only the review can check it. A test keeps every other
    40-hex check out of `src` (configuration validation and the explorer
    link builder excepted).
193. **The 394 TokenSent layout is proven; where the fee is taken is not
    (audit MON-12).** `test/chain/bridge394Events.test.ts` encodes events by
    the recorded 394 metadata and decodes them through polkadot.js: TokenSent
    is (from, to, amount, dest, commitment), so the app's delivery reference
    (field 4) and sent amount (field 2) are read from the right places, and
    the recipient is bounded at 32 bytes on chain, so the 20-byte rule (186)
    is the app's own. The fee is a separate `BridgeFeePaid` event (from,
    collector, asset, dest, fee) and the live `BridgeFees` values decode as
    1 tUSDT and 6 PDEX, in the moved asset. Nothing in the metadata or the
    storage says whether that fee is taken on top of `amount` (what the
    review assumes) or out of it; the live run sheet's step 7 settles it.
    Until that result is recorded here, `sellAsOneApproval` stays off (104),
    and the decoded events replace the hand-written `TokenSent` fixture as
    the proof of the layout that 104 asked for.
194. **This app's own saved moves keep their last known final state, and a
    reload reads every move still in progress (audit UI-3, MON-8).** The
    rule "storage is not trusted, every row with a reference returns to the
    sending network" made every finished move look unfinished after a
    reload, gave the status filter wrong answers, and could lock the Move
    screen behind a read of an old block that a pruning node no longer has.
    Rows read from this app's own key now keep `delivered`, `approved` and
    `failed`, and a `delivery` row keeps its delivery reference (and a sale
    its settled figures); other rows in progress still start again from the
    sending network. Imported files keep the old rule: every row with a
    reference starts again. At start the newest move is read by the regular
    check and every other move in progress by a reload pass, at most three
    reads at a time (`MOVE_READERS`), cancelled by `stop()`. Until a row has
    been read in this visit it says "Not checked yet in this visit" instead
    of its saved state; a failed read leaves it so and never sets the Move
    screen's error. Imported rows are read by "Check again", or by the pass
    on the next visit.
195. **Saving merges with what another tab saved (audit MON-11).** Activity
    and move records used to be written as this tab's whole in-memory list,
    so a tab opened earlier could write its older list over a transfer
    another tab had just saved, and the reference and delivery reference
    were gone. Each save now reads the stored list first. Activity keeps the
    stored rows, takes this tab's copy of a row unless the stored one has a
    later `updatedMs`, adds this tab's new rows, and leaves out a row this
    tab dismissed; a row this tab did not touch that the store no longer
    holds was dismissed elsewhere and stays out. Moves (never deleted) keep
    every row from both, and for a row in both the further-along state wins
    (the same stages as the no-downgrade rule). A stored row this build
    cannot read is set aside before the merge is written, and when it
    cannot be, or the stored list cannot be read, nothing is written and the
    unsaved notice shows, as for any failed save. There is no `storage`
    event listener: another tab's rows appear here on this tab's next save
    or reload, which is enough for "never lose a record".
196. **Saved moves never need a connection to be seen (audit UI-4).** The
    selected wallet scoped both Activity sections (M20, 145), so a move sent
    to a pasted Polkadex address, made exactly for people with no Polkadex
    wallet in this browser, was listed nowhere, and with another account
    connected the page could say "No activity yet". Swaps and pool changes
    stay scoped to the connected account. Moves: with no wallet connected
    every saved move of the network is listed; with one connected its moves
    are listed as before and the moves of other Polkadex accounts are
    counted on a line with a "Show them" control that lists them too, so the
    page never claims an empty history while moves are saved. A move out
    names its sending Polkadex account; a move in already names it as the
    receiving wallet. Filters, search and the status filter apply to what is
    listed. Changing the account still starts a fresh view.
197. **Saved moves are shown from storage while the Move controller is not
    there (audit UI-10, review S1 L1).** During an RPC outage, which is when
    people open Activity, or while the Move chunk loads or after it failed,
    the page said "Move history needs a connection" and listed none of the
    saved transfers. Activity now lists the moves `readStoredMoves` reads
    (the controller's own parser), as last saved: a row in progress says
    "Not checked yet", Check again is disabled and recovery is not offered,
    with the reason on the row. The live rows replace them when the
    controller arrives. On a config without a bridge there is never a
    controller: saved moves are listed and exported the same way, and a
    PDEX row is read with the native token's id '0' (`savedMoveAssetId`),
    as before release 394, instead of being set aside as unreadable.
198. **A conclusive not-found removes a swap that was seen in a block (audit
    MON-13).** The recheck rule kept "went through" for a record saved as
    in a block, or included with final confirmation not seen, whatever the
    network answered, because a by-hash scan used to prove nothing.
    `verifyByHash` is now strict: `eraExpired` is true only when every block
    of the sending window was readable and final and the transaction is in
    none of them. For such a record (`inBlock`, or `unconfirmed` other than
    `noHash`) that answer now means its block was reorganised away and it
    never landed again: the record becomes `dropped` with code
    `era.Removed`, "This was added to the network, then removed again.
    Nothing happened and no fee was charged." A pruned or missing block, a
    head that has not reached the end of the window, or a window that is not
    final yet leave the saved state as it is. `finalized` never changes.
199. **A saved move naming an unpinned token contract is kept, flagged and
    never tracked (review S1 L2).** Restored and imported rows were checked
    for 20-byte addresses only, so a crafted backup could show a tracked
    "delivered" move that went through another contract. Refusing such a
    row would set it aside as unreadable; instead it is kept and listed as
    saved, with "This saved move names a token contract this app does not
    use", and the controller never reads, rechecks or recovers it and never
    makes it the active move (so it cannot lock the Move screen). The rule
    (`pinMismatch`): the route's contract must be `config.tokens[asset]`
    (any letter case), and a move in must call that contract; an approval
    targets the underlying token, which only Ethereum knows. With no bridge
    in the config nothing is pinned or tracked. Test and e2e fixtures now
    name the pinned testnet token. Separately (review S1 L3), the expired
    notice on a network without a delivery deadline links to "A transfer
    has not arrived", the question Help shows there (`noDeliveryDeadline`
    decides both).
200. **A pool "Dropped" or "Usurped" status and a failure in a block that is
    not final settle nothing (audit MON-5, MON-6).** Dropped means only that
    this node's pool let the transaction go; if it was gossiped, another node
    can still include it until the era ends, so "Nothing happened and no fee
    was charged. Try again" could lead to two swaps or two deposits. After
    sending, Dropped and Usurped now give `unconfirmed` with note
    `sendUnknown`, the same "It may still go through. Check Activity before
    you try again" wording and the same by-hash settlement as a submit with
    no answer; the head watch keeps running, and only a by-hash find, or a
    conclusive not-found after the era (`verifyByHash` `eraExpired`), ends
    it. The live head rule alone no longer calls it dropped once this node
    has let it go. Likewise an `ExtrinsicFailed` seen at InBlock is
    `unconfirmed` with the new note `failedInBlock` ("The network says this
    did not go through, but that answer is not final yet"), the watch keeps
    running, a Retracted returns it to `broadcast`, and only a failure at
    Finalized (or a by-hash find in a final block) is `failed`. Activity
    rows accept the new note. Codes `pool.Dropped` and `pool.Usurped` are
    still mapped for rows saved by older builds.
201. **A dropped socket tells the transaction in flight, and an unknown
    outcome is settled by hash again every 10 heads (audit MON-7).** After
    a reconnect the client makes a new api object, so the old status and
    head subscriptions never fire again and the tracker said "Sent" for
    ever. The swap and pool screens now follow the connection: leaving
    `connected` feeds `disconnected` to the transaction in flight (`broadcast`
    becomes `unconfirmed` with note `sendUnknown`, `inBlock` becomes
    `unconfirmed`), and coming back runs one by-hash check. While the state
    is `unconfirmed` (any note but `noHash`) the check runs again once every
    `SETTLE_EVERY_BLOCKS` (10) heads, so a pool Dropped or a lost link is
    settled on screen without a reload. The by-hash check now also applies a
    conclusive not-found (`eraExpired`) through the same lifecycle rules as
    Activity (dropped with `era.Expired`, or `era.Removed` for one seen in a
    block); a not-found in an open window, or a block that cannot be read,
    leaves it as it is. Nothing is read for a finished transaction.
202. **A Polkadex move refused by the node after the wallet request ends,
    and says whether anything was spent (audit MON-9).** A `thrown` event
    after the wallet request was ignored, so the record stayed `unknown`
    with no reference, asked for one the user did not have and locked the
    Move screen. `submit` now reports the transaction's own hash whenever a
    signed transaction throws (not only for a submit with no answer), so a
    node refusal after the approval (fees, outdated, temporarily banned,
    bad proof) is tracked by its reference: the screen says "The network
    refused this transfer... we confirm that once its sending window has
    passed", and `source()` settles it. A sending window that is complete,
    final and without the transaction now answers `expired` (it used to say
    `failed`), saved as `failed` with `ended: 'notSent'`: "This transfer
    never reached the network. Nothing was sent and no fee was charged."
    The refusal is not trusted as proof on its own because "temporarily
    banned" and similar answers can follow an earlier copy that did land.
    A throw with nothing approved (no signature, so no reference) can never
    reach the network and ends at once as `notSent`. A transaction found
    failed in the window stays a plain `failed`. `ended` is accepted only
    on a failed row and kept by this app's own store.
203. **A sending transaction whose delivery reference cannot be read ends
    as `unreadable`, with its position (audit MON-12 second half, review S1
    M1).** `source()` answered `pending` for ever when the move out was in a
    final block with `ExtrinsicSuccess` but no readable `TokenSent` (or with
    events that could not be read at all), so `pending()` locked the Move
    screen. It now waits one sending window of final blocks after the one
    that holds it (a bounded allowance for a read error), then answers
    `unreadable` with that block number. The move is saved in the new final
    state `unreadable` with `sourceBlock`, is never read again, frees the
    Move screen, is listed with the stopped moves, and says "This transfer
    is recorded on Polkadex, but this app could not read its result or its
    delivery reference, so it cannot follow it any further. Check the
    receiving wallet, and this record in the explorer, before you send
    again", with its reference, its explorer link and its position. Only an
    `unreadable` row may carry `sourceBlock`. An imported file still starts
    such a row again from the sending network. Where the fee is taken (the
    first half of MON-12) is unchanged and still waits for the live run
    sheet (DECISIONS 193).
204. **A typed sending reference is kept only once its network holds it as
    this move's transaction, and a typed-in one can be changed (audit
    UI-2).** The recovery form saved any well-formed reference: one wrong
    character or another transaction's reference was stored, the form went
    away, and the move read "waiting for confirmation" for ever. Now the
    reference is looked up first. On Ethereum (`EvmBridge.match`) the node
    must know a transaction under it with the saved sender, contract, data
    and value; on Polkadex (`BridgeChain.locate`) a block of the sending
    window, up to the best head, must hold it with the saved call and signer
    (a staged swap's checkpoint uses the same lookup with its swap call and
    account). Best blocks count: a signed extrinsic with the exact call and
    signer is this transaction, and finality is settled by the normal reads
    afterwards. A reference that is not found (yet), belongs to another
    transaction or cannot be read now is not saved: the field keeps the
    typed text with a message tied to it ("not found", "different
    transaction", "could not be checked"). A verified reference is saved
    with `entered: true` (kept in the store, backups and the journey; only
    `true` is read back). While such a move is still waiting for its sending
    network (`source`, no delivery reference), or such a swap has no known
    result, "Change reference" reopens the form; the new reference is
    verified the same way. A read of the old reference that ends after a
    change is discarded, and a move confirmed while a new reference is being
    checked keeps its own. References this app received from the wallet are
    never offered for change. The e2e fake node can place a transaction
    signed outside the app (`placeForeign`) so the recovery specs use a
    reference the chain really holds.
205. **An Ethereum transfer whose nonce a final transaction used without its
    receipt is followed, ended or said, never left waiting (audit MON-10).**
    A wallet "speed up" or "cancel" sends another transaction with the same
    nonce under a new reference, and a dropped transaction's nonce is taken
    by the next one the wallet sends; the saved reference then never gets a
    receipt, the move stayed at "source" and blocked every new move. Now the
    sender's nonce is read once after sending (`EvmBridge.nonce`, with the
    block to start looking from: its block, else the head at that time) and
    saved as `evmNonce`. While the original reference has no final receipt,
    `EvmBridge.replacement` asks whether the sender's final transaction count
    has passed the nonce; if so it halves the range from that block to the
    final head to find the block where the count passed it, and compares that
    block's transaction with this sender and nonce with the saved call (to,
    data, value). The same call under another reference (sped up) is
    followed under that reference to delivery, with `replacement` keeping the
    original as evidence; a different call ends the move as failed with
    `ended: 'cancelled'` ("nothing moved, the fee for that other transaction
    may have been charged"), which frees the Move screen. When a final
    transaction used the nonce but which one cannot be read (a pruned or
    failing history read, no such transaction in the block), the record says
    so (`replacement.by` null), stays waiting, and the reference form opens;
    a reference typed there must be this move's call (UI-2) and carry the
    saved nonce, so an earlier identical transfer is refused. A count read
    that fails before the nonce is known to be used changes nothing, and a
    nonce the node does not know yet is asked again on the next check. Only
    the original reference is asked about, so a backup restored with a
    cancelled move reads it again from the chain. Applies to token approvals
    too. A dropped transaction whose nonce is never used again stays waiting:
    it can still be sent, and nothing proves otherwise.
206. **A staged swap that never left the wallet clears its checkpoint, and a
    restored one with no reference can be set aside (audit UI-1).** The
    checkpoint was made as soon as the swap appeared, with no reference, and
    only a confirmed move cleared it; after "Approval cancelled" and "Swap
    again" the swap form was hidden behind "Check the previous swap", whose
    check needs a reference that does not exist, and the guided routes had
    no way on. Now, when the checkpoint's own swap ends `rejected`, or
    `invalid` or `dropped` with no reference, the checkpoint is cleared and
    saved as absent, and no checkpoint is made for such a swap; the stage is
    kept, so the swap form comes back and Buy's "Continue to swap" shows
    again. A swap with a reference keeps its checkpoint: it may have reached
    the network. A restored checkpoint with no reference (the page closed
    while the wallet prompt was open) says that it was never sent if the
    wallet did not approve it, and offers "It was never sent, start again",
    which clears it without reading or sending anything; the reference form
    stays beside it for a swap the wallet did approve.

207. **A merge keeps the stored move order (review S2 M1).**
    Decision: when a save merges with what another tab stored (DECISIONS
    195), each row only the other tab has is placed just before the next row
    of the stored order that this tab also has; rows this tab has keep its
    own order. The newest move stays first, and two tabs with a move each in
    flight settle on one order.

    Why: the store's order is the tracking order (DECISIONS 143, 179) and
    the first row is the move a reload follows. Appending the other tab's
    rows let a tab that had not seen a newer move push it down, so the
    in-flight move was not followed after a reload and the Move form was
    free while it was in flight; with two tabs the order flipped on every
    poll. Sorting the store by `created` was not chosen: it would change
    backup order, and an imported row with a later `created` would take over
    the tracked slot.

    Limit (review S3 L5, the accepted S2 L4 limit): with one in-flight move
    per tab, only the first row is followed and locks Move after a reload;
    the other gets one read when the page loads. The order is stable, so
    which one is followed does not flip.

208. **A staged swap its final sending window never held is cleared (review
    S2 M2).**
    Decision: `localSwap` answers `expired` when every block of the swap's
    sending window is readable and final and none holds its reference (the
    same conclusive test `verifyByHash` gives the swap screen). "Check
    previous swap" then clears the checkpoint with the stage kept, so the
    swap form comes back, and says the swap was never included, nothing
    happened and no fee was charged. A pruned or not yet final window still
    answers pending.

    Why: DECISIONS 206 cleared only swaps with no reference. A swap dropped
    after broadcast, invalid after broadcast, or refused by the node after
    signing (which now keeps its reference, DECISIONS 202) answered pending
    for ever with no message and no way out except the plain tabs.

209. **A thrown events read is bounded, and an unreadable move can be
    checked again (review S2 M3, L5).**
    Decision: amends DECISIONS 203. When `source()` finds the sending
    transaction in a final block but reading that block's events throws (a
    node that discarded the block's state), it gets the same bounded wait as
    an empty read: within one sending window of final blocks the error is
    passed on and the next check tries again (the Move screen says the check
    could not finish); after it the answer is `unreadable` at that block. An
    `unreadable` move is still never read by itself, but its Check again
    button stays: a manual read replaces it only with a proven result (sent
    with its delivery reference, or failed), dropping `sourceBlock`; any
    other answer keeps it. `unreadable` now ranks below `delivery` in the
    stage order, so neither a read nor a two-tab merge lets it replace a
    known delivery reference, and a proven delivery replaces a stored
    `unreadable` in a merge.

    Why: a move out still at `source` behind a pruned node errored on every
    poll and locked the Move screen, the case DECISIONS 203 claimed to
    cover. Bounding a thrown read also bounds a passing read failure on an
    old block, which would otherwise end the move for good; Check again is
    the way back when the read works later (review S2 L5). `unreadable` is
    absence of knowledge, so it must not outrank a delivery reference
    (review S2 L1).

210. **A move in reads its nonce at once, and an unknown reference opens the
    reference form (review S2 M4).**
    Decision: amends DECISIONS 205. The Ethereum nonce of a move in is read
    straight after the wallet returns the reference, without waiting for the
    first poll (a failed read is retried by the regular check, and a read
    that finishes during a poll is not lost). If the nonce is still unknown
    and the Ethereum node does not know the saved reference
    `REFERENCE_UNSEEN_MS` (15 minutes) after the move was created, the move
    is marked `replacement: { original, by: null }` with no nonce: it says
    the network does not know the reference any more, that the wallet may
    have sped it up, replaced or dropped it, and opens the reference form,
    which accepts only a transaction with this move's sender, contract, data
    and value (DECISIONS 204). The move keeps being followed; if the node
    knows the reference after all, the mark is removed and the nonce is
    kept.

    Why: MON-10 only worked if the nonce was read while the node still knew
    the original reference. A transaction sped up, cancelled or dropped
    before the first poll (tab closed after approving) left the move at
    `source` for ever and blocked every move. 15 minutes is far beyond
    normal propagation; a pending transaction the node holds still answers
    by reference, so only a reference the node has never or no longer seen
    reaches the form. Without a nonce, the typed reference is matched by
    call only (review S2 L3).

211. **Absence of knowledge never replaces a known result (review S2 L1,
    L2).**
    Decision: a read answering "never sent" (`failed` with `ended: notSent`)
    does not replace a move in `delivery` whose delivery reference is known;
    a plain proven failure still does. In the two-tab Activity merge
    (DECISIONS 195) a finished row (TERMINAL_STATES) is kept over an
    unfinished copy whatever its `updatedMs`; between two of a kind the
    later one wins as before.

    Why: both answers can only come from an inconsistent node or a stale
    tab, and a finished Activity row never moves on, so a later unfinished
    copy is stale by definition.

212. **An imported file cannot say that nothing was sent (review S2 L6).**
    Decision: `ended` (`notSent`, `cancelled`) is kept only from this app's
    own store. An imported row keeps `failed` but not how it ended.

    Why: "nothing was sent and no fee was charged" is shown only on the
    app's own proof (DECISIONS 202, MON-9); a crafted or edited backup must
    not show it.

213. **one Cloudflare deploy token per network, given to wrangler only.**
    Decision: the deploy reads `CLOUDFLARE_API_TOKEN_TESTNET` or
    `CLOUDFLARE_API_TOKEN_MAINNET` (one token per network, each limited to
    its own Worker as far as Cloudflare allows), keeps it in an unexported
    variable, unsets every Cloudflare token variable before any child
    process starts, and passes it as `CLOUDFLARE_API_TOKEN` on the `wrangler
    deploy` line only. It refuses the old shared `CLOUDFLARE_API_TOKEN`, the
    other network's token alone, one token for both networks, and a deploy
    token equal to a status token. The docs drop the direnv and `export`
    recipes.

    Why: audit REL-4 (CEO decision 2026-11-17). The build, the tests and the
    guards load hundreds of packages; none of them may read a token that can
    replace the app. A token per network means a leaked testnet token cannot
    touch mainnet. Proven by test/guards/deployTokens.test.ts (stub commands
    record their environment; only wrangler sees a token). Open point for
    the CEO: whether the token page can scope Workers Scripts Edit to a
    single Worker; if it cannot, the tokens are account wide and a separate
    account for mainnet is the stronger option (docs/RELEASE.md section 1).

214. **the status file lives in KV, served by the Worker, published on its
    own.**
    Decision: `/status.json` is answered by `worker/index.ts` from the
    STATUS KV namespace of each environment (`wrangler.jsonc`
    `env.*.kv_namespaces`, `assets.run_worker_first: ["/status.json"]`),
    with no-store, CORS `*`, JSON; 404 when nothing is stored and 503 when
    KV fails, so the app fails closed. `scripts/release/status-publish.sh`
    is the only writer: app rules (configured keys, network, 24 h left),
    sequence strictly above the KV value (read, never skipped;
    `status-verify.mjs --strict-previous`) and above the file the site
    serves, a PUBLISH prompt, `wrangler kv key put`, read-back. It uses a
    separate KV-only publisher token per network
    (`CLOUDFLARE_STATUS_TOKEN_*`). The deploy no longer uploads a status
    file and refuses one in dist and the old `STATUS_FILE`. verify-live
    compares the served file with the one this Mac last published
    (`.deploy/history/<env>-status.json`).

    Why: audit REL-7 (CEO decision 2026-11-17). A halt no longer needs a
    clean tree, two builds, the tests and the guards; a code rollback cannot
    bring back an older open file; flipping the switch never ships code.
    This changes the part of DECISIONS 128 that says the Worker runs only on
    a miss: it now also runs first for `/status.json`.

    Limits written down: KV permissions are account wide, so a stolen status
    token can delete the file (fail closed) or put back an older signed file
    that has not expired (the script refuses that; the API does not). A
    Worker version from before the KV change serves its uploaded
    status.json, so a `wrangler rollback` must never go back past the first
    KV deploy (docs/RELEASE.md section 8). KV reads are edge cached for up
    to about 60 s, so a halt reaches every location within about a minute.
    The KV namespace ids are placeholders (`FILL_*_STATUS_KV_ID`) until the
    CEO creates the namespaces; deploy and publish refuse until then.

215. **Status key files are a scrypt and AES-256-GCM envelope, not PKCS#8
    with PBKDF2.**
    Decision: new status key files are an armored, versioned (v2) JSON
    envelope: scrypt N 2^17, r 8, p 1, a 16 byte salt, AES-256-GCM with a 12
    byte iv around the PKCS#8 DER, the cost parameters bound as additional
    data. A file with a lower N is refused at open; a higher N than 2^20 is
    refused (memory exhaustion). The passphrase floor is 16 characters (was
    12). Older files (PKCS#8, PBKDF2 2048 rounds) still open with a warning;
    status-sign.mjs offers a stronger copy and status-rewrap.mjs makes one
    at any time without changing the public key.

    Why: audit REL-5. The old file fell to offline guessing at GPU speed and
    two cracked files control the mainnet switch. Plain node:crypto, no new
    dependency. Never weakened: there is no switch back to the old format
    for new keys.

216. **The mainnet deploy requires a signed tag made by tag-release.sh
    before the deploy; the version id is recorded after.**
    Decision: tag-release.sh now runs before the deploy and needs no
    Cloudflare version id (optional second argument); tag-release.sh
    --record TAG ID writes .deploy/history/release-TAG.txt after the deploy
    and never overwrites a different id. scripts/release/check-tag.sh
    mainnet requires on HEAD a vX.Y.Z-mainnet tag that is annotated (not
    lightweight), made by tag-release.sh (message names this commit and
    network), signed and verifying under git tag -v, and HEAD contained in a
    remote-tracking branch. Testnet needs no tag. It is stricter than
    "signed or at least annotated": an unsigned annotated tag is refused for
    mainnet (tag-release.sh still creates one and exits 2 for testnet use).
    It does not fetch; the message says to run git fetch first.

    Why: audit REL-8. A lightweight local tag proved nothing, mainnet ended
    with two tags for one release, and the deployed commit need not have
    been pushed. Section 6a and 11 of RELEASE.md now describe one procedure.
    The deploy (deploy-cloudflare.sh step 2) runs check-tag.sh before
    anything else is built or tested.

217. **The release build compares node_modules with the lockfile instead of
    running npm ci itself.**
    Decision: build.sh and repro-check.sh (so the deploy's step 3) run
    scripts/release/lib/node-modules-check.mjs before any build: every
    non-optional locked package installed at the locked version, tarball
    address and integrity (node_modules/.package-lock.json), each installed
    package.json at the locked version, nothing installed that the lockfile
    does not list. The release procedure says to start from a fresh npm ci
    --ignore-scripts (RELEASE.md 5a).

    Why: audit REL-9. repro-check compares two builds from one folder, so it
    agrees with itself on a patched tree. Limit, stated in the script and
    the docs: an edit inside a package that keeps its version is not visible
    without reinstalling; the deploy script running npm ci itself would
    close that and is left to the deploy owner.

218. **lockfile-audit pins the tarball address to the entry's own name and
    version.**
    Decision: every locked entry must resolve to exactly
    https://registry.npmjs.org/NAME/-/BASENAME-VERSION.tgz for the name from
    its path (or its name field for an alias) and its own version; link
    entries fail.

    Why: audit REL-6. A package resolving to another package's tarball
    passed the host and sha512 checks and npm ci would install it under the
    wrong name.

219. **The dependency audit fails closed (audit gate review F1 to F6).**
    Decision: audit-check.mjs requires AUDIT_TODAY to be a real date,
    requires auditReportVersion 2, treats every severity outside info, low
    and moderate as serious, refuses a report whose totals or package
    ratings say high with no advisory behind them, runs npm audit with
    --include=dev --offline=false and without NODE_ENV and fails when the
    full run counts no dev dependencies, names every test seam that is set,
    and prints the registry error message. Only the exception expiry forces
    a review (a patched release does not fail anything by itself). The
    picomatch exception reason names all seven dev packages. The exception
    policy itself (dated, reasoned, dev only, at most 30 days, production
    never excepted, CTO decides per entry) has had no DECISIONS entry; this
    is it, and the blanket rule in decision 74 points here.

    Why: audit gate review F1 to F6, due before the picomatch exception
    expires on 2026-12-15.

    Update: the picomatch exception (GHSA-fc5q-39xc-vjpf) was removed
    2026-11-18: advisory no longer reported (npm audit shows 0
    vulnerabilities with picomatch still at 4.0.7). audit-exceptions.json is
    now an empty array.

220. **postbuild applies the same RPC override as the Vite config.**
    Decision: scripts/release/postbuild.mjs reads VITE_POLKADEX_RPC_URL the
    way vite.config.ts does (environment, then .env files in production
    mode) and builds the _headers CSP from the same overridden network, so
    the header CSP equals the meta CSP plus frame-ancestors. A mainnet build
    with the override still fails.

    Why: audit REL-10. Following the README (override in .env.local) then
    npm run check failed in release-files with a message about CSP. Release
    builds still refuse the override entirely (REL-3).

221. **lockfile-audit refuses a name field that differs from the path (no
    aliases).**
    Decision: the tarball address of a locked entry is always computed from
    the name in its node_modules path; an entry whose `name` field differs
    from that name fails, naming the path. npm aliases (`npm:<name>@<ver>`)
    are therefore not allowed; none are used today. This replaces the "or
    its name field for an alias" part of DECISIONS 218.

    Why: review S3 M1 (REL-6 not closed). `node_modules/isarray` given
    `"name": "inherits"` and inherits' address and integrity passed the
    audit, and real `npm ci` installed inherits as isarray. An attacker only
    needs a package of their own with the same version number.

222. **The mainnet tag gate trusts only the committed signers file and the
    remote main branch.**
    Decision: check-tag.sh accepts only an SSH-signed tag, verified with
    `git -c gpg.ssh.allowedSignersFile=<scripts/release/allowed-signers
    from HEAD> -c gpg.ssh.program=ssh-keygen tag -v`; GPG signatures are
    refused; HEAD must be an ancestor of `refs/remotes/main/main` (remote
    and branch fixed in the script). The signers file is committed empty;
    the release person adds their key in a reviewed commit on main
    (RELEASE.md 6a). This tightens DECISIONS 216.

    Why: review S3 M3. `git branch -r --contains` accepted a commit on any
    branch of any remote, and `git tag -v` trusted whatever the local git
    config or GPG keyring trusted, which anything running on the Mac can
    change (including a local `gpg.ssh.program` that always says "Good").
    GPG is refused rather than pinned by fingerprint to keep one mechanism.

223. **wrangler runs with --config and an environment built from nothing,
    after a check for every file and variable it would read.**
    Decision: scripts/release/lib/wrangler.sh. `wrangler_refuse` names each
    `.env` and `.env.*` file except `.env.example`, each `.dev.vars*`,
    `wrangler.json`, `wrangler.toml`, `.wrangler/deploy`, an `.npmrc` that
    differs from the committed one, and every `CLOUDFLARE_*`, `CF_*` and
    `WRANGLER_*` variable except `CLOUDFLARE_ACCOUNT_ID`; the deploy and
    the publisher run it at the start and again immediately before every
    wrangler call. `wrangler_run` starts `npx --no-install wrangler ...
    --config <repo>/wrangler.jsonc` from a subshell that unsets every
    exported variable and exports only PATH, HOME, CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN, CLOUDFLARE_API_BASE_URL (pinned to
    https://api.cloudflare.com/client/v4) and WRANGLER_SEND_METRICS=false.
    The token is never on a command line (`env -i NAME=value` would put it
    in argv, which ps shows to every user).

    Why: review S3 H1 (REL-4 not closed). A git-ignored `.env.testnet` with
    CLOUDFLARE_API_BASE_URL sent the token to another host, and
    `.wrangler/deploy/config.json` swapped the deploy config; any package in
    the build, the tests or the guards can write either, after the first
    check. Refusing is chosen over ignoring (for example `--env-file
    /dev/null`) so the person learns that something wrote the file.

224. **A Cloudflare token is never taken from the environment; the scripts
    ask for it.**
    Decision: deploy-cloudflare.sh and status-publish.sh refuse every token
    variable (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_TOKEN_*`,
    `CLOUDFLARE_STATUS_TOKEN_*`, `CLOUDFLARE_API_KEY`, `CF_API_TOKEN`,
    `CF_API_KEY`) by name. The deploy asks for the token after DEPLOY; the
    publisher asks once the file passed the app's rules, before the first
    KV read. With `TOKEN_FROM_KEYCHAIN=1` they read the macOS Keychain entry
    named like the token (`polkapool-deploy-testnet` and so on) instead.
    The token lives in an unexported shell variable and reaches only
    wrangler (DECISIONS 223). This replaces the token variables of
    DECISIONS 213 and 214. The checks that two variables hold different
    tokens (both networks, deploy and status) are gone: the script now sees
    only the one token it asks for, so keeping the four apart rests on the
    prompt naming the token and on Cloudflare's token scope.

    Why: review S3 M2. `unset` clears bash's copy only; the block the
    process started with stays readable by every program of the same user
    (a grandchild read it from /proc/$PPID/environ; macOS ps eww shows the
    same), so the build, the tests and the guards could fetch the token.
    Asking after DEPLOY means no token exists anywhere while they run.
    Re-executing the script with the variable removed was not chosen: the
    token would still sit in the first process's start block until the
    exec, and the env line needed to pass it on would show it in ps.

225. **One publisher at a time; the publish script reads KV three more
    times and an unserved publish fails.**
    Decision: status-publish.sh reads KV again right after PUBLISH and
    stops, writing nothing, if the value differs from the one the floor was
    checked against (or appeared in an empty namespace); after the write it
    reads back as before; after the site check it reads KV once more and
    fails if KV no longer holds the file it wrote. A site that does not
    serve the file after seven tries is a FAIL, except with FIRST_PUBLISH=1
    (the code live then is from before the KV Worker), which stays a WARN.
    RELEASE.md section 7 says one person publishes at a time.

    Why: review S3 M4. KV has no compare-and-set, and the prompt could wait
    for any time between the floor read and the write, so two holders could
    both succeed and leave the lower sequence in KV. The extra reads cannot
    close the race but make the loser's run end in a FAIL that names it.
    An unserved halt reported as WARN with exit 0 could be read as done.

226. **Sprint 4 UX: three choices the design left open.**
    A repeated Move error is announced again (the alert is keyed by an
    error sequence number on the snapshot), because a screen reader says
    nothing when the same text is set twice. After a route change focus
    goes to the page heading (tabIndex -1), but never on first load, and
    a deferred page takes it only when it arrives after a navigation, not
    after a load. Headings got scroll-margin-top 80px; the exact top bar
    height was not measured, so the value was generous and no token was
    added. Decision 303 replaced the margin with a check for controls
    hidden by the top bar.

    Why: spec 2026-11-17 section 12 named the behaviours but not these
    mechanisms. The 80px value needs a look at the fidelity screens.

227. **The best head past the sending window settles nothing.**
    Decision: when the best head passes sentBlock + mortality without
    inclusion, a swap or pool change becomes unconfirmed with note
    sendUnknown, not dropped. The existing settle-by-hash loop then decides
    with verifyByHash, which says "never included" only when every block of
    the window is readable and final.

    Why: audit MON-14. A reorganisation at the end of the window to a fork
    that includes the transaction was missed (watch stopped, terminal
    state). The visible line for this state is the sendUnknown copy until
    the designer gives it its own.

228. **Sell everything keeps the minimum on a wallet the network cannot
    remove.**
    Decision: with keep-alive off, a wallet with consumers above zero is
    treated as keep-alive on in the swap pre-flight and in Max
    (keepsMinimum), so the sale is refused with the keepMin message before
    the wallet. Consumers not read: the user's choice stands. The review's
    "left after" for a PDEX remainder between 0 and the minimum is 0, with
    the amount the network removes in a separate `removed` field.

    Why: audit MON-15. A remainder below the minimum goes with the wallet,
    so printing it as left after was wrong; a wallet holding pool shares or
    reserves cannot be reaped, so the same swap failed on chain and cost the
    fee. Approximation: the chain's rule is "cannot drop a provider", which
    also depends on providers; consumers above zero is the common case and
    fails closed.

229. **Before the wallet, the balance is checked against the signed call's
    limits.**
    Decision: confirm() runs the pre-flight a second time with the reviewed
    plan's limits (most it can take: amountIn or amountInMax; least it
    accepts: amountOutMin or amountOut). If only that run fails, the review
    re-opens on the fresh quote with the existing "price changed" notice, so
    the next Confirm signs limits that fit.

    Why: audit MON-16. A cheaper fresh quote hid that the balance did not
    cover the most-you-pay in the call. Re-opening (rather than refusing)
    keeps the user one click from a swap that fits.

230. **The swap result is matched on the plan's exact side.**
    Decision: readSwapExecuted takes the wanted amount (amount_in for
    exact-in, amount_out for exact-out) and returns the SwapExecuted whose
    amount equals it; none means "unreadable". The live path, the by-hash
    check (verify gains an optional `want`) and the Activity check all use
    it, and the Activity check applies the live pair rule (swapResult).

    Why: audit MON-17. With fees in USDT the fee swap emits its own
    SwapExecuted first. `who` and `send_to` cannot tell them apart (the fee
    swap's who is the signer too), so the exact amount, which the pallet
    reproduces exactly for the user's swap, is the key.

231. **The head stall limit is five block times read from the chain.**
    Decision: ChainSession.blockTimeMs() reads BABE expectedBlockTime, else
    twice timestamp.minimumPeriod, else limits.blockTimeMs (12 000).
    headStalled uses 5 x that (60 s on Polkadex). HEAD_STALL_MS is gone.

    Why: audit MON-20. The 30 s limit assumed 6 s blocks; at 12 s two missed
    heads refused Confirm. Not changed: ActivityPage's own 12 s BLOCK_MS for
    the "stuck" hint (no money effect).

232. **Pool deposit maths overflows where the pallet does.**
    Decision: mulDivChecked mirrors the pallet's u128 mul_div; the first
    quote, both share products and the empty-pool product answer Overflow
    past 2^128 - 1. planAdd returns `overflow`, which the deposit pre-flight
    shows with the existing `pool.tooLarge` message. The second quote is
    left unchecked: it provably fits when the first did.

    Why: audit MON-21. Not reachable with real balances, but an absurd
    deposit passed pre-flight and would have failed on chain for the fee.

233. **A move's source is unreadable only after two failed events reads.**
    Decision: after the sending window, a failed events read is retried
    once at once; only a second failure makes the move unreadable.

    Why: review S3 L4. Unreadable is final and stops automatic tracking, so
    one transient error must not make it. Polling unreadable rows slowly
    was the alternative; two reads keeps the state rules unchanged.

234. **status-publish's last KV read waits for a minute after the write.**
    Decision: the script records the write time and, before its final KV
    read, sleeps until STATUS_PUBLISH_FINAL_AFTER (default 60) seconds have
    passed since it. The comment no longer says both publishers cannot end
    with OK.

    Why: review S3 M4 residual. The site loop ends at once when the site
    already serves the file, so the "minute later" read could be a second
    later. KV has no compare-and-set: this narrows the race, it does not
    close it; one publisher at a time stays the rule (DECISIONS 225).

235. **A build is stamped with the commit it came from, or it is stamped
    dirty.** build.sh and ipfs-pack.sh refuse a working tree with uncommitted
    changes, a tree that is not a git checkout, and (ipfs-pack) a dist whose
    commit is not HEAD. ALLOW_DIRTY=1 is the escape hatch for a throwaway build
    and stamps `<sha>-dirty` (or `unknown-dirty`); the app's manifest reader
    accepts that stamp so the About row shows what it is. Why: audit REL-17, a
    version.json or pack record that names a commit the bytes were not built
    from. The Cloudflare path was already protected by deploy step 2; the IPFS
    path relied on a human running git status.

236. **A status file whose minCommit is not the live build is refused.**
    status-publish.sh reads the live version.json (it already did, for the
    rules warning) and refuses a body with a minCommit that neither is a prefix
    of nor extends the live commit, unless MIN_COMMIT_MISMATCH_OK=1; an
    unreadable live commit is a WARN. Why: audit REL-18, the app compares the
    commit by prefix, so such a file turns the app off for everyone. Publishing
    it after the new build is live (the normal order) needs no override.

237. **REL-21 is not done: scripts/*.mjs stay outside typecheck and
    coverage.** Checking them with `checkJs` under the repository's strict
    settings gives 347 errors (almost all missing parameter types; the rest are
    `die()` not typed as `never`, which breaks the Result narrowing in
    status-sign, status-combine and status-rewrap). Under non-strict settings it
    gives 84. Coverage cannot include cli.mjs while its tests run it as a child
    process. Recommendation: a separate sprint that renames them to .mts
    (erasable syntax is already enforced and the scripts run with
    --experimental-strip-types) and types the helpers once; behaviour tests
    exist and killed the mutations the audit tried.

238. **REL-12 stays open for the CEO's Mac.** The action SHAs in ci.yml
    cannot be checked from the sandbox (no GitHub access). Run, on the Mac:
    `git ls-remote https://github.com/actions/checkout 'refs/tags/v7.0.1^{}'`
    (also actions/setup-node v7.1.0 and actions/upload-artifact v7.0.2) and
    compare with the pinned commits; `bash scripts/release/pin-actions.sh`
    rewrites them. The two guard bypasses are closed (flow style, quoted keys,
    composite action files, container image digests; REL-12 part 2).

    Closed 2026-11-25 for main `c28384d`. The three upstream Git tags resolved
    to the checkout, setup-node and upload-artifact SHAs in ci.yml. Microsoft's
    registry returned the pinned OCI index digest for Playwright v1.64.1-noble
    (`sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f`).
    The pinning script's dry run found zero changes.

239. **`/* v8 ignore if */` in src/core/pool/plan.ts:133 and
    src/core/amm/liquidity.ts:48 against AGENTS.md rule 4 (REL-23, third bullet)
    is for the money-path reviewer.** Either the two branches get a test that
    reaches them, or rule 4 gets a written exception with the reasoning that
    they are unreachable. Not touched here (src money code is another sprint's).

240. **The source-tree secret scan has two markers.** A line carrying
    `secret-scan: test-fixture` (test data) or `secret-scan: format-header` (a
    key file's first line, used once in status.ts) is skipped; scripts/guards
    and test/guards are never scanned because they hold the patterns. The names
    CLOUDFLARE_API_TOKEN and POLKAPOOL_TEST_SIGNER are only checked in dist, as
    they are legitimate in scripts and docs. keyed-url has the same kind of
    marker for tests that feed the config validator a bad URL
    (`keyed-url: fixture`, test/ files only), and its path-key floor is 32
    characters, or 20 when the segment holds a digit, so hyphenated words in
    documentation URLs are not read as keys.

241. **Move history is capped at 500, trimmed in saveHistory, and "finished" excludes the unreadable.**
    Decision: MOVE_HISTORY_CAP is ACTIVITY_CAP (one constant). saveHistory trims the merged list with
    trimMoves: only moves in a final state other than unreadable can drop, oldest by created time first;
    the move on screen and the one just recorded are never dropped, so the list may stay over the cap
    when nothing else can go. The near-limit note counts the whole stored lists (not one account's) and
    shows from 90% of the cap.

    Why: CEO decision 2 and design 4.4. An unreadable row is awaiting a newer build, so dropping it
    would lose it; an in-flight row is still tracked; dropping the active one would leave the Move
    screen without its record.

242. **Activity: counts and paging details the design left open.**
    Decision: a row kept in view by a hand check stays shown even when it falls past the fiftieth row
    (cutRows). The count region follows typing 400 ms after the last key, a select or Clear at once.
    "Show more" focuses the first new row through a layout effect keyed to the click. The import size
    limit is one constant and the "too large" line writes it as 2 MB from the same constant. The
    history row is memoised (MoveProgress given a record never subscribes; MoveHistory reads the
    not-checked-yet list once).

    Why: design sections 2 and 4. The design fixed the behaviours, not these mechanisms.

243. **The unused-copy guard allows the err. prefix as computed, and the Status page leaves expiry
    to the status client.**
    Decision: test/guards/unusedCopy.test.ts adds the prefix err. (the error-table families) to the
    design's list of computed prefixes. The Status tick only re-reads the file row; the status client's
    own expiry refresh makes it flip. Without services the Status clock reads new Date().getTime().

    Why: the error tables build their keys at run time, so no quoted literal names them; the client
    already owns expiry and a second timer in the page would race it.

244. **MON-14: the sending window passed, result not settled, is its own note (expiryCheck).**
    Decision: when the best head passes sentBlock + mortality the swap or pool change becomes
    unconfirmed with note expiryCheck (not sendUnknown, DECISIONS 227), shown with tx.expiryCheck and
    tx.expiryCheckSecond in the progress tone (there is no wait tone). Only the settled by-hash check
    can then drop or settle it.

    Why: design 12.2 asked for "expired, nothing happened" never to show before the settled check.
    A separate note keeps the sendUnknown wording for a submit that got no answer.

245. **MON-15 splits the keep-minimum wording; MON-16's design line is not wired.**
    Decision: with keep-minimum off, a remainder above zero and below the minimum shows "0 PDEX", the
    removed note and swap.review.removedWarn instead of swap.keepMinWarn; a wallet that cannot be
    emptied gets err.cannotEmpty.main and .second in the card. review.notConfirmedMax is not added:
    DECISIONS 229 makes confirm re-open the review on the fresh quote, so "nothing was sent, go back
    and lower the amount" would mislead; the re-opened sheet already says the price changed.

    Why: design 12.1 and 12.3 against the money engineer's conditions ("use a string only on the
    code path that can prove it").

246. **Enter on the Move screen also does what "Continue to swap" does; the Move screen is created once.**
    Decision: the Move primary is always type submit; onSubmit calls review() when it opens a review
    and the staged-swap start otherwise, the same functions the click called. The lazy Move screen is
    created at module level and replaced only by replaceMoveScreen (Try again). review() on the Move
    screen is proved never to sign or submit, and an unrecognised review failure now shows
    move.routeUnchecked (design N2).

    Why: design 5.2 lists "Continue to swap" among the buttons Enter follows; N2 was conditional on
    the proof, which test/ui/moveReviewNeverSends.test.ts supplies.

247. **An activity import adds only the moves that fit; it never displaces a move already here.**
    Decision: importHistory adds at most (500 minus the moves here) new rows, newest first, and
    counts the rest as not added. They are included in "Skipped" and named on their own line,
    activity.importMovesFull, with the reason (the browser holds as many as it allows) and the way
    out (export first). Nothing already here is dropped by an import, finished or not. The whole
    import is not refused: swaps and the moves that fit still come in.

    Why: review S5 M1. Imported rows restart as in progress, so the cap trim took the room from this
    browser's own newer finished moves, with no notice. Design 4.4: nothing is hidden without saying
    so. The new line reuses the wording of activity.importUnreadableCapped and is listed for the
    designer.

248. **minCommit has one rule, the app's: the live commit starts with it.**
    Decision: minCommitMet in src/core/status/statusFile.ts is the rule; StatusClient uses it and
    status-publish.sh applies the same prefix test, with no suffix match and no "minCommit starts
    with live" match. The script reads minCommit through the app's parser (status-verify.mjs
    --min-commit) and always prints it, or "minCommit: none". The file format still allows 7 to 40
    characters; a value longer than the 12 character build commit can never be met, so publish
    refuses it unless MIN_COMMIT_MISMATCH_OK=1.

    Why: review S5 M2. A pasted full SHA passed the script and turned the app off for everyone, the
    outage REL-18 was written to stop. The test runs every shape through the script and compares
    with minCommitMet.

249. **Audit REL-16 is closed by Sprint 3; REL-11's connect-src comparison is deferred.**
    Decision: REL-16 needs no change in Sprint 5: status-publish.sh reads the sequence floor from KV
    on every publish and never skips it (FIRST_PUBLISH=1 is the only empty-KV path, and it fails if
    KV holds a file). REL-11's second half, comparing connect-src with the list computed from the
    network config, is not done here; csp-present refuses wildcard and scheme-only sources, and the
    computed comparison goes to the backlog.

    Why: review S5 L2 and L3 asked for the audit table to close with a line for each.

250. **The block time from the chain is held within a quarter to four times the configured one.**
    Decision: readBlockTimeMs clamps BABE's expected block time (or twice the minimum period) to
    3 s to 48 s for the configured 12 s. The configured value is used as is when the chain gives
    none.

    Why: review S5 L6. A node reporting a huge block time would switch the stall check off, failing
    open where it must fail closed; a tiny one would make it fire on every Confirm.

251. **The CLI scripts are type-checked in place with JSDoc (`allowJs` + `checkJs`), not renamed.**
    Decision: scripts/release/*.mjs, scripts/release/lib/*.mjs, scripts/guards/lockfile-audit.mjs and
    scripts/spikes/*.mjs stay `.mjs` and are in tsconfig.json under the same strict settings as the
    rest (no `@ts-nocheck`, no loosening). Types are JSDoc. The ROADMAP recommended `.mts`; a rename
    would change every command in RELEASE.md, TESTING-*.md and the key ceremony run sheet for no
    gain. The three d.ts shims in test/types for these scripts are gone, the tests now see the real
    types. Typing found three real defects, each fixed red then green: readCompact decoded a
    four-byte value with a stray .5 and read missing bytes as zero; the swap dry-run left out
    referenceAgeBlocks, minBalancePdex and signingIssue, so its pre-flight verdict could differ from
    the app's; the pool dry-run crashed on a pool with no shares. Pure logic in a CLI was not moved
    into lib/: the scripts are exercised by the tests that run them.

    Why: ROADMAP S6-1 (audit REL-21); the strictness of the rest of the repo is untouched.

252. **The two `v8 ignore if` branches stay, with a written exception to AGENTS.md rule 4.**
    Decision: the pallet's `ensure!(amount1_optimal <= amount1_desired)` is kept in
    addLiquidityAmounts (src/core/amm/liquidity.ts) and simulateAdd (src/core/pool/plan.ts) with an
    ignore hint, because it cannot fail where it is reached: amount2_optimal = floor(a1 r2 / r1) > a2
    gives a1 r2 >= (a2 + 1) r1 > a2 r1, so a2 r1 / r2 < a1 and its floor is below a1. An exhaustive
    small-domain test states the claim. AGENTS.md rule 4 names these two branches as the only
    exceptions.

    Why: ROADMAP S6-3, DECISIONS 239. Deleting the check would leave the replay different from the
    pallet's code for no benefit; a test cannot reach it.

253. **A withdrawal is refused when the pallet's u128 mul_div would overflow.**
    Decision: removeOverflows (shares x reserve above 2^128 - 1 on either side) makes simulateRemove
    answer `Overflow` and the withdrawal pre-flight show the existing `pool.tooLarge` message, as
    deposits do (DECISIONS 232). Not reachable with real balances.

    Why: ROADMAP S6-4, Sprint 5 review (info).

254. **REL-11 is closed: csp-present compares connect-src with the network config.**
    Decision: scripts/guards/csp-connect.mts recomputes connectSources for the network named in
    dist/version.json (with the same RPC override the build applies) and csp-present fails on any
    entry the config does not produce and on any configured endpoint that is missing, by name. A
    tree with no dist/version.json skips the comparison with a printed note, because release-files
    already fails that tree; an unreadable or unknown network fails closed.

    Why: DECISIONS 249 deferred it; ROADMAP S6-2.

255. **The Node floor is 22.12: Node 22.10 and 22.11 cannot install the locked packages.**
    Decision: engines.node is `>=22.12.0 <23` (raising decision 115's floor) and every statement of
    the floor follows it: scripts/check-runtime.sh, both CI setup-node steps, README, RELEASE.md,
    STARTUP.md, the maintainer guide, the roadmap and the testing notes.
    test/guards/nodeFloorLockfile.test.ts reads package-lock.json and fails, naming the package,
    when one that `npm ci` installs states an engines.node the floor does not meet. Optional
    packages are left out, because npm skips one whose engines or platform do not match instead of
    stopping; the one a Linux x64 install skips below 22.20, @napi-rs/lzma-linux-x64-gnu (an
    optional dependency of rollup), is loaded by neither the build nor ipfs-car. Node 22.12.0 ships
    npm 10.9.0, so the npm line of decisions 105 and 115 is unchanged.

    Why: with engine-strict, `npm ci --ignore-scripts` stopped with EBADENGINE on Node 22.10.0 and
    22.11.0, because vitest 5.1.0 needs ^22.12.0 and @axe-core/playwright 4.14.0 needs >=22.12.0,
    while every document said 22.10 was enough. Decision 115 set the floor from the npm line alone,
    and nothing compared it with the lockfile.

256. **A swap's output leaves the pool its out token minimum.**
    Decision: the swap pre-flight caps the output at the out reserve less the out token's minimum
    (poolOutLimit in src/core/amm/limits.ts: 1 PDEX for PDEX, 1 base unit for tUSDT). An exact-out
    amount above it gets the amountOutTooHigh message with that number; an exact-in quote whose
    output is above it gets the same first line and "Swap at most" the largest input that fits
    (largestInputForOut, exact over the pallet formula). Max stops at the same input. The receiving
    minimum hint offers an input only when the pool can pay its output and still keep its own
    minimum; otherwise it names the same limit. The e2e fake node refuses such a swap with
    `token.NotExpendable`. This supersedes the part of 123 that kept `ReserveLeftLessThanMinimal`
    for it.

    Why: pallet-asset-conversion 27.0.0 (polkadot-sdk stable2512) pays the output in credit_swap
    with withdraw(pool, amount_out, keep_alive = true), so Preservation::Preserve: the pallet's own
    check refuses an amount above the reducible balance (the reserve less the minimum) with
    `TokenError::NotExpendable`. The swap path has no `ReserveLeftLessThanMinimal`; only
    remove_liquidity has. The app capped exact out at the reserve less 1 base unit and exact in not
    at all, so with the pool at 2,227.222222222222 PDEX a request for 2,227 PDEX passed the
    pre-flight and failed on chain after the fee was paid, and the message offered
    2,227.222222222221 PDEX where 2,226.222222222222 is the most. The tUSDT side is unchanged: its
    minimum is 1 base unit.

257. **The swap result is matched on the signer, the pair and the exact side (S8-2).**
    Decision: readSwapExecuted with a wanted swap takes only a SwapExecuted whose `who` and
    `send_to` are the signer's 32-byte key (Polkapool always sends to the signer), whose path
    starts and ends with the plan's pair, and whose exact side (amount_in for exact-in,
    amount_out for exact-out) equals the plan's amount. When more than one event still matches,
    their order decides: a fee paid in an asset swaps asset to PDEX before the call and swaps a
    refund PDEX to asset after it, so a plan selling for PDEX takes the last match and a plan
    selling PDEX the first; a tie for any other pair is unreadable. The live path and the by-hash
    check use the signer of the record; the Activity check decodes the record's account and asks
    for no result (outcome only, no amounts saved) when the key, the pair, the exact amount or
    the USDT asset is unknown. An account that does not decode matches nothing. This extends 230.

    Why: roadmap S8-2 and the Sprint 5 review (info on MON-17). The fee swap of an older
    pallet-asset-conversion-tx-payment is by and to the signer on the same pair, so a fee swap
    whose amount equals the plan's exact amount would have been shown as the result. Runtime 394
    (polkadot-sdk stable2512) reports its fee and refund swaps as SwapCreditExecuted, which has
    no account and is never read here; the order rule covers a runtime that reports them as
    SwapExecuted. `feeInUsdt` stays off; no screen changes.

258. **CheckMetadataHash mode 1 for a named wallet only, with the hash from @polkadot-api/merkleize-metadata (S9-2).**
    Needs a review before enabling: the dependency and the signing change are both money
    path. No wallet is on the list until that review is done and the chain team confirms the
    runtime is built with the metadata-hash feature (a test pins both lists empty).
    Decision: `features.metadataHashWallets` (extension keys, empty on every network) names the
    wallets that sign only with mode 1. For such an account `swapSession.send` and the bridge's
    send and sell batch pass `submit()` a `metadataHash` source; `submit()` awaits it before
    anything else, and on any failure emits `sign.MetadataHash` (spent nothing, the
    unknown-extension copy) with the wallet never asked. Otherwise the signAndSend options are
    exactly the mode 0 options (tested with toEqual). `chain/metadataHash.ts` computes the
    RFC-0078 hash from `api.runtimeMetadata` as the node served it, v15 or later only (RFC-0078
    hashes the v15 type order, which differs from v14's: v14 is refused, never converted); token
    decimals and symbol from the node's chain properties (refused when absent); spec name, spec
    version and the address format are passed so the library refuses a mismatch with the
    metadata. One hash per loaded metadata object; failures are not cached.
    Library: @polkadot-api/merkleize-metadata 1.3.2, exact pin, MIT (its five dependencies are
    MIT and pinned exactly by it: substrate-bindings 0.21.2, metadata-builders 0.15.2, utils
    0.4.0, @noble/hashes 2.4.0, @scure/base 2.4.0; scale-ts 1.6.1 was already in the tree).
    Maintained by the polkadot-api team. Loaded only by dynamic import inside `metadataHashOf`,
    so it is a separate chunk outside the first load (swap-first-load and bundle-budget pass).
    Validation: the spec 393 hash 0x4d22d65c...6969704 was computed outside the repository by
    the Rust reference implementation (the `merkleized-metadata` crate through its WASM wrapper
    merkleized-metadata@0.1.0) from the fixture's v15 metadata; the app gives the same from v15
    and from the v16 it loads, and the e2e fake node, holding that reference hash as the
    runtime's own, accepts the app's mode 1 swap, pool add, bridge send and sell batch and
    refuses a wrong hash or a runtime without one (BadProof).
    Why: roadmap S9-2; Nova over WalletConnect reportedly signs only with mode 1. Own code was
    rejected: RFC-0078 (type transformation, enum splitting, leaf order, BLAKE3 tree) is easy to
    get subtly wrong, and a wrong hash fails only on the live node; the library is the one other
    wallets use, and it agrees with the Rust reference here. Not done: no spec 394 vector,
    because the 394 fixture has only the v14 metadata; fetch 394's v15 or v16 metadata (or read
    the hash the runtime was built with) and add it before any wallet goes on the list.
259. **Two copies of @noble/hashes in the lockfile are expected: 1.8.0 (the direct pin) and 2.4.0 (one subtree).**
    `npm ls @noble/hashes` shows 1.8.0 for the direct dependency (package.json) and for everything
    under @polkadot/util-crypto 14.0.3 (@noble/curves 1.9.7, @scure/sr25519 0.2.0) and
    @polkadot/api 17.0.2 (through @polkadot-api/substrate-bindings 0.6.0), all deduped to the one
    copy. The only package that resolves 2.4.0 is @polkadot-api/substrate-bindings 0.21.2, which
    @polkadot-api/merkleize-metadata 1.3.2 (decision 258) pins itself; it is loaded only by the
    dynamic import in `metadataHashOf`, so 2.4.0 reaches the separate metadata-hash chunk and
    nothing in the first load. Both copies are intended; the lockfile audit should not be read as
    a missed dedupe.
    Why the direct pin stays at 1.8.0: it is the version the signing and address code and the
    polkadot-js packages already resolve to, and a bump to 2.x would change the hash primitives
    under account and signature handling for no feature we use; a 2.x API change inside the
    metadata-hash subtree is contained by its own pin and by the Rust reference vector in 258.
    Do not force a single copy with an override: it would run merkleize-metadata on a major
    version its authors did not test, and a wrong hash fails only on the live node.
    Revisit when @polkadot/util-crypto or @noble/curves move to @noble/hashes 2.x (then move the
    direct pin with them and expect one copy), when merkleize-metadata moves to 1.x or is
    dropped, and at every dependency bump: re-run `npm ls @noble/hashes` and update this entry
    if the set of packages or versions changes.

260. **A wallet's own signed transaction must keep the account, era, tip, nonce, fee asset and call it was asked to sign, or it is not sent, the hash on record is the hash of the bytes sent, and the era is counted from the block the library signed at (test gap 1).**
    Decision: `submit()` hands the library a checked signer (`checkedSigner`, `src/chain/submit.ts`).
    When the wallet returns `signedTransaction` (the app asks for it with `withSignedTransaction:
    true`), the bytes are decoded with the connected runtime's registry and compared with the
    payload the wallet was given: account, era, tip, nonce, fee asset and call. A difference, or bytes that
    do not decode, throws inside the signer, so the library stops before it submits anything, and
    the screen shows `sign.WalletChanged` (`err.walletChanged.main`). A transaction that keeps them
    is sent as it is, and the hash on record (the tracker, Activity, the by-hash check) is the hash
    of those bytes. The library's own `txHash` is the hash of its copy signed again with the
    `signature` field the wallet reported, and is used only when the wallet returned no
    transaction. The fields are copied before the wallet is handed the payload, since a wallet
    may edit that object in place, and a runtime without ChargeAssetTxPayment has no fee asset
    field, which is the native fee, as the library reads it (review of #86). The account is
    compared by its bytes, so a wallet that switched accounts during the approval is refused even
    when both accounts have the same nonce, and the same account under another SS58 prefix is not.
    The library reads its own signing header after the app reads the head, so the era can start
    later than that read. Before the wallet is asked, the first block of the era in the payload
    becomes the record's `sentBlock` (`onSentBlock` is called again), and the live era check and
    the by-hash check, also after a reload, count from it. For a raw-only wallet, the app reads
    this same payload and passes the SDK's bare signing bytes to `signRaw`. An immortal payload
    (a chain at its first block) keeps the app's own read. The fake node checks mortality at
    the height of the block it will produce. The last valid block is one before the era's death.
    Why: test gap review of 25 Nov 2026, row 1 and note A. The library checks the call only. On
    the fake chain a wallet-made transaction with no expiry was sent as it was, and after 64 blocks
    with the node holding it the app said "The network dropped this. Nothing happened and no fee
    was charged." and "Try again." The node then included it and the swap went through. With the
    era held to the one reviewed, the era check (`eraExpired`) and the sending window of the
    by-hash check hold for every transaction the app sends, so "dropped" is said only after a
    transaction's own era has closed. A wallet whose `signature` field differs from the signature
    inside its transaction (sr25519 signs differently each time) made the app record a hash that
    is never on chain. Now the live tracker reads no events for it and says it is checking, and
    the by-hash check settles it with the hash of the bytes sent.
    The original comparison omitted the CheckMetadataHash mode and hash (decision 258).
    Update for #210. Compare the mode byte in the returned extrinsic with the requested mode
    captured before calling the wallet. The metadata hash itself is additional signed data
    and cannot be read back from the extrinsic. Both mode 1 wallet lists stay empty pending
    qualification in #109. `test/chain/signingExtensions.test.ts` covers both matching modes
    and refusal in both directions before submission to the fake node.
    Which real wallets return a
    signed transaction, and with what era or tip, is not known yet (gap row 22). The Move screen
    shows its general failure text for this code.
    Rejected: asking for a signature only (`withSignedTransaction: false`), because wallets that
    compute the metadata hash return a signed transaction.
    Tests: `test/chain/submit.test.ts` (each field, bytes that do not decode, and a wallet that
    edits the payload it was handed, or one from another account with the same nonce, refused
    before the library sends, a faithful one sent, also on a runtime without ChargeAssetTxPayment
    and for the same account under another SS58 prefix, and the watch and the record counting from
    the era the library signed), `test/e2eSupport/fakeNode.test.ts` (the real api
    against the fake node: a transaction with no expiry held past 64 blocks is refused and never
    called dropped, and one whose reported signature differs is found by the hash of its bytes,
    and the node's hold also holds a transaction it queued before and includes it once on
    release, and with blocks produced between the two head reads a retry is offered only once
    the transaction can no longer land).

261. **The SIGN confirmation resumes the terminal after the passphrase prompt paused it.**
    First real status signing, on a key holder's Mac (Node 22): the script printed the summary,
    took the passphrase, printed "Type SIGN to sign it: " and Node exited at once with "Detected
    unsettled top-level await" in status-sign.mjs; nothing was written. Cause: `askHidden` ends
    with `stdin.pause()`, and `askConfirm` only added a `once('data')` listener. A stream that was
    paused explicitly stays paused when a data listener is added, so no handle kept the event loop
    alive. The same order occurs in the legacy REWRAP prompt of status-sign (passphrase, REWRAP,
    new passphrase, SIGN); status-keygen and status-rewrap call only `askHidden` and
    `askNewPassphrase`, so they were not affected.
    The first signing was done with `--yes` (the summary and body sha256 were read and compared by
    phone first), which skips the typed word. Fix: `askConfirm` calls `stdin.resume()` before
    listening and pauses again once answered. No flag, prompt text or documented step changed.
    Tests drive the prompts with a fake terminal and the real keygen and sign scripts on a pseudo
    terminal (test/unit/cliPrompts.test.ts, test/guards/signPty.test.ts).

262. **A signed status file has no expiry: the 2-of-3 signed switch stays, for halting and reopening only (test gap 8, CEO decision 2026-11-26).**
    Decision: the status body has no `expiresAt` (a body signed before still carries one, below),
    `verifyStatus` and `mayStart` have no expiry check, and the networks' `status.maxValiditySeconds`
    is gone. The app takes the newest signed file by sequence, and a browser keeps its stored floor
    (the highest sequence it has verified), as before. An intent with `expiresAt` is refused by
    name, `status-verify.mjs` has no `--min-hours`, and `status-publish.sh` no longer asks for time
    left. Its sequence floor stays: it refuses a file whose sequence is not above the one in KV or
    on the site, and the very same file again writes nothing. `docs/RELEASE.md` has no routine
    re-signing: the holders sign only to halt or to reopen. The Status page says when the file was
    issued instead of when it expires.
    Files signed before this decision carry `expiresAt`, the testnet's live file among them.
    `parseStatusBody` still accepts the field (unix seconds), never compares it with the clock and
    leaves it out of the parsed body, so such a file keeps working after that time. The signatures
    still cover it: they are checked over the exact text that was signed, never over a body rebuilt
    from its fields. `status-verify.mjs`, `status-combine.mjs` and `status-publish.sh` read files
    through the same parser and `verify-live.sh` compares bytes, so all of them take both forms. New
    files are signed without it (an intent with `expiresAt` is refused, above). Refusing the field
    instead would have closed new swaps for every visitor on the first read after the deploy.
    Why: the CEO on 26 Nov 2026, paraphrased: an expiring file is not practical. If I forget to
    sign, the whole swap as a product fails. I recommend to disable it and keep only the on/off
    switch, as it is too much dependency on me. A file that expires turns new swaps off for
    everyone when nobody re-signs in time, so the product depended on the holders' rhythm. The
    same decision overrides a monthly or quarterly expiry that was offered.
    Accepted risk: the floor lives in each browser. A browser that saw a halt refuses an older open
    file, but a first visit, a private window or cleared storage has no floor. A token holder who
    puts an older open file back in KV directly, past `status-publish.sh`, reopens new swaps for
    new visitors until a newer file replaces it, and with no expiry that window has no end.
    Accepted on 26 Nov 2026, and written down by `test/chain/statusClient.test.ts` 'first visit
    after a halt: an older open file put back by a token holder is accepted'.
    DECISIONS 264 closes it at the next deploy: a release carries a minimum sequence, raised to the
    halt file's sequence after a halt.
    Rejected: a 72 hour file re-signed every 48 hours, a twice weekly re-sign, a monthly or
    quarterly expiry, and keeping 7 days.
    Tests: `test/unit/status.test.ts` 'a status file has no expiry', `test/chain/statusClient.test.ts`
    'an open file signed long ago keeps swaps open, refresh after refresh, until a newer file closes
    them' and the accepted risk above, `test/unit/releaseStatus.test.ts` 'an intent has no expiry',
    `test/unit/config.test.ts` 'status files have no validity window on either network',
    `test/unit/statusView.test.ts` 'fileView says when the file was signed, and no expiry',
    `test/guards/statusPublish.test.ts` (a file signed long ago is published, an older open file put
    back after swaps were switched off is refused, a different file with the same sequence is
    refused), `e2e/statusExpiry.spec.ts` (an open status page stays open a day later), and for the
    files signed before: `test/unit/status.test.ts` 'a file signed before the change still carries
    expiresAt', `test/chain/statusClient.test.ts` (it opens swaps after its time and its floor holds,
    also from a browser's stored copy), `test/ui/signedStatus.test.tsx` (the testnet's sequence 1
    file exactly as served, with the real keys, past its time), the 'files signed before the
    change' tests in
    `test/unit/releaseStatus.test.ts`, `test/guards/releaseScripts.test.ts`,
    `test/guards/statusPublish.test.ts` and `test/guards/verifyLive.test.ts`, and
    `e2e/chaos.spec.ts` (new swaps stay on).

263. **The app ignores a status file's minCommit: a deploy never needs a new signed file (CEO decision 2026-12-03).**
    Decision: `StatusClient` no longer compares `minCommit` with the build's commit, so the
    "update required" state, its copy and `minCommitMet` are gone. `parseStatusBody` still reads
    `minCommit` (7 to 40 lowercase hex characters) and the signatures still cover it, but nothing in
    the app enforces it. An intent with `minCommit` is refused by name, like `expiresAt`, so a new
    file never carries it. A file signed before may: only builds from before this decision enforce
    it, and they show "update required" to everyone unless their commit starts with it. So
    `status-publish.sh` warns when the file's `minCommit` does not match the live build and publishes
    anyway (`MIN_COMMIT_MISMATCH_OK` is gone). This replaces DECISIONS 236 and 248 for the app.
    Why: the testnet's live file (sequence 1, 28 Nov) pins `b3b63d000821`, so the deploy of
    `a7e32ec` paused new swaps for everyone (#142). With an exact pin every deploy needs a new signed
    file, the routine signing DECISIONS 262 ended. On 3 Dec 2026 the CEO chose to reopen the testnet
    on that file, as signed, once this release is live.
    Tests: `test/chain/statusClient.test.ts` 'a minCommit is never enforced' and 'the testnet sequence
    1 file, exactly as served, verifies with the real keys and opens swaps before and after its
    expiresAt', `test/ui/signedStatus.test.tsx` (that file on b3b63d0, a7e32ec and 166a0a9 builds),
    `test/guards/statusPublish.test.ts` REL-18 and review S5 M2 (a mismatch warns and publishes),
    and `test/unit/releaseStatus.test.ts` 'an intent that still has minCommit is refused with its own line'.

264. **Each release carries a minimum status sequence per network (`status.minSeq`): a file below it is a rollback on every read, which closes the accepted risk of DECISIONS 262 with a deploy (issue #161).**
    Decision: the networks' `status` section has `minSeq`, a whole number, 0 or more, next to the
    keys (0 on the testnet and on mainnet for now); `validateConfig` refuses anything else.
    `verifyStatus` takes it and refuses a file whose sequence is below it as a `rollback`, so the
    floor is the higher of the browser's floor and the release `minSeq`. `StatusClient` passes it
    when it checks every answer inside the floor transaction of DECISIONS 266, so a first visit, a
    stored floor in IndexedDB or the localStorage copy below it, and a fetched file below it all
    keep new operations off. `minSeq` never enters the stored floor, which holds only signed files.
    The Status page shows the existing rollback line, now worded "older than one already seen, or
    older than this version of the app accepts", since a first visit has seen nothing (review L5).
    `status-verify.mjs` (and so `status-publish.sh`) refuses such a file by name with this
    checkout's value, before the token is asked for.
    The guard `status-min-seq` imports the config module of this tree, of every release tag
    (`v[0-9]*`) reachable from HEAD and of the merge base with the main branch (each extracted with
    `git archive`), and fails when a network's value is lower than the highest of them, naming that
    tag or the merge base. Every tag, not the nearest: a hotfix tagged from an older release and
    merged back is nearer than the release that raised the value (review L1). A value in this tree
    or in a reference that is not a safe whole number, 0 or more, fails by name (review L4); a
    commit from before this decision has no field and counts as 0; finding no tag and no main
    branch fails. CI checks out the full history and the tags for it.
    No test pins the value (review M1): the unit, UI and e2e tests that use the configured testnet
    follow it (the served sequence 1 file opens swaps while `minSeq` is 1 or less and is a
    rollback above that; the e2e status fixtures sign `max(1, minSeq)`; the e2e floor test counts
    up from it), and the tests of behaviour pin their own `minSeq`. So the raise in
    `docs/RELEASE.md` section 7a is one line in `src/config/networks.ts`, and the deploy's own test
    step passes with it.
    `docs/RELEASE.md` section 7a: after a halt, or when the status token may be stolen, raise that
    network's `minSeq` to the halt file's sequence, deploy, and roll the status token; reopening then
    needs a file above it. Section 7b: two holders sign a halt intent now (all switches false,
    message "investigating", sequence 1000 on the testnet, `issuedAt` now) and the release person
    keeps the combined file, which holds no secret, so a halt is one `status-publish.sh` run by one
    person with the token.
    Why: DECISIONS 262 accepted that the rollback floor lives only in each browser: a token holder
    who puts an older signed open file back in KV, past `status-publish.sh`, reopens new swaps for a
    first visit, a private window or cleared storage, with no time limit now that files do not
    expire. A floor built into the release ends that window at the next deploy, needs no signing
    and no expiry, and a deploy needs no new signed file (DECISIONS 263). It lives in the code, not
    next to the file, because whoever holds the token controls everything served from KV.
    Limits: until the deploy that raises it, the risk of DECISIONS 262 stands. A rollback of the
    code to a release from before the raise carries its lower value (section 8 says so). The guard
    is a pull request gate, not a deploy gate (review L2): on main itself, and at deploy time when
    the release tag is on HEAD, both references are HEAD and the check compares HEAD with itself.
    A clone with only HEAD passes when a main branch ref points at HEAD (review L3); it fails only
    when there is no release tag and no main branch ref. A later step could have the deploy read
    the live build's commit and refuse a lower `minSeq` than that commit's.
    Tests: `test/unit/status.test.ts` 'a minimum sequence built into the release (minSeq)',
    `test/chain/statusClient.test.ts` 'first visit below the release minSeq', 'a file at the release
    minSeq', 'a floor stored in IndexedDB / localStorage' and the two sequence 1 file tests (the
    one named in DECISIONS 263 now follows the configured value), `test/ui/signedStatus.test.tsx`
    'a first visit below the release minSeq', `test/unit/config.test.ts` 'status.minSeq',
    `test/unit/releaseStatus.test.ts` 'refuses a file below this release minSeq by name',
    `test/guards/statusPublish.test.ts` 'the release minSeq', `test/e2eSupport/e2eSupport.test.ts`
    'every signed fixture carries sequence max(1, minSeq)', and `test/guards/statusMinSeq.test.ts`
    (the guard, with the L1 hotfix tag and the L4 values).

265. **Guards that read file contents must not depend on grep's binary-file message; text files are read as text, binaries are skipped by the content guards and read as text by the secret scans.**
    On a Mac (BSD grep) `scripts/release/deploy-cloudflare.sh testnet` failed at the unit tests:
    the `dashes` guard printed "Binary file docs/release-evidence/138/12-status-unknown-message-320-full.png matches"
    on STDOUT, which it reads as a finding, because that screenshot holds the bytes of a dash by
    chance. GNU grep 3.5 and later send that message to stderr, so Linux and CI passed. Rule: a
    guard never relies on what grep says about a binary file. Content guards (`dashes`,
    `keyed-url`, `config-literals`, `core-purity`, `ignore-hints`, `no-ts-directives`,
    `sdk-confinement`) pass `-I`, which both greps support, so a binary is skipped and every text
    file is still read. The secret scans (`no-secrets` on the source tree and on the built site,
    `no-dev-bypass`, `no-test-signer`) pass `-a` with `LC_ALL=C` instead: they read a binary as
    text, so a token hidden behind a NUL byte is still found, and it is reported as a normal
    `file:line` finding on every grep. A random image matching a token pattern is negligible
    (the real tree and a real build pass). `internal-names` already used `-a` and is unchanged.
    `history-secret-scan` is unchanged: it reads `git log -p` output with `grep -a`, and git
    prints "Binary files differ" for a binary instead of its bytes, so it never sees binary
    content and has no binary-file message to misread; a secret committed only inside a binary
    stays outside that scan, as before. Tests put a stub `grep` that behaves like BSD grep first
    on PATH (`test/guards/binaryFiles.test.ts`), so the failure shows on Linux. Decisions 262 and
    263 cover signed status files. Decision 264 was reserved on another branch when this was
    written, so the gap-free check in `test/guards/qualityDocs.test.ts` allowed that gap; 264 has
    since landed and the check holds no gap.

266. **The status floor lives in IndexedDB: one read-write transaction per read reads it, checks the answer and writes a higher floor, for every tab and process of a browser, and a read that cannot reach it authorizes nothing (third, fourth and fifth reviews of #143).**
    Decision: I moved the rollback floor, the highest signed status file a browser has verified,
    from localStorage to IndexedDB: database `polkapool-status`, store `floor`, one record per
    network holding the signed file's text (`src/chain/statusFloor.ts`). Each read of the status
    file runs one read-write transaction. It reads the record and takes as the floor the highest
    of that, the floor in the tab's memory, the localStorage copy and the answer itself when its
    schema, network and 2 of 3 signatures check out. It checks the answer against that floor with
    the message keys the app has copy for and the device's clock, refuses it as a rollback when a
    signed file it holds carries other bytes at the answer's sequence, and writes a higher
    sequence or new evidence of a dispute. A disputed record keeps both signed files. Each is
    authenticated again on reload, and the sequence stays closed until a higher signed file
    arrives. All of that runs inside the transaction with no await and
    changes nothing. The answer counts for `allows()` only after the transaction's complete event,
    and memory takes the floor then.
    A browser that cannot read the shared floor cannot swap. When the browser has no IndexedDB,
    when the open, the read or the commit fails, or when the open or the transaction runs out of
    its time, the read authorizes nothing and closes new operations, whatever the tab's memory and
    the localStorage copy hold. A floor that cannot be read is no evidence that no higher sequence
    exists: another tab may have committed a halt the tab never saw (second reviewer on #143). An
    authenticated answer still raises the floor in memory and the localStorage copy, so neither the
    tab nor a reload forgets a halt it fetched, and that raise authorizes nothing (review of #143).
    The Status page says why ("This browser could not read or save its
    copy of the status file, so new swaps and pool changes stay off. Reload the page, or try another
    browser."), and the next read tries again. This is stricter than the first-visit risk
    DECISIONS 262 accepts, and a browser that blocks storage for the app cannot swap at all.
    Freshness counts from the moment the request starts, not from the commit, so an answer whose
    commit takes `STATUS_REFRESH_MS` (30 s) or longer authorizes nothing, and the next swap fetches
    again. A verified read schedules its next poll at the original request's 30 s deadline.
    An unverified read waits 30 s before retrying. DECISIONS 275 moves both to 20 s, inside the same
    30 s limit (issue #153).
    The open and the transaction each get `FLOOR_LIMIT_MS` (5 s). An open that answers later is
    closed at once, and a transaction still waiting is aborted, so neither decides or writes late.
    A transaction already committing when its time runs out can still write its floor, which is
    never lower than the record.
    Each read opens its own connection and closes it after the transaction, so a connection the
    browser dropped is never used again.
    Why: IndexedDB runs the read-write transactions on one store one at a time, across tabs and
    browser processes. localStorage has no lock across processes, so two processes could both read
    the older sequence before either wrote, and a stale tab could put an older open file back over
    a halt another tab had stored (review of #143). Now the later transaction reads the halt the
    earlier one committed, refuses the older answer as a rollback and writes nothing. An answer
    counts only after a commit, so an aborted write authorizes nothing, and two signed files with
    other bytes at one sequence close the gate until a higher sequence (fourth review of #143). A
    floor raised in memory after a failed read is checked against the record like any other, so a
    record with other bytes at that sequence still closes the gate.
    A stored file or an answer raises the floor when its schema, network and signatures check
    out, whatever its message key or date, so an upgrade that retires a key keeps a halt's
    sequence, and an answer refused for its key or for a date ahead of the device still refuses
    older files afterwards. Authorizing still refuses a message key the app has no copy for and a
    date ahead of the device. `verifyStatus` takes `knownMessageKeys: 'any'` for the first and the
    key set for the second, and each call names its choice.
    Migration and rollback: the localStorage key `polkapool:v1:<net>:signedStatus` still counts as
    a floor inside the transaction, so the floor an older build kept moves into IndexedDB on the
    first read. The client also mirrors a higher sequence or a newly observed dispute there.
    The primary signed file keeps its original shape for older builds. Current builds also
    authenticate the optional second signed file in the `conflict` field. That copy
    never authorizes a read on its own. A format change of the floor takes a new database name,
    never a new version, so an open tab never blocks another's open.
    Tests: `test/chain/statusFloor.test.ts` (the IndexedDB store through fake-indexeddb 6.2.8, an
    exact devDependency: one record per network, a write seen only after the commit, a decide that
    throws aborts and writes nothing, two connections lose no write, no IndexedDB or one that
    cannot be opened fails the update, and an open or a transaction that never settles fails at
    `FLOOR_LIMIT_MS` and not before, on fake timers, with nothing decided or written late),
    `test/chain/statusClient.test.ts` 'two processes: the other one reads the committed halt in its
    transaction, refuses its older answer and writes nothing', 'an answer counts only after its
    transaction commits', 'a transaction that does not commit fails closed and writes nothing',
    'the floor an older build kept in localStorage still counts', 'a read that cannot reach the
    shared floor fails closed after another tab committed a halt' (with a stale localStorage copy
    and with none), 'a browser whose IndexedDB is missing or never answers fails each read closed',
    'an answer whose commit is held past the freshness window allows nothing until a new fetch',
    'an aborted write authorizes nothing', the tests that 'a halt this tab fetched but could not
    commit' still refuses the older open file, with no localStorage and after a reload, 'what a
    failed floor read keeps never authorizes', 'signed files with other bytes at one sequence, in
    the record and the localStorage copy, close the gate until a higher one', 'an authenticated
    answer refused for' a retired key or a future date 'authorizes nothing and raises the floor'
    and 'a halt stored in IndexedDB' (and localStorage) 'whose message key this build retired keeps
    its floor', `test/unit/status.test.ts` 'schema problems' (`'any'` still checks the signatures
    and the network), `test/ui/signedStatus.test.tsx` 'a reload keeps the halt the shared floor
    holds, with nothing in localStorage' and 'a browser with no IndexedDB keeps new operations off,
    and the Status page says why', `test/ui/m6Status.test.tsx` (the line for every reason), and
    `e2e/statusFloor.spec.ts` (two pages in Chromium: a late answer in one page is refused against
    the halt the other committed, and a reload keeps the halt, with localStorage cleared before
    each read, and a browser without IndexedDB keeps new operations off and says why).

267. **The deploy writes the unit-test output to a temporary file and moves it to `.deploy/logs/test.log` when the tests end (REL-22 race).**
    `test/guards/releaseScripts.test.ts` 'REL-22' snapshots every file under the real checkout's
    `.deploy` with its mtime before and after two refused deploys. During a real
    `deploy-cloudflare.sh testnet` the outer run kept appending to `.deploy/logs/test.log` while that
    test ran, so the mtime differed and the test failed on the CEO's Mac. Chosen: the script makes
    the file with `make_tmp` (outside `.deploy`, TMPDIR rules of `lib/tmp.sh`), runs `npm test`
    into it and moves it to `.deploy/logs/test.log` afterwards, pass or fail (the tail and the log
    path shown on failure are unchanged). The test stays strict, so REL-22 holds during a deploy.
    Rejected: excluding `test.log` in the test (it would hide a real write to that file by a
    refused deploy). `repro.log` and `guards.log` need no change: no unit test runs while they are
    written (repro-check only builds, the guards are shell scripts).
    Tests: `test/guards/deployTokens.test.ts` 'the unit-test log is not written inside .deploy while
    the tests run (REL-22 race)'.

268. **Every failure of the faucet Worker writes one structured log line with a fixed reason code, and testnet turns Workers Logs on (faucet unavailable on testnet).**
    Context: on swap-testnet.polkadex.ee the page showed "amounts and limits are unavailable"
    and every request failed, and all causes gave the same 503, so nobody could tell a
    refused request, a challenge page or a missing secret apart. Chosen: `faucetLog` in
    `worker/index.ts` writes `faucet {"reason":...}` with `console.warn` for each failure
    path (codes in docs/TESTNET-FAUCET.md), the upstream content type and, for a non-JSON
    body, its first 80 characters with whitespace collapsed. The key, the header, the visitor
    IP and the full address are never logged (at most 6 address characters) and are scrubbed
    from upstream text. Browser responses are unchanged. `wrangler.jsonc` sets
    `env.testnet.observability.enabled: true` (it was off); mainnet is untouched. That file
    is part of the Worker fingerprint, so this needs a new testnet release.
    Rejected: reading the status from the browser now (needs the upstream CORS answer, which
    could not be checked; the exact change is written in docs/TESTNET-FAUCET.md).
    Tests: `test/unit/faucetDiagnostics.test.ts` (removed with the relay; the observability
    checks are in `test/unit/workerLogs.test.ts`). Superseded by decision 278 for the relay:
    there are no faucet log lines any more.

269. **The faucet upstream base is the testnet Worker var `FAUCET_API`, on a proxied hostname, validated where it is used (faucet 502 inside Cloudflare).**
    Context: the Worker's fetch to `https://polkadex-testnet.polkadex.ee/faucet/v1` (a code
    constant) was refused inside Cloudflare in about 1 ms, so the browser got 502 and the
    faucet operator saw nothing. That name is DNS-only in the same zone as the Worker's
    custom domain. Chosen: a new proxied name `faucet-testnet.polkadex.ee` for the same
    server, serving only `/faucet/v1/`, and the base moved out of the code into
    `wrangler.jsonc` `env.testnet.vars.FAUCET_API` (a host, not a secret; mainnet has none and
    its faucet route stays 404). The Worker accepts the value only if it is https, a host
    under `.polkadex.ee`, no port, exactly `/faucet/v1`, no credentials, query or fragment;
    otherwise `status_not_configured` or `drip_not_configured` (the var name only) and a 503.
    DNS and nginx are done by a person (docs/TESTNET-FAUCET.md). Rejected: keeping the
    constant (a host change would need a code change), and trusting any value of the var.
    Tests: `test/unit/faucetUpstream.test.ts` (removed). Superseded by decision 278: the base
    is the testnet network config's `faucetUrl`, called from the browser, and the var is gone.

270. **Production stores no Cloudflare invocation logs; only the Worker's own trimmed console lines are kept (CEO, 2026-12-06).**
    Context: Workers Logs invocation logs record each visitor's full IP, location and request
    headers, including the full wallet address. Chosen: `env.mainnet.observability` is
    `{"enabled": true, "logs": {"enabled": true, "invocation_logs": false}}` (the schema of the
    pinned wrangler 4.153.0 accepts `logs.invocation_logs`), so the console lines of
    `faucetLog` (DECISIONS 268) are kept and invocation logs are not. There is no top-level
    `observability`, which an environment would otherwise inherit. Testnet is unchanged
    (the CEO asked for production only): it still keeps invocation logs. The file is part of
    the Worker fingerprint, so this needs a new mainnet release.
    Tests: `test/unit/workerLogs.test.ts` (moved from `test/unit/faucetDiagnostics.test.ts`).

271. **Testnet is deployed from GitHub Actions by a manual button, after the CEO approves the run in the GitHub Environment "testnet"; the job that holds the token only uploads the release the verify job built, with wrangler installed alone (CEO decision 2026-12-06; second review of the same day).**
    Numbered 271: 269 (faucet host) and 270 (mainnet logs) are earlier entries.
    Chosen: `.github/workflows/deploy-testnet.yml`, `workflow_dispatch` only, no inputs, main only
    (a first step fails any other ref; the Environment allows only main; the script checks
    `GITHUB_REF`), `contents: read`, one run at a time and never cancelled, every action pinned
    by commit SHA. Job `verify` (no secret, no environment): `npm ci --ignore-scripts`,
    `npm run check`, `repro-check.sh` for testnet, then `release-artifact.sh stage`, which runs
    the mainnet-nulls guard and the guards for testnet, checks network, commit, no `status.json`
    and the `filesDigest` recomputed with stock tools, uploads `dist` and the Worker source as an
    artifact (3 days) and publishes the `filesDigest` as the job output. Job `deploy` needs it,
    runs in `environment: testnet` (the required reviewer approves before any step runs), first
    checks that the run's workflow is this file of main at the run's commit
    (`GITHUB_WORKFLOW_REF`, `GITHUB_WORKFLOW_SHA`), restores no cache, downloads the artifact,
    and installs wrangler alone with `install-deploy-tools.sh`: `scripts/release/deploy-tools/`
    holds a lock derived from `package-lock.json` (wrangler and what it needs, same versions,
    tarballs and integrity; `scripts/release/lib/deployTools.ts`), `deploy-tools.mjs --check`
    proves the committed lock is that derivation (also in CI), `npm ci --ignore-scripts` checks
    every tarball, `node-modules-check.mjs` compares the installed tree. One step gets the
    environment secret `CLOUDFLARE_API_TOKEN_TESTNET` and writes it with the `printf` builtin to
    a 0600 file in `RUNNER_TEMP`; the next step runs
    `deploy-cloudflare.sh testnet --upload-only DIR` with `DEPLOY_FROM_GITHUB=testnet`,
    `DEPLOY_TOKEN_FILE`, `EXPECT_SHA` and `EXPECT_DIGEST` (the verify job's output). The script
    accepts the GitHub path only with `GITHUB_ACTIONS=true`, the marker naming the network,
    `GITHUB_REF=refs/heads/main`, `--upload-only`, a full `EXPECT_SHA`, a 64-hex `EXPECT_DIGEST`,
    the installed deploy tools and a regular 0600 file of this user directly in an absolute
    `RUNNER_TEMP`; it reads the file into the unexported variable the Mac path uses and deletes
    it before any child starts. In place of the build, the tests and the guards it runs
    `release-artifact.sh check` (exactly `dist` and the three Worker files, regular files only,
    Worker files equal to the checkout, recomputed `filesDigest` equal to the manifest's and to
    `EXPECT_DIGEST`), copies the release to `dist` for `verify-live.sh`, keeps every refusal of
    the Mac path (token variables, env files, `.wrangler/deploy`, other `CLOUDFLARE_*`, `CF_*`
    and `WRANGLER_*` variables, the KV id, a clean tree, no `status.json`, `no-secrets`), starts
    `node <deploy tools>/wrangler.js` in an environment built from nothing, writes the history
    and the job summary (commit, version id, `filesDigest`) and runs `verify-live.sh`. Locally
    the GitHub variables and `--upload-only` are refused by name; in GitHub Actions the full
    build path and mainnet are refused by name. The status file, mainnet, tags and rollback stay
    manual.
    What protects the token, stated plainly (review 2026-12-06 H1): GitHub sends every secret of
    the job to the runner when the job starts, it stays in the runner's memory for the whole
    job, and hosted runners allow passwordless `sudo`, so any code that runs in the deploy job
    could read it. The file, the unexported variable and the clean child environments prevent
    accidental exposure (logs, child environments, files, caches, artifacts); they do not
    protect against code in the job. The protection is what runs there: GitHub's pinned actions,
    the project's own scripts, and wrangler with its locked dependencies (esbuild bundles the
    Worker). Of third-party packages only those run where the token is, and only the wrangler
    process gets it in its environment; the test tools, the app's bundler and the rest of the
    project's packages run only in `verify`, which has no secret.
    What the token can do (review 2026-12-06 H2): Workers Scripts Edit is account wide, so this
    "testnet" token can also deploy the mainnet Worker, and with Zone, Workers Routes, Edit it
    could route any hostname of the zone. Mitigations (docs/RELEASE.md 5b): no Zone permission
    (wrangler 4.153.0 sends a Custom-Domain-only deploy to account endpoints only; to be
    confirmed by the first run), a 30-day end date, an Environment secret only, `main` protected
    by a ruleset with Code Owners review for `.github/workflows/` and `scripts/release/`
    (`.github/CODEOWNERS`, a team holding the CEO only). The real separation is the separate
    Cloudflare account for mainnet (Sprint 10).
    Rejected: the build, tests and guards in the deploy job as well (they run the whole
    devDependency tree where the token is, and protect nothing the verify job does not);
    `npx --yes wrangler@<version>` (it checks wrangler's own tarball but resolves its
    dependencies fresh, unlocked); the secret in the deploy step's `env` (it would be in the
    start environment of the script and readable by every child, DECISIONS 224); piping it on
    stdin from a step whose environment holds it (the same, through the parent); a wrangler
    action from the Marketplace (it would bypass every refusal and check of the script); a
    `confirm` input (the Environment approval is the confirmation and an input could not be
    bound to the reviewer); a check that the run's commit is still the tip of main (it needs a
    GitHub token in the job; instead the approval page shows the commit, the artifact expires
    after 3 days, and 5b says to reject runs that are not wanted).
    Not checked from the sandbox: the SHA of `actions/download-artifact` v6.0.0 (no GitHub
    access; docs/RELEASE.md 5b step 5 checks it on the Mac) and any Cloudflare permission.
    Tests: `test/guards/deployTestnetWorkflow.test.ts` (the workflow parsed with
    `test/helpers/workflowYaml.ts`, its guard, hand-over and token steps run under bash, no other
    workflow names an environment or secret, CODEOWNERS), `test/guards/deployTokens.test.ts`
    'deploy from GitHub Actions' (including the workflow's own steps run against the script),
    `test/guards/releaseArtifact.test.ts`, `test/guards/deployTools.test.ts`,
    `test/guards/hostileEnv.test.ts`.

272. **The status publish read back retries while KV still answers the value from before the write; only a confirmed read back records the file, and a run that succeeds ends with the sha256 it verified (issue #162).**
    Incident, 2026-11-28, the first real publish to the empty testnet STATUS namespace (wrangler
    4.153.0): step 3 read the key (404, empty, FIRST_PUBLISH=1), step 5 wrote it with
    `wrangler kv key put --remote`, and the read right after the write did not return the file, so
    `status-publish.sh` stopped with "the KV value read back is not the file just written" before
    recording anything and before the site check and the final read. The write had landed: within
    minutes `https://swap-testnet.polkadex.ee/status.json` served the file, sha256 identical to the
    local one. Workers KV is eventually consistent and caches reads at the edge for up to about
    60 s, "not found" included, and this key had been read as "not found" moments before.
    `wrangler kv key get` writes the raw value to stdout and nothing else (checked in 4.153.0), so
    an extra line in the output is ruled out as the cause.
    Fix: the read back reads up to 8 times, `STATUS_PUBLISH_RETRY_SLEEP` (default 10 s) apart,
    about 70 s, while the answer is what KV held before the write: the value read at step 3, or
    "not found" when step 3 found the namespace empty (a first publish). The file: OK.
    A third value (neither the file nor the value from before): another publisher, `FAIL` at once
    with the existing message and no retry. "Not found" when KV held a file before the write is a
    third value too (the key was deleted, or another namespace answers): `FAIL` at once. A read
    error other than 404 (401, 403, network): `FAIL` at once as a read failure, never treated as
    "not yet". Still stale after the 8 reads: `FAIL` saying the write may have landed, naming the
    sha256, not to publish that sequence again, to run `verify-live.sh`, and how to record the
    file by hand once the site serves it. The final KV read a minute after the confirmed read
    back, and its `FAIL`, are unchanged. KV has no compare-and-set; a writer who puts back exactly
    the value from before inside the window is seen as "not yet", the race decision 225 (one
    publisher at a time) already covers.
    The last line of a run that succeeds is `OK   status-publish: sha256 <hash> verified in KV
    (sequence N)`, the hash of the value the final KV read returned (equal to the file), with the
    command that prints the sha256 of the file the site serves, so the operator can compare the
    two by eye.
    History: `.deploy/history/<env>-status.json` and the log line are still written only after the
    KV read back equals the file. Recording it when the site serves the file although the KV read
    back lagged was considered and not done: it would need the site loop on the failure path, the
    final read could then not be placed a minute after a confirmed read, and the history file would
    mean two different things. A lagging read back is rare (the window is longer than the cache), and
    the `FAIL` gives the two commands to record it by hand (docs/RELEASE.md section 7).
    Manual recovery used for the incident: once the sha256 of the file the site served was
    confirmed equal to the local file's, the file was copied to
    `.deploy/history/testnet-status.json` and the line `<UTC time> <sequence> <sha256>` was
    appended to `.deploy/history/testnet-status.log`, as the script would have done.
    Separately: the status token must be a personal token (My Profile, API Tokens). An account
    API token with Workers KV Storage Edit got no KV access in this account (verify answered
    active, every KV call answered 10000 Authentication error), while the deploy token works as an
    account token (docs/RELEASE.md section 1).
    Tests: test/guards/statusPublish.test.ts, with the fake wrangler answering "not found" or the
    previous value for N reads after the write, a third value, a 401, and "not found" after a
    write over an existing file.
    Review fix: `STATUS_PUBLISH_RETRY_SLEEP` and `STATUS_PUBLISH_FINAL_AFTER` must be whole numbers
    of seconds, checked at step 1 before anything runs; any other value is a `FAIL` naming the
    variable. Before, a bad pause was only found after the write (or not at all: `sleep` failed and
    the read back did not wait).

273. **The Sprint 7 live evidence is scripted through the app's own bridge code.**
    Decision: `scripts/spikes/bridge-live-roundtrip.mjs` runs the tUSDT round trip without the UI by
    calling the same `BridgeChain` and `EvmBridge` methods and `src/core/bridge` rules the Move screen
    uses, with the plan the controller builds. The Polkadex side signs through the app's submit path
    with a keypair signer. The Sepolia side signs locally behind a minimal EIP-1193 wallet: a legacy
    EIP-155 transaction (gas and price with 25% headroom), since the app hands a wallet only `to`,
    `data` and `value`; the encoding is pinned to the EIP's own example. A token permission is waited
    for until it is in a block (the app's quote reads the allowance at the latest block), not until it
    is final; the move itself is followed to a final source and the destination receipt, as the app
    does. Secrets come from a hidden terminal prompt only, never arguments, environment or files, and
    the evidence file is refused if either would be in it. Fee placement (S7-4) is read from balance
    changes of throwaway accounts and is `inconclusive` unless the figures match exactly one placement.
    The pure parts are in `scripts/spikes/lib/roundtrip.ts`, measured by the coverage gate.

    Why: S7-2, S7-3, S7-4 and S7-9 needed evidence before the UI runs (ten timed transfers each way
    by hand is a day of clicking), and a script with its own encoding would prove only itself. No
    Ethereum library was added: keccak and secp256k1 from the pinned `@polkadot/util-crypto` are
    enough.

274. **The CEO's round trip is a dry run unless --send, which needs every check, a live cap, an open status file, a running relayer and a typed confirmation; the script obeys the signed status file exactly as the app does, and only the live cap is still to be decided (issues #104 and #168).**
    Decision: `scripts/spikes/bridge-live-roundtrip.mjs`, replayed from `feat/s7-live-roundtrip`
    onto main as `feat/s7-live-roundtrip-2` (273 and its review fixes M1 and L1 to L7 kept),
    is a dry run by default. Before any leg it checks the configured genesis, the chain name
    `Polkadex Soak Testnet 3` and runtime 394 (exact: a new runtime refuses a live run until
    the send encoding is reviewed again), readiness and the self-check, the Sepolia chain id,
    contract code at the configured host and both token contracts, the signed status file as
    the app verifies it (no stored floor, a first visit), and the relayer (#168, below); then
    each leg's balances, fees and refusal rules, and it prints whether a live run would be
    allowed and the confirmation it needs. A dry run given `--polkadex-address` and
    `--sepolia-address` reads no secret. `--send` stops before reading anything when no live
    cap is set or an amount is over it, sends nothing when any check has a problem, the status
    file does not allow the move or the relayer is not RUNNING for that direction, and then
    needs the typed words `SEND <total> tUSDT` (the run's total, so a mistyped amount shows).
    The status file: the script obeys it exactly as the app does and never overrides it. A move
    the app would not start (the feature switched off, mode `halt`, or a file that cannot be
    verified) is refused. With `--send` the file is read and verified again just before each
    leg is signed (in the in leg before the token permission and again before the send), with
    the sequence read first as the floor, as the app keeps the highest sequence it has seen: a
    file that now refuses the move, cannot be read or goes back to a lower sequence stops the
    run there, and the refused leg is saved to the evidence file with the reason.
    It follows the app's status rules as merged on main when this branch was cut.
    Secrets: the hidden prompt is the way to give them. As a fallback, for a terminal where
    the prompt does not work, `POLKAPOOL_RT_POLKADEX_SECRET` and `POLKAPOOL_RT_SEPOLIA_KEY`,
    when set, are used instead; never a file or an argument. Both variables are removed from
    the process environment as soon as they are read, and a key must match the address flag
    when one is given. This replaces 273's prompt-only rule. The run sheet sets the variables
    only inside a subshell, `( read -rs ...; read -rs ...; export ...; node ... )`, so they
    are never on screen or in the history and end with the subshell, also when the run is
    stopped with Ctrl-C. An unexpected argument is reported by its position only, never its
    value (a pasted secret must not reach the screen), and an unknown option by its name.
    Relayer check, read only, final data, 72 hours by default (`--relayer-hours` 1 to 720), both
    directions on every run: out, a search in halves of `Ismp.Nonce` over Polkadex blocks finds
    the newest requests to the configured chain id (`Ismp.Request` events), the Sepolia host's
    `requestReceipts` (the app's read) says delivered, and the host log whose first indexed
    topic is the commitment gives the arrival block, time and relayer; in, the token
    contracts' `Sent` logs to `SUBSTRATE-PDEX` give the commitments, the ISMP child trie's
    `RequestReceipts` (the app's read) says delivered, and a search in halves over Polkadex
    blocks finds the arrival block, time and the relayer in `Ismp.PostRequestHandled`.
    RUNNING needs a delivery in that direction within the maximum age (24 hours by default,
    `--relayer-max-age-hours` 1 to 720; the arrival time counts, or the sending time when the
    arrival block was not found) and no newest message waiting over 60 minutes. A newest
    message waiting longer is WAITING; a last delivery older than the maximum age, or none in
    the window, is NOT OBSERVED; data that cannot be read is UNREADABLE. Each of those says how
    to check by hand, and none allows a live send. A read error in a relayer report is saved
    to the evidence with endpoints as scheme and host only (an `--rpc` address may carry a
    key). Pure parts: `scripts/spikes/lib/relayer.ts` and `scripts/spikes/lib/roundtrip.ts`
    (100% coverage).
    `main()` takes its dependencies (the Polkadex and Sepolia clients, the relayer histories,
    the status fetch and verifier, the prompts, the clock, the key factory, the live cap and the
    evidence writer) as one object, so its gates are tested end to end with fakes: removing the
    cap check, the status refusals, the relayer refusals, the live-allowed gate or the typed
    confirmation each fails at least one test.
    Not decided, so not guessed: the live cap per leg. `LIVE_CAP.perLeg` is null and every
    live run is refused. Options: 2 tUSDT (the default out amount; the in leg sends 1), 5 tUSDT,
    or 10 tUSDT; the total of a run is at most the cap times 2 legs times `--runs` (up to 20).
    The testnet's sequence 1 status file has `moveIn` and `moveOut` off, so a live run is also
    refused today, until the holders sign a newer file that turns moves on (for everyone, as
    the app reads it).
    Not verified here: the sandbox has no network, so no read was made against the live
    chains. The host log topic and the Polkadex node keeping old state are assumptions the
    first dry run proves or disproves: a wrong one shows as UNREADABLE or as "arrival block not
    found". Whether a message was delivered is always read from the receipts the app uses.
    Tests: `test/unit/roundtripRelayer.test.ts`, `test/unit/roundtripCore.test.ts` 'ready for
    the CEO run', `test/chain/bridgeLiveRoundtrip.test.ts` 'ready for the CEO run' (the status
    file read with the real testnet sequence 1 file and keys) and 'main(): every gate before a
    send, end to end'.

275. **The status file is read again 20 s after each request, inside the unchanged 30 s limit, and the Swap and Pool checks run again on every status answer (issue #153).**
    Decision: I moved the next read of the status file to `STATUS_POLL_MS` (20 s) after the request of the
    last verified answer, and to 20 s after a read that failed. An answer still authorizes for
    `STATUS_REFRESH_MS` (30 s) from its request (DECISIONS 266), so a read that ends within 10 s keeps new
    swaps open without a break, and a read that takes longer still closes them at the 30 s mark. The Swap and
    Pool controllers take the status client's `subscribe` as `onStatusChange` and derive their checks again on
    every answer, so a signed halt shows at once and a paused line clears as soon as a read verifies again.
    Why: the next read used to start at the 30 s mark itself, the moment `allows()` closes, so each read left
    a gap of about 100 to 175 ms in which swaps read as paused. A check made in that gap, after a new block
    or Refresh accounts, showed the paused line and a disabled Review swap. The controllers derived their
    checks again only on their own events, so the line stayed until the next block, 3 to 9 seconds on the
    live site. This replaces the 30 s poll and the 30 s retry of DECISIONS 266. The limit itself and the rule
    that freshness counts from the request stay as they were.
    Cost: status file reads go from 2 to 3 a minute per open tab, so a tab left open all day reads it 4,320
    times instead of 2,880. Each read is one request to the site's Worker and one KV read (`worker/index.ts`).
    Tests: `test/chain/statusClient.test.ts` 'a status read held open for' 175 ms and 9 s 'leaves swaps open
    through the 30 s mark' (fake timers), and the poll delays in 'immediate reads and a failed read each
    schedule the next poll in 20 s', 'a browser whose IndexedDB is missing or never answers' and 'a successful
    poll schedules its successor 20 s after its request'. `test/ui/signedStatus.test.tsx` 'a status change
    runs the Swap and Pool checks again at once' (a late read clears a paused line and a signed halt shows,
    with no new block).

276. **Activity reads each record still in progress once a block until it is settled, and stops when the page is left (issue #155). This supersedes the once per visit re-check of decision 50.**
    Context: after a reload, Activity read a record still in progress once, when the page
    opened. A swap whose transaction was not in a block yet at that moment stayed Sent until
    "Check on the network" was pressed, even after the transaction was in a block and final.
    Chosen: `recheckLoop` in `src/features/activity/recheck.ts`. The page reads each record
    still in progress (`needsRecheck`, with a sending block) when it first appears, as before,
    and then once a block (the session's block time, decision 250) until the record is final
    or a read says its transaction can no longer be included: every block of its window was
    readable and final and none held it (`eraExpired`), whether the lifecycle rules then drop
    the record or leave it as it is. One timer serves the page and leaving the page clears it.
    The next visit reads again at once. A record is never read while a read of it is in
    flight: the page skips it, and a press joins that read, as before. The rest of decision 50
    stands.
    Review of #177 (load on the RPC node): the first read of a visit walks the window up to the
    head, as a press does. Each later read starts at the first block that was not final, or not
    served, at the read before (`verifyByHash` takes `from` and answers `resumeFrom`), so it
    reads the last few blocks only. A read that fails, or whose walk meets a block the node does
    not serve, makes the next read of that record wait 2, then 4, then 8 blocks, and after 4
    such reads in a row the page stops reading it until the next visit. A good read clears the
    count. Four reads in a row span 14 blocks, about 3 minutes at 12 s a block: long enough to
    ride out a node restart or a dropped connection, and few enough that a block the node can
    never serve costs 4 walks. "Check on the network" still reads a stopped record, and it
    always walks the whole window. A read saves the record only when it changed, since each
    save writes the whole history to browser storage.
    Not done: a pause while the tab is hidden. No other polling in the app pauses that way.
    Cost, counted in `test/ui/activityRecheckLoad.test.ts` (RPC calls as `apiBlockSource` makes
    them, 12 s blocks, the 64 block window, the finalized head 2 blocks behind the head). One
    transaction that never lands, seen from the block it was sent in: 68 reads over 13.6
    minutes and 600 calls, 9 a read once the first reads are done, so about 44 a minute on
    average and at most 45 in any minute. Before this fix every read walked the whole window so
    far: 68 reads, 4,890 calls, about 360 a minute on average and at most 669 in any minute (the
    review estimated about 4,900, 360 and 675). Once a visit under decision 50: at most 135
    calls. A visit that opens later in the window still walks it once, at most 135 calls, and
    its busiest minute is at most 163. Ten such transactions sent in the same block: 6,000
    calls and at most 450 in any minute. Before this fix ten times the figures of one: 48,900
    calls and at most 6,690 in any minute (the review estimated 3,600 to 6,750 a minute).
    Errors: at most 4 reads of at most 135 calls, 540 in all, over 14 blocks, then none. A
    window that is over with its first block not served costs 134 calls a read, 536 in all.
    Tests: `test/ui/activityRecheckUntilSettled.test.tsx`, `test/ui/activityRecheckLoad.test.ts`
    and the `from` cases in `test/chain/verifyAndSession.test.ts`.

277. **The transfer limit is 2,500 USDT a move in both directions as a starting setting for the launch, PDEX has no limit, and the text for a transfer to Ethereum that has not arrived names the Ethereum daily limit only where the Ethereum contracts have it (CEO, 2026-12-09, issue #159).**
    Context: the advisory caps of decision 84 used the PRD's launch example, 10,000 USDT a
    transfer in both directions (also named in decision 190). On issue #159 the CEO set the
    limit at 2,500 USDT a transfer, in both directions, as a starting setting to keep the
    launch safe. It is one line of app config, so a quick release can raise it once real
    volume shows. PDEX has no limit until PDEX moves are decided. Transfers to Ethereum also
    share a daily payout cap, set on the Ethereum token contracts and not in this app: once
    the day's cap is used up, a transfer waits and is delivered after 00:00 UTC. The Sepolia
    contracts do not have that cap yet.
    Chosen: `advisoryCaps` in `src/config/bridge.ts` is `2_500_000_000n` (2,500 USDT at the
    pool token's 6 decimals) in both directions, and PDEX stays null. The limit texts
    ('move.capExceeded' and 'move.capNote') are unchanged. 'move.noDeadline' is the CEO's new
    text, word for word. Its two daily limit sentences show only for a transfer to Ethereum,
    and only where the new flag `BridgeConfig.hasDailyPayoutCap` is true. It is false on
    Sepolia, where the app shows 'move.noDeadlineNoDailyLimit', the same text without those
    two sentences. A transfer from Ethereum gets that text on every network, because only
    transfers to Ethereum share the daily limit. No configured network has the flag on yet
    (mainnet has no bridge configuration), so the full text shows once a network whose
    contracts have the cap is configured with it on. Help ('help.noDeadline') is unchanged.
    Not done here: the relayer alerts (they run on a server, outside this repository), the
    app reading the remaining daily amount from the Ethereum contract (issue #160), and
    timeout handling.
    Tests: `test/unit/moveCaps.test.ts`, `test/ui/moveSafetyScreens.test.tsx` (2,501 tUSDT is
    refused with the limit named), `test/ui/noDeadline.test.tsx` (with the flag on, a transfer
    to Ethereum shows the two sentences and a transfer from Ethereum does not) and
    `test/ui/noTimeoutRecords.test.tsx`, with the text written out word for word in
    `test/helpers/noDeadlineText.ts`.

278. **The testnet faucet page calls the faucet host directly from the browser; the Worker relay is removed (CEO, 2026-12-10, issue #158). This supersedes decisions 268 and 269 where they concern the relay.**
    Context: the faucet relay in `worker/index.ts` (`/api/faucet`) never worked. The Worker
    runs on `swap-testnet.polkadex.ee`, and Cloudflare does not let a Worker fetch another
    hostname of its own zone (`polkadex.ee`) through the edge, so every status read was a 503
    and every claim a 502, and the faucet host saw no request; the proxied name of decision
    269 did not change that. The faucet service itself answers `GET {base}/status` with 200 JSON.
    Chosen: the browser calls `https://faucet-testnet.polkadex.ee/faucet/v1` itself. The base
    is the testnet network config's `faucetUrl` (mainnet null, no faucet); `validateConfig`
    accepts only a plain https base on a testnet. `src/features/faucet/faucetApi.ts` sends
    `GET {base}/status` (8 s) and `POST {base}/drip` (30 s) with mode cors, credentials omit,
    no-store, no referrer, and for the drip only `Content-Type: application/json` and the body
    `{"address": ...}`. It checks the status shape as the Worker did (six numbers above zero)
    and maps answers to the same messages as before: amounts and limits, sent with the hash, 429
    with Retry-After seconds, 400 a bad address, anything else "could not confirm, check your
    wallet". The testnet `connect-src` gains exactly `https://faucet-testnet.polkadex.ee`
    (meta tag and `_headers`); mainnet's policy is unchanged. The faucet server's nginx, changed
    by the infrastructure owner and not in this repository, answers CORS for
    `https://swap-testnet.polkadex.ee` only (GET status, POST drip, OPTIONS preflight, the
    Content-Type header), adds the API key itself on `/faucet/v1/drip`, takes the client IP
    from `CF-Connecting-IP` and limits drips per IP; the checklist is in
    docs/TESTNET-FAUCET.md. So the app holds and sends no key. Removed: `/api/faucet` handling,
    the `FAUCET_*` env typing, the `FAUCET_LIMIT` rate limit binding, the `FAUCET_API` var and
    `/api/faucet` in `run_worker_first`. The Worker serves `/status.json` and the not-found 404
    only and calls no other host. The Worker secrets `FAUCET_API_KEY` and `FAUCET_AUTH_HEADER`
    can be deleted after this release. The failure log lines of decision 268 went with the
    relay; testnet keeps Workers Logs on, and decision 270 for mainnet is unchanged.
    Rejected: keeping the relay with another hostname or a service binding (the faucet is not a
    Worker), and putting the key in the app (it would be public).
    Tests: `test/unit/faucetApi.test.ts`, `test/ui/faucet.test.tsx`, `test/unit/config.test.ts`
    (base, validation, connect-src on both networks), `test/unit/notFoundWorker.test.ts`
    (`/api/faucet` is a 404 and the Worker calls nothing), `test/unit/workerLogs.test.ts` and
    `test/guards/qualityDocs.test.ts` (the nginx checklist).

    CORS is not access control: a caller outside a browser that posts to the drip path also gets the key added by nginx, so the per-IP limit and the faucet's own limits are the real controls, as they were with the relay (review of fix/faucet-direct).

279. **The round trip's live cap is 5 tUSDT per leg (CEO, 2026-12-10, issues #104 and #168). This settles the one point decision 274 left open.**
    Context: decision 274 made `--send` refuse every live run while `LIVE_CAP.perLeg` was null,
    and listed 2, 5 or 10 tUSDT as the options. On 10 Dec the CEO chose 5 tUSDT.
    Chosen: `LIVE_CAP.perLeg` in `scripts/spikes/lib/roundtrip.ts` is `'5'`. `capRefusals` reads
    it in tUSDT at the asset's 6 decimals and compares it with the amount typed for each leg
    (`--amount`, `--amount-out`, `--amount-in`). With `--send`, 5 passes, and 5.000001 or 6 is
    refused before anything is read. The move fee is not counted (out, the BridgeFees value, 1
    tUSDT on testnet today, is taken on top of the amount). The default amounts, 2 out and 1 in,
    are within it. A run sends at most 5 tUSDT each way, so `--runs 20`, the most allowed, sends
    at most 200 in all. A dry run is not affected, and the script prints "live cap: 5 tUSDT per
    leg". Null still means no cap and refuses every live run. Every other gate of 274 is unchanged.
    Tests: `test/unit/roundtripCore.test.ts` 'the live cap is 5 tUSDT per leg' (2 and 5 pass, 6 is
    refused) and 'with no live cap (null), every live run is refused', and
    `test/chain/bridgeLiveRoundtrip.test.ts` 'gate 1, the live cap' (with the shipped cap, 6 tUSDT
    in is refused before anything is read).

280. **Our own "Report a problem" form, sent through the site's Worker to Slack, instead of a third-party feedback widget (CEO, 2026-12-10, issue #200).**
    Context: people on the testnet need a simple way to tell the team that something went
    wrong. A hosted widget (Ybug and similar) would load another company's script on every
    page of an app that moves money, with access to the page and the wallet prompts.
    Chosen: a page of the app, `#/feedback`, opened from "Report a problem" in the footer of
    every page and at the end of Help (`src/features/feedback/`). It asks "What happened?"
    (10 to 2,000 characters after trimming), an optional email address or Telegram handle (at
    most 100 characters, checked loosely), and, only while a wallet is connected, an unticked
    box to include that wallet's address. A hidden trap field (`website`, hidden from screen
    readers, out of the tab order) catches programs that fill every field. The app attaches
    only the app version and commit, the network id, the page the form was opened from (router
    state, read defensively), the support code of the newest swap, pool change or move saved in
    this browser, the user agent (printable ASCII, 300 characters at most) and the time in UTC.
    It posts that JSON to `/api/feedback` on its own origin (no credentials, no referrer, 15 s);
    `connect-src 'self'` already allows it, so the CSP is unchanged. The address box is
    unticked again whenever the connected address changes or the wallet disconnects, and
    its label shows the short address (first 6 and last 4, as elsewhere in the app).
    The Worker (`worker/index.ts`, first for `/api/feedback` through `run_worker_first`)
    accepts only POST (405), from the site's own Origin, compared exactly, and only on the two
    site hosts (403), as `application/json` (400), with the secret `FEEDBACK_SLACK_WEBHOOK`
    present and starting with `https://hooks.slack.com/` and both rate limit bindings present
    (503), with a client IP that parses as IPv4 or IPv6 (503), at most 8 KB (413), and with
    exactly the app's fields, each checked for type and length, and the network of that host
    (400). Only a report that passed all of that is counted, so a 400 or 413 never spends a
    slot: the per-client limit (429 with `Retry-After: 60`), then a filled trap field gets the
    same 204 and nothing is sent, then the limit for the whole network (429 with
    `Retry-After: 60`). It then posts plain text to Slack (`mrkdwn` false, no link previews,
    5 s, redirect `manual`: the Workers runtime refuses `error` with a TypeError, and a redirect answer is not ok, so it counts as a failure; found on the live testnet on 11 Dec). In the message, the contact and the user agent, bidi controls, zero-width
    characters, U+2028 and U+2029 and C1 controls are removed and `http` becomes `hxxp`, so
    nothing hides or reorders text and nothing is clickable; the message is cut at 30 lines
    (with a line saying how many were left out) and every line of it starts with `| `, so it
    cannot pass for the header lines. On every line `&`, `<` and `>` are escaped so nothing
    can become a link or a mention, `@channel`, `@here` and `@everyone` are broken with the
    Worker's own zero-width space, and `[testnet]` comes before the first line on testnet.
    204 when Slack accepts, else 503; the app then says to try again in a minute, because
    the per-client slot is already spent and Cloudflare's binding cannot give it back. Every refusal or failure logs one line, `feedback {"reason": ...}`, with a fixed
    code and at most a field name, an HTTP status or an error name, never the webhook, the
    message, the contact, the address, the user agent or the IP. Both networks have it; mainnet
    keeps console lines only and no invocation logs (decision 270).
    Rate limits: Cloudflare's binding counts only over 10 or 60 seconds, so the "3 per 10
    minutes" first asked for cannot be set. Each network has `FEEDBACK_LIMIT`, 1 report per
    60 seconds per client (testnet namespace 9702, mainnet 9703; the faucet relay's 9701 is
    not reused), keyed by the IPv4 address or, for IPv6, by the normalised /64 prefix
    (review of feat/feedback-form: one home or phone network usually holds a whole /64 and
    could rotate through it). And `FEEDBACK_GLOBAL_LIMIT`, 10 per 60 seconds for every client
    of the network together under one key (testnet 9704, mainnet 9705), so many addresses
    together cannot flood the channel. Both are approximate and per location.
    This adds the first call from the Worker to another host since decision 278 removed the
    faucet relay: only to the webhook in the secret, never to a host a request names.
    Rejected: a third-party widget or script (the reason above); sending from the browser
    straight to Slack (the webhook would be public); Turnstile or another challenge for now
    (a third-party script again; reconsider if spam gets through the limit).
    First-load budget: the form's copy and the footer link took the first load from 533,426 to
    536,295 bytes (160,364 to 161,072 gzip), 1,530 bytes over the budget set on M15. The budget
    was therefore re-based, as `bundle-budget.conf` prescribes, to the measured size plus 10%:
    589,925 bytes raw and 177,180 gzip. It was not raised by just the 1,530 bytes, because the
    rule for every budget change is measured plus 10% on the same machine. The copy cannot be
    loaded lazily with the page: PRD FR-M2 keeps every string in one file (`src/copy/en.ts`),
    and that file is part of the first load because the shell, the footer and the Swap screen
    read it. Splitting the form's strings into a second file loaded with the page would break
    FR-M2. The page itself is a deferred chunk.
    Operations: docs/FEEDBACK.md and docs/RELEASE.md section 5c (set the secret on each Worker
    before the first release with the form); `verify-live.sh` checks that a GET of
    `/api/feedback` is a 405 and never sends a report.
    Tests: `test/unit/feedbackWorker.test.ts`, `test/unit/feedback.test.ts`,
    `test/ui/feedback.test.tsx`, `e2e/feedback.spec.ts`, `test/unit/workerLogs.test.ts`,
    `test/unit/notFoundWorker.test.ts`, `test/unit/statusWorker.test.ts`,
    `test/guards/verifyLive.test.ts` and `test/guards/qualityDocs.test.ts`.

281. **wrangler is pinned to 4.156.2 (was 4.153.0), the first release that reads no routes before a deploy whose routes are all Custom Domains. It is not the 4.166.0 that the issue names, because 4.166.0 brings vitest, vite and happy-dom into the deploy tools of decision 271 (issue #165).**
    Numbered 281: 279 is held for feat/roundtrip-live-cap (issue #104) and 280 for
    feat/link-previews (issue #187).
    Context: a testnet `wrangler deploy` on 4.153.0 stopped with "Unable to fetch bindings,
    routes, or services metadata from the dashboard. Please try again later." It stopped the
    same way with a token that holds every account permission (reported on
    chore/wrangler-4.171). When the Worker was last changed in the Cloudflare dashboard
    (`last_deployed_from` is `dash`, most likely since the faucet secrets were added there),
    `wrangler deploy` first reads six of the Worker's settings to compare them with
    `wrangler.jsonc`, and any read that fails stops the deploy with that message. Up to 4.156.1
    the six always include the Worker's routes
    (`/accounts/<id>/workers/services/<name>/environments/<env>/routes`). From 4.156.2
    (published 2026-11-02) that read is left out when every route of the configuration is a
    Custom Domain, as on both networks. On this path 4.166.0 makes the same reads as 4.156.2
    (checked in the code of both), so it fixes nothing more here.
    Chosen: `package.json` pins wrangler 4.156.2, `package-lock.json` is regenerated with
    `npm install --package-lock-only --ignore-scripts` (npm 10.9), and the deploy tools are
    derived again (`deploy-tools.mjs --write`). Eight lock entries change and none is added or
    removed: wrangler 4.156.2, miniflare 5.20261102.0-beta, and workerd with its five platform
    packages at 1.20261102.1, all published on 2026-11-02, so they pass the 14-day age rule.
    This ends the 4.153.0 pin of decision 82. undici stays 7.30.1, the overrides are unchanged,
    and the deploy tools stay at 91 locked packages. No release script changes: after a deploy
    4.156.2 still prints "Current Version ID:", `wrangler kv key get` still writes the raw
    value to stdout and fails with "Failed to fetch <url> - <status>: <statusText>", the
    `deploy`, `kv key get` and `kv key put` commands take the same arguments as in 4.153.0, and
    a deploy with Custom Domains only still calls account endpoints (`/accounts/<id>/workers/...`,
    including the domains changeset) and no `/zones/` endpoint, so the token of
    docs/RELEASE.md 5b still needs no Zone permission.
    Rejected: 4.166.0. It adds `@cloudflare/workers-utils`, whose optional peer is vitest, and
    the derivation of decision 271 follows every peer, so the deploy tools grow from 91 to 231
    packages, among them vitest, vite and happy-dom, which decision 271 keeps out of the job
    that holds the token. `test/guards/deployTools.test.ts` fails on it ("none of the
    project's other packages", at `node_modules/vite`). It also adds 38 packages to
    `package-lock.json` (396 to 434). Also rejected: 4.166.0 with a derivation that leaves
    optional peers out (133 packages, three more overrides, among them form-data 4.0.6 because
    4.0.7 is under 14 days old, and a change to the release library), a larger change than
    the fix needs.
    Tests: `test/guards/wranglerFloor.test.ts` (new) reads wrangler in `package.json`,
    `package-lock.json` and both deploy tools files and fails below 4.156.2 (its four file
    checks fail on 4.153.0). `test/guards/deployTools.test.ts` and the lockfile guard pass
    unchanged, and the CI dry run bundles both Workers. Acceptance is a testnet deploy that
    succeeds, which cannot be shown offline.

282. **The three HyperFungibleToken errors runtime 394 adds have entries in the error table (issue #191): AmountNotRepresentable reads as a move that could not be started, BridgeFeeNotSet as a move that is not set up, and CallDataTooLong as unexpected.**
    Context: testnet runtime 394 (the capture of block 149531) adds AmountNotRepresentable,
    BridgeFeeNotSet and CallDataTooLong to HyperFungibleToken. They are not in LLD Appendix A,
    like ErcDecimalsBelowLocal in decision 3, and the error table had no entry for them, so
    their codes fell back to the general text. The app causes none of them itself. It reads
    the bridge fee and the fee collector before a move and does not start one while either is
    unset, it rounds every amount sent from Polkadex down to what the receiving token holds
    (FR-B10), and it never sends call data. So only governance changing a setting between the
    review and the inclusion brings the first two.
    Chosen: AmountNotRepresentable maps to the entry of DispatchError ('err.moveFailed',
    retry), because a new attempt reads the token's settings again and rounds to them.
    BridgeFeeNotSet maps to the entry of the other missing settings ('err.moveNotSetUp',
    wait). CallDataTooLong maps to the general entry ('err.unexpected', support), since only a
    changed app could send call data. No text is added or changed. The move screens still show
    their own text for a failed send and do not read this table.
    Not done here: InvalidRecipient, which only the mainnet 394 capture has (its check still
    leaves HyperFungibleToken out), and the move screens naming the chain's reason.
    Tests: `test/unit/errors.test.ts` (every error of the sections the app calls in the testnet
    394 capture, HyperFungibleToken included, has an entry, and the three map as above) and
    `test/guards/qualityDocs.test.ts` (279, 280 and 281 are held for their branches).

283. **Startup ends when the node has sent no answer for 30 s or at a 3 minute cap, and the 30 s wait is paused while the metadata answer is on its way. The 10 s metadata step is removed (issue #189).**
    Context: on 10 Dec a tester on a mobile link of about 17 KB a second never connected to
    swap-testnet. The app gave the whole startup 30 s and the versioned metadata call 10 s.
    When the 10 s step fired, ApiPromise asked for the metadata again with
    `state_getMetadata` while the first answer was still on its way, so a slow link had to
    carry both answers, about 1.52 MB, inside 30 s, and each new attempt started from zero.
    The metadata is one websocket message of about 0.8 MB. A browser hands a message over
    only once all of it has arrived, so the app cannot see progress inside it, and the
    library's own 60 s request timeout would also end a metadata answer that takes longer.
    Chosen: `startupDeadline` in `src/chain/client.ts` watches the provider's `send` while
    the api starts. Every answer, an error answer too, restarts a 30 s wait
    (`STARTUP_QUIET_MS`, the old limit for the whole startup). While a metadata request is
    out (`Metadata_metadata_at_version` or `state_getMetadata`) that wait is paused, and the
    3 minute cap (`STARTUP_CAP_MS`) ends startup in any case: 3 minutes carry the 0.8 MB
    answer at 4.5 KB a second, or 1.5 MB at 8.5 KB a second. The 10 s step is removed, so
    the metadata crosses the link once. The provider's request timeout is the cap while the
    api starts and 60 s once startup has ended, so every later request,
    `author_submitAndWatchExtrinsic` among them, keeps the library's 60 s as before. The
    library reads that value only at its 5 s sweeps, where it compares and prints it, so
    the provider gets an object whose `valueOf` gives the current value. The failover
    deadline in `connectOnce` is the cap. The socket still has 8 s to open, and
    `npm run diagnose` waits for the cap plus 15 s.
    Cost: a node that goes quiet inside the metadata answer is given up after 3 minutes,
    not 30 s, because until the answer is complete silence and a slow link look the same.
    A node that goes quiet before the metadata or after it is given up 30 s after its last
    answer, as before. A fast link connects as before, with the same two runtime calls.
    Rejected: extending the deadlines only on each incoming message (the metadata is a
    single message, so a slow link would still be cut), and one long fixed timeout (a
    silent node would take 3 minutes to report, and sends would lose the 60 s limit).
    Not done here: keeping the metadata after the first connection or shipping the known
    metadata in the build (the follow-ups of issue #189), and a longer limit for the
    metadata download after a runtime upgrade, which keeps the library's 60 s.
    Tests: `test/chain/startup.test.ts` runs the real WsProvider and ApiPromise over an
    in-memory slow link. 17 and 40 KB a second, and a 1.5 MB answer at 15 KB a second,
    connect with one metadata request, and after that a request the node never answers
    still ends at 60 s. A node quiet before the metadata is given up at 30 s, one quiet
    inside it at the cap, and a fast link connects in under 2 s.
    `test/chain/client.test.ts` covers `startupDeadline` with fake timers.

284. **The Sepolia to Polkadex quote reads no per-byte fee from the host, so a move is free exactly when the configured relayer fee is zero (issue #193).**
    Context: `EvmBridge.quote` read `perByteFee(bytes)` from the host and treated delivery as
    free only when that and the relayer fee were both zero. Hyperbridge's Sepolia host
    0x9AA003594d59C62EE17A73A569Fd7B1DbdBd71E1, set by #102, has no such function, so the read
    reverted and every Sepolia to Polkadex quote failed with move.rpc. Read on 2026-12-10: its
    code (16,081 bytes, not a proxy) holds neither `perByteFee(bytes)` nor `perByteFee()`, and the
    read reverts for every destination tried, on two nodes. Its source,
    polytope-labs/hyperbridge@57982b9 (the commit the config cites), has no fee in `HostParams`,
    and its `dispatch` charges a request only the request's own `fee`, the relayer fee.
    Hyperbridge's Ethereum host 0x620128E2B19193d6Bd244a3AC8D3bBa0541B19c3 (`EVM-1`) is the same:
    no `perByteFee` and the same `hostParams()`. The read came from the host set before #102,
    0x2EdB74C269948b60ec1000040E104cef0eABaae8, which has it.
    Chosen: the quote reads no fee from the host. Delivery is free exactly when the configured
    relayer fee is zero, and then the token contract's `quote` is not asked (it reverts for
    zero). A nonzero relayer fee still needs a nonzero quote, and a failed quote is never a zero
    fee. `npm run diagnose:bridge` drops the same read.
    Rejected: reading the fee from `hostParams()`, which holds no fee on either host, and asking
    `perByteFee(bytes)` first with a fallback on failure, as a revert and a dead node both give
    move.rpc and could not be told apart. If a host with a per-byte fee is ever configured, this
    decision has to be made again.
    Tests: `test/chain/bridgeEvm.test.ts` (the quote asks the host only `frozen()`, a zero relayer
    fee is free without the contract quote, a nonzero one needs a nonzero quote, and a failed
    quote is never zero).

285. **Every tab has a share address with its own link preview: /swap, /pool, /activity, /status, /help, and /faucet on testnet only. Each is a static page the release build makes from index.html, and the app moves from it to the hash route at start (CEO, 2026-12-10, issue #187).**
    Context: the tabs are hash routes (`/#/pool`). Link-preview crawlers drop the fragment, so every
    shared tab previewed as the root page, with a small card and no image.
    Chosen: `src/ui/shareLinks.ts` lists the share tabs of a network (`shareTabs`; Faucet only where its
    route exists, testnet) and the head values of each page (`sharePage`): title `{page} | {app}` (the
    CEO's form; `{app}` is today's title, so testnet says "(test network)" as the root does), the
    description (Swap `swap.subtitle`, Pool `pool.intro`, Activity and Status the CEO's lines in
    `share.activity` and `share.status`, Help `help.realApp`, Faucet the first sentence of
    `faucet.intro`, or all of it when it is one sentence), `og:url` and canonical the absolute share address on the network's `siteUrl`,
    `og:image` and `twitter:image` `{siteUrl}og/{tab}.png` with `og:image:width` 1200, `og:image:height`
    630 and an `og:image:alt` (also `twitter:image:alt`) that says what the card shows, and
    `twitter:card` `summary_large_image`. The root `/` keeps its own title and description and shows
    the Swap image. `index.html` is the one template (`%TITLE%`, `%DESCRIPTION%`, `%PAGE_URL%`, which
    replaces `%SITE_URL%`, `%OG_IMAGE%`, `%OG_IMAGE_ALT%`); the vite plugin in `vite.config.ts` fills
    the CSP, then, after Vite has added the script tags, renders `index.html` and one `<tab>.html` per
    share tab from it, so every page loads the same bundle under the same CSP, and copies the
    network's images from `og/<testnet|mainnet>/<tab>.png` to `dist/og/<tab>.png`. A missing image or
    placeholder fails the build. The images are the design-reviewed ones (11 PNGs, 1200 x 630,
    deterministic; the renderer `render.py` stays with the design sources in the CTO team folder,
    `design/polkapool-og/`, since the repository has no place for design sources) and are not edited:
    their sha256 values are pinned in `test/unit/shareBuild.test.ts`.
    Serving: Workers static assets with `html_handling` `auto-trailing-slash` serves `pool.html` at
    `/pool` and redirects `/pool/` and `/pool.html` there, from the asset layer with `dist/_headers`
    (the `/*` security headers, and a no-cache rule per share address and for `/og/*`), with no
    Worker request. `run_worker_first` (only `/status.json`) and the not-found Worker are unchanged;
    a path that is not a file is still the Worker's 404, so mainnet `/faucet` is a 404.
    `wrangler.jsonc` changed only in a comment, which changes the Worker fingerprint and so
    `filesDigest`. The pages and images are ordinary files of `dist`, so the release manifest lists
    them and `filesDigest` covers them, and two builds stay byte-identical.
    Start-up: `src/main.tsx` asks `shareRedirect` before anything renders. When the path is exactly a
    share address of this network and the URL has no hash route (`#/...`), it calls
    `history.replaceState(null, '', '/#/<tab>')` (Swap is `/#/`): no reload, no new history entry and
    no inline script, which the CSP forbids. A hash route on a share address (`/pool#/activity`),
    `/#/` links, the root, `/pool/`, a path gateway and unknown paths are left as they are.
    Checks: `csp-present` fails on a share page whose CSP tag or script tags differ from
    `index.html`; `release-files` fails on a share page or `/og/*` without its no-cache rule and on a
    page or image that is not a share tab of the release's network, or a share tab without its page
    or image; `verify-live.sh` fetches each share address (every security header of the root, the
    CSP header exactly the root's, no-cache), checks that `/<tab>/` redirects to it, that every
    page's `og:image` answers 200 `image/png` with no-cache and that mainnet `/faucet` answers 404,
    and compares the pages and images with the manifest like every other file.
    Rejected: a Worker that rewrites the head per path (a Worker request for every visit and Worker
    code in the money app's serving path), `_redirects` to `/#/pool` (crawlers would follow it to the
    root preview), a server-side or inline-script redirect (the CSP forbids inline script), and
    shipping both networks' images from `public/` (a release would carry the other network's set).
    Tests: `test/unit/shareLinks.test.ts`, `test/unit/shareBuild.test.ts` (both networks built: exact
    head values, absolute URLs, no faucet page on mainnet, only that network's images with their
    design hashes, same bundle and CSP, manifest and `filesDigest`, `_headers`),
    `test/ui/shareRedirect.test.tsx`, `test/unit/config.test.ts`, `test/guards/guards.test.ts`,
    `test/guards/verifyLive.test.ts` and `e2e/shareLinks.spec.ts` (CI).

286. **The app retries a rate-limited Sepolia read once and waits at most three seconds (#214).**
    Review move keeps showing "Checking the networks..." during the wait. The existing
    transport releases the HTTP 429 response and honors a numeric Retry-After within
    the app's limit. It waits one second when the header is missing or invalid.
    Another 429 ends the read. Sends, timeouts, other HTTP errors and JSON-RPC errors
    keep their existing behavior. The round-trip script keeps its own retry budget.
    Three read-only tUSDT route checks on 11 Dec returned HTTP 200 for all 24 Sepolia
    requests. The tester's intermittent error could not be attributed to a 429.
    A review failure is shown in the form above Latest move. The saved transfer direction
    selects the first-hour estimate, including for testnet transfers with no deadline.
    Tests: test/ui/moveErrorSlot.test.tsx, test/ui/noDeadline.test.tsx and
    test/chain/bridgeEvm.test.ts.

287. **The last check of a swap, a pool deposit or withdrawal and a move from Polkadex runs again right before the wallet extension is asked, through either signing method, and a wallet request is recorded only when the extension is handed it (issue #202, security audit at 5adf218, finding 2).**
    Context: the screen's last check (`beforeWallet`: the screen is still open, the same
    account, and for swaps, deposits and moves the signed status allows it, which also closes
    30 s after the last verified answer, DECISIONS 266) ran in `submit` just before
    `signAndSend`. The library then reads the nonce, the header and the runtime version over
    the network before it calls the signer, so a halt, an answer that timed out or another
    account in that gap still reached the extension. The person would still have had to
    approve it. `onWalletRequest` ran there too, so a move whose library reads failed counted
    as asked.
    Chosen: `checkedSigner` takes two hooks. `check` runs first in `signPayload` and in the
    `signRaw` passthrough; `requested` runs right before the extension's `signPayload` or
    `signRaw` call, with nothing awaited between the check and the call. `submit` passes as
    `check` a refusal once its watch is cancelled, then `beforeWallet`, and as `requested`
    `onWalletRequest`. `beforeWallet` also still runs before `signAndSend`, so a refusal there
    costs no network reads. A refusal throws inside the signer, the library sends nothing and
    the transaction is not signed: a swap or a pool record ends as rejected (Approval
    cancelled. Nothing was sent.) with no reference, and a move ends as failed with no
    reference, never as not sent, which stays for a move whose wallet was asked. A move that the library
    could not prepare is still never requested, and one whose answer is lost after the
    extension had it keeps the uncertain path (MON-9). The checks themselves are unchanged: a
    withdrawal still asks only that the screen is open and the account is the same, so a halt
    or a timed out answer never stops it (PRD Appendix A). Moves from Ethereum are not changed:
    `EvmBridge.send` already checks again after its own reads, right before
    `eth_sendTransaction`.
    Rejected: running the check only at the signer, which would let a request that is already
    refused make the library's network reads first; and recording the wallet request when
    `openWallet` is emitted, which is before the library's reads.
    Tests: `test/ui/signTimeAuthorization.test.ts` (new) runs the Swap, Pool and Move screens
    through the real `submit` and the real status client, with a library that calls the signer
    only after a delayed read: a valid request asks the extension once and is tracked by its
    reference; a halt, the status answer timing out and an account change during the read
    each give zero extension calls and the record states above; a withdrawal is still asked
    after a halt or a timed out answer and refused after an account change.
    `test/chain/submit.test.ts` covers a cancelled watch during the read, a raw-only extension
    through both methods, and the wallet request reported only once the extension has it.
    `test/chain/verifyAndSession.test.ts` and `test/e2eSupport/fakeNode.test.ts` follow the
    second check. 17 tests fail without the change.

288. **The round trip holds the status file to the build's minimum sequence and keeps the app's floor, the highest signed sequence and its body, for every read of one run; a stale first file, a later lower sequence and a different signed body at the same sequence each refuse the move before anything is signed (issue #204). This supersedes the part of decision 274 that took the sequence read first as the floor.**
    Context: the security audit at 5adf218 found that the round trip script read the status file
    without the release's `status.minSeq` (decision 264) and, as its floor for the reads before each
    signing call, kept only the sequence read first. After the sequence advanced during a run, a
    file back at the first sequence passed, and so did a different signed file at a sequence
    already read, both of which the app refuses. With the live cap of decision 279 a live run can
    sign, so this had to be fixed before the CEO runs it.
    Chosen: the script makes the app's decision itself. `judgeStatus` in
    `src/chain/statusClient.ts` is the decision the app's `StatusClient` makes on each answer
    (the answer raises the floor when its signatures are good, it is held to that floor and to
    `minSeq`, and a signed file with other bytes at the floor's sequence is a rollback). It is now
    exported and `StatusClient` calls it, with no change to what the app does. In
    `scripts/spikes/bridge-live-roundtrip.mjs`, `statusReader` keeps one floor for the whole run:
    the first read, before the checks, and the read just before each signing call (the out leg's
    send, each token permission and the in leg's send) all go through it. The in leg reads its
    balances before the status read for its send, so the status read is the last step before each
    signing call and a slow node cannot stretch the time between the check and the signature
    (decision 266). The floor is the highest authenticated sequence and its signed file, raised
    also by a signed file refused for its date or message key, as in the app; a file that cannot
    be read changes nothing; after a conflict only a higher sequence is accepted. The build's minimum is `status.minSeq` of the testnet
    config the script runs with (0 today). A rollback is printed in plain words after the app's
    reason: "not verified (rollback: sequence 2 is below this build's minimum sequence 3)",
    "(rollback: sequence 2 is lower than sequence 3 read earlier in this run)" or "(rollback: two
    different signed files carry sequence 3 in this run)". Before the confirmation it is a NOT
    SENT reason; before a signing call it stops the leg as refused, saved to the evidence, and the
    run stops there.
    Rejected: keeping a separate copy of the rules in the script (it would drift from the app, as
    the old floor did); keeping the floor in a file between runs (each run starts as a first visit
    of the app, which the minimum sequence covers, and a file could carry a stale floor between
    machines).
    Tests: `test/chain/bridgeLiveRoundtrip.test.ts` 'the status floor of one run (issue #204)',
    with the build's minimum raised by a mock of the testnet config, through `main()` with the
    fixture keys (the public development key Alice and the EIP-155 example key): a stale first file
    is NOT SENT with no confirmation asked; a later rollback after the sequence advanced, a file
    below the highest sequence read, and a same-sequence conflict (at the first sequence and after
    an advance) each refuse the leg with no signing call on either network; an unchanged file at
    the minimum sends both legs. 'a file below the build's minimum sequence is a rollback' covers
    `readStatus`. The app's own floor tests (`test/chain/statusClient.test.ts`) pass unchanged.

289. **Share pages, from the review of #199: on testnet every page description ends with "Test network: tokens have no value.", the start-up redirect keeps the query string, release-files checks that each page is `index.html` with only its own head values, each preview image is pinned with the text it shows, and the app and the share pages take page names and the title form from the same copy, so the Faucet is "Get test tokens" everywhere and every title reads `{page} | {app}` (CEO, 2026-12-11, issue #187). This adds to decision 285.**
    Context: #199 and #203 both built issue #187, and #203 merged. The review of #199 listed what
    to bring over from it once #203 was on `main`: the testnet sentence, the query string, the byte
    check, a renderer or an image check, one source for page names and a title per page. The last
    two needed a copy decision, which the CEO made on 2026-12-11.
    Chosen: on testnet the description of every page, the root's included, is its text followed by
    `network.testnet.banner` ("Test network: tokens have no value.", joined by
    `share.descriptionTestnet`) in `description`, `og:description` and `twitter:description`. The
    image line and `og:image:alt` keep the text without it, as the images show it next to the Test
    network badge. Mainnet is unchanged. `shareRedirect` keeps the query string in front of the
    hash route: `/pool?ref=x` becomes `/?ref=x#/pool` (Swap `/?ref=x#/`). The path must still be
    exactly a share address, so `//evil.example/pool`, a folder prefix and `/pool/` are left alone
    and the app starts as usual, and the new URL always begins with `/?` or `/#`, a path on the
    same origin. `release-files` makes every page again from `dist/index.html` (`pagesFromIndex` in
    `src/ui/shareLinks.ts`): the part of the `index.html` template that `renderPage` fills
    (`headBlock`, from the tag of the first page placeholder to the end of the tag of the last),
    rendered with the root's values, must appear in `dist/index.html` exactly once. Put back as
    placeholders it gives the built template, and every page must be that template rendered with
    its own values, byte for byte, so a share page cannot differ from `index.html` in a script, the
    body, a fixed tag or another tab's values. `imageText` gives what a tab's image shows, from the
    copy: the app name, the Test network badge on testnet, the tab's name and line, the host, and
    the picture its alt text names (`og:image:alt` is built from it). `test/helpers/ogImages.ts`
    pins each PNG's sha256 and its expected text. `test/unit/shareImages.test.ts` checks each
    against its own pin. It does not read text from the pixels. Changing the copy and its text
    pin together can pass with an old image. Compare the rendered image with the copy visually
    before updating the pins. The renderer stays with the design sources (decision 285).
    Page names and titles (CEO, 2026-12-11): the Faucet is "Get test tokens" everywhere in the
    app, in its footer link, its heading and its tab title, as on its share card and image (the
    app said "Testnet faucet"). Every tab title takes the share form `{page} | {app}`, "Pool |
    Polkapool" (it was `{page} - {app}`), so a share page's `<title>` is the title the app sets on
    that tab. One copy key holds each: `nav.faucet` (`shell.faucet` is removed) and `page.title`
    (`share.title` is removed). `pageTitle` in `src/ui/shareLinks.ts` makes the title for the app
    and for the share pages, so the two cannot drift apart. The images are unchanged, as they
    already show "Get test tokens".
    Tests: `test/unit/shareLinks.test.ts`, `test/unit/shareImages.test.ts`,
    `test/unit/shareBuild.test.ts`, `test/ui/shareRedirect.test.tsx`, `test/guards/guards.test.ts`
    (release-files), `test/ui/routeTitles.test.tsx`, `test/unit/shell.test.tsx` and
    `e2e/shareLinks.spec.ts` (CI).

290. **A pull request that changes only documentation runs the checks that read the docs, not the full build and browser suite (CEO, 2026-12-12).**
    Context: every pull request ran the whole pipeline, about twenty minutes (audit, typecheck,
    tests with coverage, build, guards, two builds compared, the Worker dry runs, the browser
    suite), also for a status line in docs/cto/STATUS.md.
    Chosen: a first CI job, `scope`, runs `scripts/ci/docs-only.sh` with the event name and the
    pull request base through env. It prints `docs_only=true` only for a pull request whose every
    changed file is Markdown under `docs/` or `README.md`. It fails closed: a push, an empty or
    unknown base, a diff it cannot read, no changed file, or any other file (AGENTS.md, which a
    guard reads as rules, an image under docs/, a workflow, the CI scripts) is a full run. Then
    `check` and `e2e` run with `if: !cancelled() && docs_only != 'true'`, so they also run when
    `scope` itself fails, and the new `docs` job runs `scripts/ci/docs-check.sh`: the guards that
    scan docs (dashes, internal names, banned words, ignore hints, tracked paths, keyed URLs), the
    secret scan of the source tree, and the guard tests plus the other tests that read a doc
    (`test/unit/roundtripCore.test.ts`, `test/unit/releaseFiles.test.ts`), about two minutes.
    Every push to main still runs the full set. A skipped job reports as passed, so the result to
    require on main is one gate job, `ci-ok`: green only when `scope` passed and either the docs
    job (docs-only) or both `check` and `e2e` passed (RELEASE 5b step 3). `scripts/ci/` is
    code-owned, because a pull request runs its own copy of the decision (review of this branch).
    Rejected: `paths-ignore` on the workflow, because a workflow that does not start leaves
    required checks waiting and the pull request cannot merge; and skipping CI for docs
    entirely, because guards and tests read the docs (decision numbers, STATUS length, dashes,
    RELEASE.md and TESTING-BRIDGE.md wording).
    Tests: `test/guards/ciDocsOnly.test.ts` (the decision on a real git repo, the workflow wiring,
    and that every test outside test/guards that reads a doc is in docs-check.sh) and
    `test/guards/browserCi.test.ts` (four Ubuntu 24.04 jobs, eight pinned actions).

291. **Daily testnet evidence follows the deployed release (#228, #157).**
    A new change on main need not be deployed. Resolve the live stamp in the
    workflow commit's first-parent history, build it in a disposable checkout,
    verify served files and headers, and verify the exact status response
    with the deployed release's verifier. Check the stamp again at the end.
    The round-trip tool gains a checks-only dry run. It needs neither an
    account nor a balance, checks both relayer directions over 336 hours and
    refuses a send flag. The daily runner owns one extra attempt for a
    transient read failure. A separate job with only issue write permission
    posts the UTC result to #157. A valid signed halt is a valid status.
    Tests: test/guards/dailyTestnet.test.ts, test/guards/verifyLive.test.ts,
    test/chain/bridgeLiveRoundtrip.test.ts and test/unit/roundtripCore.test.ts.

292. **Test the browser flows against runtime 394 (#101, PR #235).**
    Use the testnet 394 metadata by default for the fake node and browser
    flows. Retain the runtime 393 controls to cover older transactions.
    See test/e2eSupport/runtimeFixture.test.ts and e2e/runtimeRecovery.spec.ts.

293. **Publish the signed status bytes approved at the prompt (#206).**
    Take a private copy before verification. The source path identifies the
    input to the operator. Only the copy supplies the bytes for verification,
    sequence and digest checks, KV, site comparisons and history. Require a
    digest before asking for confirmation and remove the copy on exit.
    The guards against concurrent remote writes in decision 272 still apply.
    Test: test/guards/statusPublish.test.ts replaces the source while the
    publisher waits for an answer and checks both KV and the history log.

294. **Check signed status on a clean monitor (#208, 2026-12-12).**
    A monitor may have no publication history. Check the exact response once
    with the release verifier, using the selected network's configured keys,
    quorum and sequence floor. A valid signed halt is a successful check.
    Local history adds byte equality. Keep the Worker header checks too.
    Only an HTTP 404 before key provisioning and without history is allowed.
    A network failure gives no evidence about the file. A signatures field
    alone proves neither quorum nor the network. Tests in verifyLive.test.ts
    use disposable keys and a fake site, including invalid but identical bytes.

295. **Limit reports to the official site for the network (#207, 2026-12-12).**
    A relative POST on a gateway would give the gateway the report. Check the
    page origin against the network's configured site URL when rendering the
    form and immediately before sending. Keep the same-origin POST and
    redirect refusal. Elsewhere, offer only a link to the official form in
    a new tab. Send no referrer and carry over no report or wallet data.
    Unit and UI tests cover the official sites and copies. The browser test
    serves the official URL from a local preview and mocks report delivery.

296. **Keep local outcomes when importing Activity (#209, 2026-12-12).**
    A file's timestamps do not establish what happened on chain. Keep local
    records by ID and transaction hash and fill only free slots. Count every
    input as before. Legacy arrays and bundles use the same import boundary.
    For a new swap or pool record, keep the plan and search reference, remove
    claimed receipts and display Unverified backup across reloads. The file
    cannot certify itself. Even an empty search of its claimed window cannot
    prove a transaction was dropped. Require the matching signed call in a
    final block and its own outcome. Success also requires the corresponding
    swap or liquidity event for the pair. Read the call from the same block
    as the matched hash. No extra block fetch or wallet request is needed.
    Tests cover conflicting copies, repeated imports, unavailable evidence,
    save retry, exact-in and exact-out swaps, deposits and withdrawals.

297. **The right-edge Feedback tab opens the report over the current page and supports one optional screenshot (#221, #207).**
    The existing footer and Help links remain. The tray uses the same deferred form and a native modal
    dialog. Screen capture needs a click and the browser's picker. Only the app origin gets permission
    to request it. The tray hides during capture, the video stops after one frame and the person can
    remove the preview. A local PNG or JPEG works without a picker. The page never loads a third-party
    script. The transport checks the network's canonical origin and offers only a clean official link
    from gateways. No CSP changes are needed.

    Text alone keeps decision 280's webhook and 8 KiB limit. Both submission paths use the same
    rate limits. An image is limited to 2 MiB and normalized to a JPEG at most 1920 pixels on each
    axis. The Worker uses its Images binding to decode and re-encode untrusted input. The Slack bot
    uploads and shares the screenshot with the report as plain text blocks, without public storage.
    The bot credential stays in Worker secrets. See docs/FEEDBACK.md for setup and privacy limits.

298. **Offer token import after a delivered move to Sepolia (#212).**
    Show the configured token contract, copy control and explorer link only
    for a matching delivered outbound move. Manual import remains available
    without a wallet. Add to wallet asks the selected browser wallet to
    watch the ERC-20 token only after a click and a fresh chain check.
    A refusal or unsupported request leaves the move unchanged.

    The release pins the address, symbol and decimals. As recorded in
    TESTING-BRIDGE.md, PDEX has 18 decimals on Sepolia and 12 on Polkadex.
    tUSDT has 6 on both. Never take wallet metadata from a saved record,
    page text or an RPC response. The request uses the connected provider.
    It adds no browser connection, script or image origin and needs no CSP
    change. It never requests a signature or starts a transfer.

299. **Open balances from the connected wallet in the header (#215).**
    The product decision keeps the current tabs and share links. The menu
    shows spendable PDEX, the wallet minimum, the configured pool asset,
    shares and withdrawal value. On Move it also shows the connected
    Ethereum wallet's tokens and fee balance with explorer links. Use the
    same node, chain check, configured token contracts and precision as
    decision 298. These reads never ask the wallet to approve or send.

    Read on opening, on a new block while open and after a confirmed
    transaction. Mark failed refreshes with the time of the last good
    read. Discard old replies when accounts change or the menu closes.
    The result line reads the receiving wallet after finalization or
    delivery. Never attribute another recipient's funds to the user or
    look up balances from saved history. The PDEX total in the result
    includes the wallet minimum, which the spendable figure excludes.

300. **Read shared payout capacity before an outbound move (#160, #182).**
    The flag stays off on Sepolia. Enable it only after the deployed
    proxies implement the views in Polkadex-Substrate/polkadex-node#44.
    Check the pinned proxy, including the USDT wrapper. The underlying
    token does not own the daily limit.

    Use dailyCap() and usedToday() from one block on the checked chain.
    The remaining amount is zero if the cap was reduced below today's
    usage. Compare in destination units, including decimal conversion and
    the protected amount of a combined sale. Keep the per-move limit
    separate. Show the remainder and the 00:00 UTC reset on review. Read
    again before starting the wallet flow, and refuse a failed read or an
    amount above the remainder. A later price or fee review must display
    its own snapshot. Never carry a capacity reading over from history.

    Capacity can change while the wallet is open or delivery is pending.
    No reading reserves a payout. End-to-end retry after the reset still
    needs operator evidence on #160 before enabling the feature.

### Route selection

301. **Choose an existing journey by token and network (#225).**
    The two fixed buttons hide which balance a person spends and which
    network receives the result. The [route picker design](ROUTE-PICKER.md)
    maps each supported pair to the existing swap, direct transfer or
    staged journey. Each leg keeps its own switches, review and wallet
    checks. A token symbol alone cannot identify an asset on another
    network. Changing the selection cannot repurpose an active transfer
    or recovery record.

    Preserve the share address from decision 285. This decision covers
    route selection only. Product naming and site navigation remain
    open under #226. Implementation and screen acceptance remain on #225.

302. **Check bandwidth by sender and use timeout 0 for launch transfers (#245).**
    The bridge team's recommendation recorded in #245 extends the testnet
    timeout policy in decision 187 to the planned mainnet token transfers.
    Zero means no expiry or timeout refund. Retain the recorded
    window for historical moves. The separate Sepolia-only gate remains in
    place. Route qualification, delivery estimates and support are separate
    launch checks.

    Compare the net fee retained on each sending chain and token to the
    cost of its bandwidth at the expected paying volume. The
    [launch evidence](release-evidence/BRIDGE-BANDWIDTH.md) lists the four
    sender entries and the calculation. Prices and volumes still need
    evidence. Buy last under #169 because the period starts at credit.

303. **Focus lands below the measured sticky top bar (#333).**
    The app measures the bar when focus changes (src/ui/stickyTop.ts).
    Two timer turns let the browser scroll first, including in WebKit.
    If the sticky bar covers the focused control or its wrapping label,
    the page scrolls to leave an 8px gap. The control takes priority
    when both cannot fit below the bar. A hit test keeps the
    page still behind a dialog, sheet or fixed skip link. A pointer
    press cancels pending work and suppresses the reveal while pressed
    so the button cannot move away before the click.
    A control inside the bar is never scrolled. The root has no
    scroll-padding: with it, Chrome scrolled the page by about 400px
    whenever a control inside the sticky bar was brought into view
    (opening or closing the wallet menu, #352 review and CI runs 612 to
    617). The skip link and Try again move focus to the content with the
    same measure, so its start lands just below the bar. The fixed 80px
    heading margin is gone: it cleared the 69px one-row bar but not the
    127px two-row bar from 640 to 900px.

    Why: one measured value covers every focus target at every width,
    where per-element margins missed some targets and a fixed value
    missed the taller bar.

304. **Use simpler Swap action labels (#225).** The CEO approved "Link wallet",
    "Type an amount" and "Not enough {asset}" for Swap. These replace the
    corresponding words in decision 56 to meet the grade-five target. Show
    the actual token that is short. The empty amount hint stays linked to
    the disabled Swap button. The actions and their order stay the same.
    The wallet menu and Pool keep "Connect wallet". Move keeps "Enter an
    amount". The CEO retained "Copy" under decision 118.

305. **Retain the direct transfer fee calculation on testnet (#104).**
    The [22 December 2026 report](https://github.com/Polkadex-Substrate/polkapool/issues/104#issuecomment-7957708906)
    on `v0.19.0-testnet` supports the assumption in decisions 104 and 193
    for direct transfers from Polkadex testnet to Sepolia. The sender's
    debit covers the sent amount plus the move fee in the same token.
    The reported tUSDT and PDEX balances reconcile after converting PDEX
    units and accounting for both network fees. The review and budget
    need no change for these samples. The [earlier sample](https://github.com/Polkadex-Substrate/polkapool/issues/104#issuecomment-7869263595)
    still has one inconclusive outbound leg due to other wallet activity.
    The one-approval sell stays off pending live batch verification and
    [#105](https://github.com/Polkadex-Substrate/polkapool/issues/105).
    This evidence grants no route or mainnet approval.

306. **Explorer links name the final block and stay on one network (#123).**
    The public explorer finds a transaction by block number and hash
    (`/tx/<block>/<hash>`); a hash alone opens an error page. The app
    keeps the including block's number beside its hash and links a
    transaction only once that block is final. Swap, Pool, Activity and
    the wallet menu link on mainnet. The public explorer is mainnet only,
    so testnet templates stay unset and the config check refuses one that
    names the mainnet explorer. Copying the reference works everywhere.

    A move from Polkadex to Ethereum does not store its source block, so
    it keeps the copy action until that block is recorded.

307. **The daily relayer check follows every transfer in its window (#157).**
    It stopped at the newest delivered message and followed at most five, so
    a later delivery could hide one the relayer had dropped, as on #104. Now
    any message waiting over 60 minutes makes the direction WAITING, and the
    lines name the oldest one. A counted request with no matching event, a
    Sent log that cannot be decoded, more than 50 messages or 100 blocks with
    requests, or reads past the shared 420 second limit are UNREADABLE and
    never a pass. This replaces the "newest message" rule of the earlier
    relayer check decision. The daily check looks back 336 hours. A message
    older than that is not seen. A busy window can run out of time, which
    fails the day rather than passing it. The app does not change.

308. **A look-only mainnet preview at swap.polkadex.ee (CEO, 23 Dec 2026).**
    The mainnet app may open before launch so that the node, wallets and
    pages can be tried with real accounts. `MAINNET_PREVIEW=1` builds it.
    `configOk` stays false whatever the config says, so no approval can
    start, and `previewProblems` refuses the build once a feature is on or a
    bridge is set. `validateNetwork` and the mainnet-nulls guard do not
    change: they still block the launch. The preview has its own Worker file,
    so release fingerprints stay the same. GitHub deploys it on every push to
    `main`, after the full checks and without an approval, because it can move
    no funds. Its token can deploy code only to the preview
    Worker (that code could still bind the account's storage), so
    `deploy-preview.yml` is the one other workflow that may hold a deploy
    token. What remains: a bad merge to `main` would reach this address
    without a second look. Testnet and the launch keep their approvals. Swaps on mainnet cannot be tried yet: the USDT asset, the
    pool and the bridge do not exist there.
309. **The first real-money mainnet test is limited (CEO, 23 Dec 2026).**
    `MAINNET.trial` lists the wallets that may swap or add to the pool and
    the most one swap may move: 10 USDT. An empty list means nobody. The
    CEO approves each wallet, and a reviewed change adds it. The form, the review and the
    last guard before the wallet all check it. Buying counts the most USDT
    the call can take, price protection included. Selling counts the USDT
    quoted: the chain has no maximum for a sale, so it can bring in a little
    more when the price improves. A deposit needs a listed wallet but has no
    amount limit (confirmed by the CEO, 23 Dec 2026). A withdrawal is never stopped. A
    bridge is refused while the trial is on, because transfers do not check
    the list. This opens nothing: the features stay off and
    `validateNetwork` still refuses mainnet. It is a rule of this app only.
    The pool on the chain is public, and other tools can use it. Setting
    `trial` to null opens the app to everyone and is a launch decision.
310. **The limited mainnet test says so on every page, and is rehearsed (CEO, 24 Dec 2026).**
    While `net.trial` is set, a notice that cannot be closed names who may
    trade and the limit of each swap. A connected wallet that is not on the
    list is told before it types an amount. `mainnetRehearsalDom.test.tsx` runs
    the real app with the shipped mainnet settings on the fake node: a swap, a
    deposit, a refusal and a withdrawal. Genesis, USDT and the pool are
    those of the fake node; `config.test.ts` checks the real ids against the
    chain capture.
    The mainnet runtime floor is now 394, the version mainnet runs.
311. **On mainnet one person can halt and can reopen (CEO, 24 Dec 2026).**
    An emergency must not wait for a second signer. Nothing changes in the app
    or the scripts: any two of three holders still sign every file, but they
    sign the halt and reopen files in advance (docs/RELEASE.md 7b). Accepted
    risk: one person, or a thief with a status token and a reopen file, can
    reopen. A last halt, 9000, has no reopen file, so it always wins.
312. **Fees in PDEX only at launch, no free PDEX, and a warning before USDT arrives alone (CEO, 24 Dec 2026).**
    Network fees in USDT come after launch, once a set volume or number of
    active wallets is reached (#108, #166). Until then a wallet that receives
    USDT and has no PDEX cannot swap or move it. The review of a move into
    Polkadex says so and names the PDEX to add: the 1 PDEX minimum plus 0.1
    for fees. It warns and does not block, because the PDEX can come later.
313. **Testing and review match risk: MONEY, NORMAL, LIGHT (CEO, 24 Dec 2026).**
    Replaces strict test-driven development for every change. MONEY keeps it,
    with a separate full review and 100% coverage of each path listed in
    AGENTS.md. NORMAL has tests in the same pull request and one review. LIGHT
    has no new tests. All measured code together keeps at least 90%. A guard
    test compares the two lists of MONEY paths and fails when a file outside
    them signs, sends, tracks, or imports amounts, the chain or wallets.
