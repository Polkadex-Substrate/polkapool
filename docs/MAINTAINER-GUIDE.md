# Maintainer guide

This guide is for an engineer taking over Polkapool who knows Substrate and
the Polkadex chain but has not seen this repository. Read it once end to end
(about two to three hours with the files open), then keep it as the map.
Everything here points at a file; when this guide and the code disagree, the
code and its tests win, and this guide needs a fix in the same change.

Snapshot: written against commit `175c1af` (branch `fix/s5-sprint`, the end
of audit Sprint 5), 2026-11-18. The sprint plan from here is in
[ROADMAP.md](ROADMAP.md).

Reading order for the first day:

1. This guide, sections 1 to 7.
2. [AGENTS.md](../AGENTS.md) (the workflow rule, 19 lines) and the
   [README](../README.md) (commands, guard table, layout).
3. `src/config/networks.ts`, `src/config/bridge.ts`, `src/config/flags.ts`,
   `src/config/limits.ts`, `src/config/validate.ts`: every chain constant and
   every switch is here.
4. One flow end to end in code: the swap (section 5.2), with
   `test/ui/controller.test.ts` open next to `src/features/swap/controller.ts`.
5. [RELEASE.md](RELEASE.md) sections 3 to 8 (key ceremony, status file,
   deploy, verify, rollback).
6. [DECISIONS.md](DECISIONS.md), the decisions in short form (section 10 below).

---

## 1. What Polkapool is

A static web app (React 18, Vite 6, polkadot.js 17) for:

- **Swap**: PDEX and USDT on the Polkadex chain's built-in pool
  (`pallet-asset-conversion`), exact-in or exact-out, from the user's own
  wallet extension.
- **Pool**: add both tokens at the pool price and withdraw by percent or by
  share count.
- **Across networks (Move)**: move registered tokens between Ethereum
  (Sepolia on testnet) and Polkadex through Hyperbridge
  (`HyperFungibleToken` pallet, ISMP, a relayer), alone or staged with a swap
  ("move in, then swap" and "swap, then move out").
- **Activity**: a local, per-network, per-account record of everything the
  app sent, rechecked against the chain by transaction hash, exportable and
  importable.
- **Status** and **Help** pages.

There is no backend of ours in any of these paths. The app talks to a
Polkadex RPC, an Ethereum RPC (or the Ethereum wallet), and fetches one
signed status file. One small Cloudflare Worker serves that status file and
the 404 page; it holds no keys and never sees a transaction.

Product addresses: `https://swap-testnet.polkadex.ee/` (testnet build) and
`https://swap.polkadex.ee/` (mainnet build, not deployed). Each build targets
exactly one network, chosen at build time (`NETWORK=polkadex` for mainnet;
testnet is the default), and each network has its own origin so storage and
wallet permissions never mix.

## 2. Scope and current state

### 2.1 What works (testnet)

On the testnet build, with a polkadot.js-compatible extension:

- Swap PDEX and tUSDT both ways, exact-in and exact-out, with price
  protection (default 0.5%, presets 0.1/0.5/1%, cap 5%), price-change
  warnings (5% warn, 15% re-type to confirm), a review that shows the exact
  call the wallet will approve, a live tracker, results read from the
  chain's own `SwapExecuted` event, and Activity.
- Pool card (reserves, both prices, total shares, 0.3% fee, depth line),
  the account's position, add at the pool price, withdraw 25/50/75/100% or
  an exact share count. The app never offers the first deposit into an empty
  pool, and never lets a withdrawal empty the pool.
- Move tUSDT and PDEX between Sepolia and the Polkadex testnet, both
  directions, with pinned token contracts, the live bridge fee, a 20-byte
  recipient check, a tracker that follows the source transaction and then the
  destination receipt, and recovery after reload. Staged routes combine a
  move and a swap as two separately approved transactions.
- Activity with filters, search, paging (50 at a time), a 500-record cap per
  list, export and import, and reload recovery.

### 2.2 What is live

`swap-testnet.polkadex.ee` serves an older build (commit `6d34d1a`,
2026-11-05). It has not been redeployed with audit Sprints 1 to 5. New swaps,
pool additions and moves are **off** on the live site because no signed
status file exists yet (no status keys have been issued). Withdrawals,
tracking and Activity work. `npm run dev` on testnet lets new operations
through without keys (development-only bypass, section 7, invariant I12), and
that is how the testnet is exercised today.

### 2.3 What is open

- **Status keys and the first signed status file** (key ceremony): RELEASE.md
  sections 3 and 4. Until then production builds keep new operations off.
- **Cloudflare setup for the KV status design**: two KV namespaces (both
  ids are in `wrangler.jsonc`), a deploy token and a KV-only status token per
  network, and the release signer's SSH key in
  `scripts/release/allowed-signers`. RELEASE.md sections 1, 1b and 6a.
- **Bridge qualification.** See the [testnet run sheet](TESTING-BRIDGE.md#live-testnet-run-sheet-runtime-394)
  and [#104](https://github.com/Polkadex-Substrate/polkapool/issues/104)
  for the outstanding recovery drills and live screen checks. The direct
  fee result is recorded in decision 305.
- **Fee paid in tUSDT** (FR-S7): code exists behind a flag that is off; the
  chain-side proof (spike S3, TESTING-FEE-USDT.md) has not been run.
- **WalletConnect** (FR-W3): interface only, refused by config validation
  (DECISIONS 80).
- Audit leftovers: REL-21 (CLI scripts outside typecheck), REL-11 second half
  (connect-src compared with the config), REL-12 (verify the pinned action
  SHAs from a machine with GitHub access), two coverage ignore pragmas
  (DECISIONS 239), and MON-19 (a mainnet gate, below).
- Screens never captured on a real run: the live move route screens and the
  `test.fixme` entries in `e2e/sprint5-screens.spec.ts`.

All of these are scheduled in [ROADMAP.md](ROADMAP.md).

### 2.4 Mainnet gates

The mainnet config is deliberately null (`MAINNET` in
`src/config/networks.ts`: USDT asset, pool, status keys, price source or cap,
bridge). Null means off: `validateNetwork` refuses to run new operations,
`scripts/guards/mainnet-nulls.sh` refuses a mainnet release, and
`MAINNET_FLAGS` turns swap and pool off. Before any of that can change:

- A mainnet runtime with `Ismp`, `IsmpGrandpa`, `HyperFungibleToken` and
  `IsmpParams`, a sufficient USDT asset registered with the bridge, and a
  seeded pool, each enacted by governance (chain team, council).
- A second price source or a per-swap cap (MON-19): `requiredNulls` in
  `src/config/validate.ts` already refuses mainnet while
  `rpc.crossCheck` is empty and `limits.singleSourceSwapCapUsdt` is null.
- [Bridge bandwidth evidence](release-evidence/BRIDGE-BANDWIDTH.md) and
  timeout 0 for token transfers (#245). The separate Sepolia-only route
  gate still blocks a mainnet bridge, even with the required timeout.
- A mainnet key ceremony, a mainnet status file, a signed release tag
  (`scripts/release/check-tag.sh`).
- Product decisions still open: see ROADMAP.md, "Open decisions".

---

## 3. Repository map

```text
src/config/     every network value, flags, limits, CSP, config validation
src/core/       import-free pure TypeScript: maths, rules, state machines
src/chain/      polkadot.js adapters: client, reads, quotes, builders, submit, verify, status
src/bridge/     Hyperbridge adapters: Polkadex side (HFT send, receipts) and Ethereum side (EIP-1193, ABI)
src/wallets/    Polkadex extensions (window.injectedWeb3), EIP-6963 Ethereum wallets, phone detection
src/features/   screens: swap, pool, bridge (Move and staged routes), activity, status, help
src/ui/         app services, shared components, focus and clipboard hooks, styles
src/copy/en.ts  every user-facing string and the banned-words list
worker/         the Cloudflare Worker: /status.json from KV, and the 404
og/             link-preview images per network (og/testnet, og/mainnet), shipped as dist/og/<tab>.png
scripts/guards/ release guards (bash 3.2 safe), run by npm run guards
scripts/release/ build, repro, deploy, verify-live, tag, status key and status file tools
scripts/spikes/ read-only checks against a live chain (diagnose, dry runs, readiness)
test/           Vitest: unit, chain adapters, ui (Testing Library + happy-dom), guards, e2e support, explorer
test/fixtures/  metadata-393.json, metadata-394.json, storage-394.json, audit samples
e2e/            Playwright specs against a production build, fake chain, fake wallet
docs/           run sheets, decisions, quality, testing checklists (TESTING-M*.md are dated snapshots)
```

Sizes for orientation: about 17,000 lines of `src` and `worker`; the biggest
files are `src/features/bridge/controller.ts` (about 1,000 lines),
`src/copy/en.ts`, `src/features/swap/controller.ts` and
`src/features/pool/controller.ts` (about 750 each).

---

## 4. Architecture

### 4.1 Layers and the one rule between them

```text
config  ->  read by everyone, imports only core types
core    ->  imports only core (guard core-purity); no window, document, fetch, storage, timers, Date.now, Math.random
chain, bridge, wallets  ->  thin adapters; they read and build, core decides
features  ->  one controller per screen, outside React, plus views
ui      ->  app services and shared components
```

Controllers (`src/features/*/controller.ts`) hold each screen's state as a
plain store that React reads through `useSyncExternalStore`. Every network
and browser dependency comes in through `AppServiceFactories`
(`src/ui/factories.ts`), so `test/ui` mounts the real screens with fakes
(`test/helpers/fakeSession.ts`, `test/helpers/mountApp.tsx`).

### 4.2 Config per network

- `src/config/networks.ts`: `TESTNET` and `MAINNET` (`PolkadexNetworkConfig`):
  genesis, SS58 prefix 88, RPC endpoints, cross-check endpoints, status file
  URL and public keys, minimum spec, assets with kind, id, decimals and
  minimum balance, pool share token and account, bridge, site URL, limits,
  flags. `moveAssetId`, `savedMoveAssetId` and `noDeliveryDeadline` live here.
- `src/config/bridge.ts`: `BridgeConfig` and `SEPOLIA` (chain id, RPC, host,
  pinned token contracts, state machine id, pallet id, native asset id,
  timeout, relayer fee, issuer block-list support, advisory caps).
- `src/config/flags.ts`: feature flags. Testnet: swap, pool, move in and out,
  both routes on; `sellAsOneApproval`, `feeInUsdt`, `walletConnect`,
  `selfDeliver`, `historyIndexer`, `hbSdkWorker`, `lightClientOption` off.
  Mainnet: everything off.
- `src/config/limits.ts`: protection, impact thresholds, quote age, fee
  buffer, deviation thresholds, single-source cap, mortality (64 blocks),
  block time (12 s), consumer limit (16).
- `src/config/statusKeys.ts`: the three public status keys per network, empty
  until the ceremony.
- `src/config/csp.ts`: the CSP generated from the config (connect-src follows
  the endpoints, and on testnet the faucet origin of `faucetUrl`); `src/config/rpcOverride.ts`: the testnet-only
  `VITE_POLKADEX_RPC_URL` override.
- `src/config/validate.ts`: `validateConfig`, `requiredNulls`,
  `validateNetwork`. `src/main.tsx` runs it at start; a failure blocks the
  app with the problems listed.

A network value written anywhere outside `src/config`, the tests and the
docs fails guard `config-literals` (DECISIONS 188).

### 4.3 Core (`src/core`)

Import-free, integer maths only (`bigint`), 100% covered.

- `amm/`: the pallet's formulas (`formula.ts`, fee 3 per mille), overflow
  limits, protection (`minReceived`), impact, liquidity maths mirroring the
  pallet's u128 `mul_div` (`liquidity.ts`, `MINT_MIN_LIQUIDITY` 100).
- `swap/`: `preflight.ts` (balance, fee, minimum, keep-alive, consumers,
  caps), `review.ts`, `confirmNotice.ts` (head stall), `protectionInput.ts`,
  `txView.ts`.
- `pool/`: `plan.ts` (`planAdd`, `planRemove`, `poolPresign`, `poolResult`),
  `preflight.ts`, `position.ts`, `depth.ts`.
- `quotes/`: `quotes.ts`, `integrity.ts` (cross-check and deviation verdict),
  `refresh.ts` (`presignDecision`).
- `lifecycle/txMachine.ts`: the transaction state machine every flow uses.
- `status/statusFile.ts`: status file schema, 2-of-3 verification,
  rollback, `mayStart`.
- `activity/activity.ts`: Activity records, merge, import, cap
  (`ACTIVITY_CAP` 500).
- `bridge/`: `amount.ts` (budgets, decimal conversion, round down on the way
  out), `caps.ts`, `evmAddress.ts` (20-byte and not-a-contract rules),
  `sell.ts`.
- `errors/polkadexErrors.ts`: dispatch error to copy key mapping.
- `encoding/`: SCALE, SS58, `NativeOrWithId` asset kinds, runtime API args.
- `storage/`: key migration and the unreadable-row store (`unreadable.ts`).
- `fees/feeAssetPlanner.ts`: who pays the network fee (PDEX, or tUSDT when
  allowed).
- `release/manifest.ts`: reading the build's `version.json`.

### 4.4 Chain (`src/chain`)

- `client.ts`: connection with endpoint failover (`failover.ts`), genesis
  check, runtime watch, capability recompute on every runtime change
  (`capabilities.ts`), installs the metadata-driven extension fix
  (`txExtensions.ts`) before the first api exists, and turns the library's own
  reconnect off.
- `txExtensions.ts`: ported verbatim from the explorer project; keep both
  copies in step (DECISIONS 25). Adds `unsignableExtensions` (FR-W5).
- `queries.ts`: balances, asset info, pool share token, reserves (runtime
  API), block time, consumer limit. Values leave as `bigint` or `null`.
- `quotes.ts`: `AssetConversionApi` quotes; `rawRpc.ts`: a second, raw
  websocket reader for the cross-check; `crossCheck.ts`: reserves at a shared
  finalized block across endpoints.
- `swapTx.ts`, `liquidityTx.ts`: build `swapExactTokensForTokens`,
  `swapTokensForExactTokens`, `addLiquidity`, `removeLiquidity`.
- `swapSession.ts`: the `ChainSession` interface the Swap, Pool and Move
  screens use (reads, quotes, build, send, verify). `send` rebuilds the call
  and refuses with `CallChangedError` if its hex differs from the reviewed
  one.
- `submit.ts`: sign and track one extrinsic (explicit mortal era,
  `allowCallDataAlteration: false`, unknown extensions refused before the
  wallet). `events.ts`: outcome from our extrinsic's events only.
  `verifyTx.ts`: settle by transaction hash across the sending window.
- `statusClient.ts`, `statusVerify.ts`, `statusGate.ts`: fetch, verify,
  cache, rollback protection and the single "may this start" decision.

### 4.5 Bridge (`src/bridge`)

- `polkadex.ts`: `createBridgeChain`: `ready()` (send call and fee storages
  present), `route()` (reads `HyperFungibleToken.TokenContracts`,
  `ContractToAsset`, `Precisions`, `IsmpParams.BridgeFees`, `FeeCollector`,
  checks the round trip and the pin), `describe`, `fee`, `send`, `sendSell`
  (the one-approval `utility.batch_all`, flag off), `source` (find our send in
  the sending window and read `TokenSent`), `locate`, `localSwap`,
  `delivered` (ISMP `RequestReceipts` in child storage at the finalized
  head).
- `evm.ts`: `EvmBridge`: identity check, route check, issuer block list,
  quote (fee, allowance, balances, gas), send through the wallet, receipt and
  `Sent` log, nonce and replacement detection (sped up, cancelled), and
  `delivered` (`requestReceipts(commitment)` on the Sepolia host at the
  finalized block).
- `abi.ts`: the minimal ABI encoder for the token gateway `send` and `quote`.

There is no Hyperbridge SDK in the bundle (guard `sdk-confinement`).

### 4.6 Wallets (`src/wallets`)

- `injected.ts`, `session.ts`, `walletController.ts`: Polkadex extensions
  through `window.injectedWeb3`, no wallet library; several extensions at
  once, grouped; stale answers dropped; a new signer counts as an account
  change and closes open reviews (DECISIONS 76 to 78).
- `eip6963.ts`: Ethereum wallets by EIP-6963, loaded only on the Move screen
  (guard `swap-first-load`).
- `environment.ts`: phone and in-app browser detection (DECISIONS 81).
- `walletconnect.ts`: the interface only; always unavailable in this build.

### 4.7 Features and UI

- `src/App.tsx`: hash router; Swap is in the first load, Pool, Activity,
  Status and Help load on demand with recovery (`src/ui/DeferredPage.tsx`,
  `src/ui/pageLoaders.ts`).
- `src/ui/AppServices.tsx`: the chain session (retry until first
  connection), wallet controller, Activity store and status client, kept
  mounted across page changes.
- `src/features/swap/`: `controller.ts`, `SwapPage.tsx`, `ReviewSheet.tsx`,
  `TxTracker.tsx`, `view.ts` (one primary button driven by a state machine).
- `src/features/pool/`: same shape.
- `src/features/bridge/`: `controller.ts` (Move), `BridgeSwap.tsx` (the
  Across networks screen and staged routes), `history.ts` (saved moves,
  `MOVE_HISTORY_CAP` 500, `trimMoves`, `noDowngrade`), `journey.ts` (staged
  swap checkpoint), `shared.ts` (storage keys, delivery window),
  `MoveRecords.tsx`, `RecoveryReferenceForm.tsx`.
- `src/features/activity/`: `store.ts` (localStorage, cross-tab merge),
  `recheck.ts`, `filter.ts`, `paging.ts`, `ActivityPage.tsx`.
- `src/features/status/StatusPage.tsx`, `src/features/help/HelpPage.tsx`.
- `src/copy/en.ts`: all text, `t()` and `tKey()`. Components carry no text
  of their own (guard `banned-words` also checks JSX text).

Browser storage keys (per network): `polkapool:v2:<net>:moves`,
`polkapool:v1:<net>:journey`, `polkapool:v2:<net>:unreadable`,
`polkapool:v1:<net>:signedStatus`, `polkapool:v1:<net>:reference`, and the
Activity key from `activityKey()` in `src/core/activity/activity.ts`. A
format change needs a migration (`src/core/storage/migrateKeys.ts`) and must
keep unreadable rows (invariant I7).
The status floor is not in localStorage: it is in IndexedDB, database
`polkapool-status`, store `floor`, one record per network holding the signed
file's text (`src/chain/statusFloor.ts`, DECISIONS 266). If two valid signed
files disagree at the same sequence, the record retains both and the gate stays
closed across reloads. Publish a higher signed sequence to clear the dispute.
`signedStatus` mirrors the record for reloads and older builds. A format change of the floor
takes a new database name, never a new version. The open and the transaction
each get 5 s (`FLOOR_LIMIT_MS`). A read that cannot open, read or commit the
floor, or runs out of time, fails closed: a browser that cannot read IndexedDB
cannot swap, and the Status page says why.

### 4.8 Worker and the status file in KV

`worker/index.ts` runs for two things only (`wrangler.jsonc`
`assets.run_worker_first: ["/status.json"]` and
`not_found_handling: "none"`):

- `/status.json`: read from the STATUS KV namespace of that environment and
  passed on unchanged (`no-store`, CORS `*`, JSON). Nothing stored is a 404,
  a KV error is a 503; the app treats both as "off". The app verifies the
  signatures; the Worker never does.
- any path that matches no deployed file: a 404 nothing may cache
  (`worker/notFound.ts`, DECISIONS 128).

It calls no other host and holds no secret. The share pages (`/pool` and the
others, section 4.9) are files, so they never reach it; a path that is not a
file, mainnet `/faucet` included, is its 404. The testnet faucet relay
(`/api/faucet`, the `FAUCET_*` secrets, the `FAUCET_LIMIT` rate limit and the
`FAUCET_API` var) is gone: a Worker cannot fetch another name of its own
zone, so the faucet page calls the faucet host from the browser
(`faucetUrl` in the testnet config, its origin in the testnet `connect-src`;
DECISIONS 278, docs/TESTNET-FAUCET.md).

The status file is not part of a release: a code deploy or rollback cannot
change it, and publishing it never deploys code (DECISIONS 214). The Worker
source and `wrangler.jsonc` are part of the release fingerprint
(`filesDigest`, DECISIONS 130).

### 4.9 Build outputs

`npm run build` = `vite build` plus `scripts/release/postbuild.mjs`, writing
`dist/` with `version.json` (network, commit), `_headers` (generated from
`src/config`), `sbom.cdx.json` (CycloneDX from `npm sbom`, made
deterministic by `scripts/release/lib/sbom.ts`) and `release-manifest.json`
(sha256 of every file, `workerDigest`, `filesDigest`). The Status page shows
`filesDigest` as the release fingerprint.

Share pages and link previews (issue #187, DECISIONS 285). `index.html` is a
template: the `polkapool-static-head` plugin in `vite.config.ts` fills the CSP,
then renders `dist/index.html` and one page per tab (`swap.html`, `pool.html`,
`activity.html`, `status.html`, `help.html`, and `faucet.html` on testnet only)
with that tab's title, description, absolute address and preview image
(`src/ui/shareLinks.ts`), and copies this network's images from
`og/<testnet|mainnet>/<tab>.png` to `dist/og/<tab>.png`. Cloudflare serves
`pool.html` at `/pool` and redirects `/pool/` there (`html_handling`
`auto-trailing-slash`). The pages differ only in the head, so they load the
same bundle under the same CSP; the `release-files` guard makes every page
again from `dist/index.html` and fails on any other difference (DECISIONS
289). On testnet every description ends with "Test network: tokens have no
value." A page's title and tab name are the ones the app shows (`pageTitle`
and the `nav.<tab>` keys, DECISIONS 289), so a share card and the app say the
same. To change a preview: change the copy key (the page follows). If the
image shows that text (the tab's name or line, the badge, the host, or the
picture its alt text names), render the image again with `render.py` in the
CTO team's `design/polkapool-og/` folder and copy the PNG into `og/`.
Compare the new PNG with the copy visually before updating its sha256 and
text together in `test/helpers/ogImages.ts`. `test/unit/shareImages.test.ts`
checks the PNG hash and the copy against separate pins. It does not read
text from the pixels. Updating only the copy and its text pin can leave an
old image undetected. `test/unit/shareBuild.test.ts` checks that a build
ships the pinned bytes. A new tab needs an entry in `shareTabs`, a copy line and an
image per network.

---

## 5. Data flows

### 5.1 App start

1. `src/main.tsx`: frame-buster, `getNetwork()` for the build's network,
   `withRpcOverride()`, `validateNetwork()`; on problems the app shows them
   and stops. Opened at a share address (`/pool`) with no hash route, it
   first replaces the URL with `/#/pool` (`history.replaceState`, no reload;
   `shareRedirect` in `src/ui/shareLinks.ts`, DECISIONS 285); a query string
   stays in front of the hash route (`/pool?ref=x` becomes `/?ref=x#/pool`,
   DECISIONS 289).
2. `src/App.tsx` mounts `AppServicesProvider` (`src/ui/AppServices.tsx`) and
   the router. The chain session chunk loads after first paint.
3. `src/chain/client.ts` dials the endpoints in order, checks the genesis
   hash, reads the runtime version (`minSpecVersion` is a minimum) and the
   metadata, computes capabilities (`capabilities.ts`: swap needs
   `assetConversion`, `assetConversionApi`, `assets`; move needs
   `hyperFungibleToken` and `ismp`), checks the extension shapes
   (`txExtensions.ts`) and the runtime constants the maths hard-codes
   (DECISIONS 69). It repeats on every runtime upgrade.
4. `StatusClient` (`src/chain/statusClient.ts`) fetches `status.url`,
   verifies 2 of 3 signatures over `STATUS_DOMAIN` + body with
   `statusVerify.ts`, checks network and sequence (never lower than the
   floor every tab shares in IndexedDB, read, compared and written in one
   transaction, and an answer counts only once that commits. A read that
   cannot reach that floor authorizes nothing: DECISIONS 266).
   A file's `minCommit` is not enforced (DECISIONS 263). Until it says yes,
   `statusGate` keeps new operations off.

### 5.2 A swap

Files: `src/features/swap/controller.ts`, `src/core/quotes/*`,
`src/core/swap/preflight.ts`, `src/core/swap/review.ts`,
`src/chain/swapSession.ts`, `src/chain/swapTx.ts`, `src/chain/submit.ts`,
`src/chain/events.ts`, `src/core/lifecycle/txMachine.ts`,
`src/features/activity/store.ts`.

1. On each new head (only while the page is visible): reserves, quote,
   balances; the cross-check at most every 6 s.
2. Typing: 300 ms debounce, then a quote at the head
   (`AssetConversionApi_quote_price_*`), recomputed locally from the
   reserves at the same block; a mismatch is refused.
3. Pre-flight (`core/swap/preflight.ts`): balance, network fee (estimated up
   front, x1.2 buffer for Max), the 1 PDEX minimum and keep-alive, consumer
   limit, the minimum the pool keeps on the out side (DECISIONS 256), the
   receiving minimum, the single-source cap, impact level.
4. Review: `SwapPlan` (`chain/swapTx.ts` `planSwap`) with `amountOutMin` or
   `amountInMax` from the protection, the exact call hex, and the fee. The
   review sheet shows that call.
5. Confirm (`controller.confirm()`): refuses if the head stream has stalled
   (five block times, DECISIONS 231, 250); a fresh quote at the head pinned
   when Confirm was pressed; cross-check and balances read again;
   `presignDecision` (refuse, re-review, or proceed); the full pre-flight on
   the fresh quote; a second pre-flight against the limits the signed call
   keeps (MON-16, DECISIONS 229); the status file read again; then send.
6. `swapSession.send` rebuilds the call and throws `CallChangedError` if its
   hex is not the reviewed one. `submit.ts` signs with an explicit mortal era
   (64 blocks), `allowCallDataAlteration: false` and `withSignedTransaction`
   (`signAndSendOptions`), leaves `CheckMetadataHash` at mode 0 (the library's
   encoding, pinned by `test/chain/signingExtensions.test.ts`), and refuses unknown or drifted extensions before the wallet opens
   (`sign.UnknownExtension`, DECISIONS 136). Only a wallet named in
   `features.metadataHashWallets` (empty on every network) signs with mode 1
   and the runtime's RFC-0078 hash (`chain/metadataHash.ts`, lazy chunk); no
   hash, no signature (`sign.MetadataHash`, DECISIONS 258).
7. Tracking: lifecycle events go through `txMachine.ts`. Success needs
   `system.ExtrinsicSuccess` in our extrinsic's events; the result is the
   `assetConversion.SwapExecuted` whose exact side equals the plan amount
   (DECISIONS 230). Missing or partial events are "unknown", settled by hash
   (`verifyTx.ts`). Past the sending window on the best head it is
   `expiryCheck`, settled on final blocks only (DECISIONS 227, 244).
8. Activity: a record is written before the wallet opens and updated with
   the outcome; on reload, unsettled records are checked by hash
   (`features/activity/recheck.ts`).

### 5.3 A pool deposit (and withdrawal)

Files: `src/features/pool/controller.ts`, `src/core/pool/plan.ts`,
`src/core/pool/preflight.ts`, `src/core/amm/liquidity.ts`,
`src/chain/liquidityTx.ts`, plus the swap's session, submit, events and
Activity.

1. On each head: reserves, total shares and the account's shares at that
   head, balances, cross-check. The other side of a deposit and every
   withdrawal figure are computed locally (`linkedAmount`, `expectedOut`).
2. Deposit: `planAdd` gives desired amounts and minimums from the protection;
   `simulateAdd` mirrors the pallet's u128 `mul_div` and answers `Overflow`
   where the pallet would (DECISIONS 232). An empty pool is refused
   (DECISIONS 63).
3. Withdrawal: `planRemove`, `maxRemove` (what can leave without emptying
   the pool, `MINT_MIN_LIQUIDITY`), `simulateRemove`. Withdrawals never read
   the status file (DECISIONS 62).
4. Confirm: fresh read at the pinned head, cross-check, balances,
   pre-flight, then `poolPresign` replays the reviewed call against the fresh
   pool: send byte for byte, or re-open the review with new figures. For a
   deposit only, the status file is read again.
5. `addLiquidity` / `removeLiquidity` through `submit.ts`; the result comes
   from `LiquidityAdded` / `LiquidityRemoved`; Activity as for swaps.

### 5.4 A bridge move

Files: `src/features/bridge/controller.ts`, `src/features/bridge/BridgeSwap.tsx`,
`src/bridge/polkadex.ts`, `src/bridge/evm.ts`, `src/bridge/abi.ts`,
`src/core/bridge/*`, `src/features/bridge/history.ts`,
`src/features/bridge/journey.ts`, `src/wallets/eip6963.ts`.

Polkadex to Ethereum (move out):

1. `checkRoute(asset)`: `BridgeChain.route()` reads the registered contract
   for the asset, checks it maps back to the same asset, equals the pinned
   `BridgeConfig.tokens` entry (DECISIONS 191), reads precisions and the
   live `BridgeFees` and `FeeCollector`. `EvmBridge.checkRoute` checks the
   contract on Sepolia against the host.
2. Recipient: typed or from the Ethereum wallet; exactly 20 bytes, not zero,
   not any contract the move uses (`evmAddressProblem`,
   `evmRecipientProblem`, DECISIONS 186, 192). EIP-55 checksum if mixed case.
3. Amount: rounded down to what the destination precision can carry
   (`roundDownForDestination`), advisory cap (`capVerdict`), budget
   including the bridge fee on top (`bridgeBudget`). The direct testnet
   samples support this calculation (decision 305). Recheck it for
   each network and verify the sell batch separately.
4. Review: `MovePlan` (asset id, `{ Evm: chainId }`, recipient, amount,
   timeout from config, relayer fee, no call data), the call described and
   the fee from `paymentInfo`. `review()` never sends
   (`test/ui/moveReviewNeverSends.test.ts`).
5. Confirm: `hyperFungibleToken.send` through the same `submit.ts`. The move
   record is saved before the wallet opens, with the timeout it was reviewed
   with (DECISIONS 142, 187).
6. Tracking: `source()` finds our send in the sending window, reads
   `TokenSent` (from, to, amount, dest, commitment; DECISIONS 193) and stores
   the commitment as the delivery reference; then `EvmBridge.delivered()`
   polls the Sepolia host's `requestReceipts(commitment)` at finalized.
   "Received" is shown only from the destination receipt, never from a
   balance. With timeout 0 nothing expires and there is no refund path.

Ethereum to Polkadex (move in): `EvmBridge.quote()` (gateway fee, allowance,
balances, gas); an approval first when the allowance is short (a short
non-zero allowance is first reset to zero, then a fresh review approves the
exact total); `eth_sendTransaction` through the wallet;
the nonce is read at once (DECISIONS 210); the `Sent` log gives the
commitment; `BridgeChain.delivered()` reads the ISMP `RequestReceipts` child
storage at the Polkadex finalized head. Sped-up, cancelled or dropped
Ethereum transactions are detected by nonce (DECISIONS 205).

Staged routes ("move in, then swap", "swap, then move out"): two separate
reviews and approvals. The swap checkpoint (`journey.ts`) survives reload;
recovery by reference is verified before it is saved (UI-2, DECISIONS 204).
The one-approval sell (`utility.batch_all` of an exact-in swap and the send)
is built but off on every network (DECISIONS 104).

### 5.5 Reload and recovery

Every in-flight record is rechecked on load: swaps and pool changes by hash
over the sending window, moves by source then destination receipt. A
finished record is never downgraded by a later failed read (DECISIONS 211;
`test/ui/moveNoDowngrade.test.tsx`). Two tabs merge rather than overwrite
(DECISIONS 195, 207; `test/ui/twoTabs.test.ts`). Rows this build cannot parse
are set aside verbatim and never deleted (DECISIONS 125, 126).

---

## 6. Chain facts the code relies on

Testnet, read from the live chain on 2026-11-09 (`test/fixtures/storage-394.json`), at
block 149531 on 2026-12-10 (`test/fixtures/metadata-394.json`, metadata v14, v15 and v16,
issue #101) and from `src/config`:

| Fact | Value | Where the code holds or checks it |
|---|---|---|
| Runtime | spec 394 (`node`, impl `polkadex-official` 0), transaction version 3; config minimum 393 | `TESTNET.minSpecVersion`, `chain/client.ts`, `chain/capabilities.ts` |
| Genesis | `0xc8e4ae0e...e35880` | `TESTNET.genesisHash`, checked on connect |
| SS58 prefix | 88 | `PolkadexNetworkConfig.ss58Prefix`, `core/encoding/ss58.ts` |
| Pallet indices (394) | System 0, Utility 1, Babe 2, Timestamp 3, Balances 6, TransactionPayment 7, Assets 34, AssetConversion 46, AssetConversionTxPayment 47, PoolAssets 51, Ismp 68, IsmpGrandpa 69, HyperFungibleToken 72, IsmpParams 73 | read from metadata at run time, never hard-coded |
| Transaction extensions (394) | CheckNonZeroSender, CheckSpecVersion, CheckTxVersion, CheckGenesis, CheckMortality, CheckNonce, CheckWeight, ChargeAssetTxPayment, CheckMetadataHash, WeightReclaim | `chain/txExtensions.ts`, `test/chain/signingExtensions.test.ts` |
| CheckMetadataHash | mode 0, no hash, on every transaction: the library's own encoding, not set in `submit.ts`; proved by test, and a wallet that signs with the hash enabled is refused in the test. Mode 1 with the RFC-0078 hash only for a wallet on `features.metadataHashWallets` (empty everywhere); needs v15+ metadata from the node | `test/chain/signingExtensions.test.ts`, `test/chain/metadataHash.test.ts`, DECISIONS 136, 258 |
| PDEX | native, 12 decimals, existential deposit 1 PDEX | `networks.ts` `PDEX` |
| tUSDT | Assets id 777001, 6 decimals, min balance 1, sufficient | `TESTNET.assets.USDT` |
| Pool | PDEX/777001, share token 256008 (PoolAssets), pool account in config | `TESTNET.pool` |
| Pool fee | 0.3% (`LPFee` 3 per mille), stays in the pool | `core/amm/formula.ts`, checked against the constant at start |
| Swap payout | the pool pays the output keep-alive (`credit_swap`, `Preserve`): at most the reserve less the out token's minimum, else `token.NotExpendable` | `core/amm/limits.ts` `poolOutLimit`, DECISIONS 256 |
| First-deposit floor | `MintMinLiquidity` 100 | `core/amm/liquidity.ts` |
| Network fee | paid in PDEX through TransactionPayment, withdrawn keep-alive; paying in tUSDT via ChargeAssetTxPayment `WithId(777001)` is possible on chain but off in the app | `core/fees/feeAssetPlanner.ts`, flag `feeInUsdt` |
| Consumer limit | `MaxConsumers` 16 (not exposed as a constant in 393; a runtime that exposes it wins) | `limits.maxConsumers`, `queries.ts readConsumerLimit` |
| Block time | 12 s; read from BABE, clamped to 3 to 48 s | `limits.blockTimeMs`, `queries.ts readBlockTimeMs`, DECISIONS 250 |
| Mortality | 64 blocks (about 12.8 minutes) | `limits.mortalityBlocks` |
| Bridge send | `hyperFungibleToken.send(SendParams)`: asset id, destination `{ Evm: 11155111 }`, recipient `Bytes` (not length-checked on chain), amount, timeout, relayer fee, call data | `bridge/polkadex.ts`, DECISIONS 186 |
| Timeout | 0 for testnet and planned mainnet transfers (no expiry or timeout refund) | `SEPOLIA.timeoutSeconds`, `validate.ts`, decisions 187 and 302 |
| Bridge fees | `IsmpParams.BridgeFees`: tUSDT 1 tUSDT, PDEX 6 PDEX, in the moved asset, to `FeeCollector` | read live at every review |
| HFT registrations | tUSDT 777001 <-> `0x48224cdca08dbeb1b388ad1d408584c23e33db3b`, PDEX 0 <-> `0x9c02d7ee15a9f5fcf0a50c2c19e6bb81e1c00ec9`; precisions 6 and 18 | pinned in `SEPOLIA.tokens`, DECISIONS 191 |
| Sepolia host | `0x9AA003594d59C62EE17A73A569Fd7B1DbdBd71E1` (Hyperbridge's own Sepolia host, the one both Sepolia token contracts name, issue #102), state machine `SUBSTRATE-PDEX` | `SEPOLIA.host`, `config/contracts.ts` |
| Events | `TokenSent(from, to, amount, dest, commitment)`, `BridgeFeePaid(from, collector, asset, dest, fee)` | `test/chain/bridge394Events.test.ts` |
| Coprocessor | `Kusama(4009)` on testnet | `storage-394.json` (readiness check) |
| RPC | one testnet endpoint, `wss://polkadex-testnet.polkadex.ee`, no fallback, no cross-check endpoint | `TESTNET.rpc` |

The chain team has said later runtime fixes will change very large swap
amounts and pool creation slightly (U256 work). The swap reference tests
(DECISIONS 1) must be rerun against the testnet when those land, before any
limit is raised (DECISIONS 190).

---

## 7. Safety invariants

These must never break. Each row says where it is enforced and where a test
proves it. A change that touches one of them is a money-path change: red
test first, and the strongest review (section 8.11).

| # | Invariant | Enforced in | Proved by |
|---|---|---|---|
| I1 | **Fail closed for new operations.** No verified 2-of-3 signed status file for this network means no new swap, deposit, move or route. Withdrawals, tracking, recovery and Activity never wait for it. | `core/status/statusFile.ts` (`verifyStatus`, `mayStart`), `chain/statusClient.ts`, `chain/statusGate.ts`; controllers re-read status right before the wallet | `test/unit/status.test.ts`, `test/chain/statusClient.test.ts`, `test/ui/signedStatus.test.tsx`, `e2e/chaos.spec.ts` |
| I2 | **Mainnet nulls mean off.** A null required value refuses new operations at start and refuses a mainnet release. | `config/validate.ts` (`requiredNulls`, `validateNetwork`), `scripts/guards/mainnet-nulls.sh` | `test/unit/config.test.ts`, `test/guards/guards.test.ts` |
| I3 | **The wallet signs exactly what was reviewed.** The call is rebuilt and compared by hex; the library may not alter call data; a re-quote that changes the call re-opens the review. | `chain/swapSession.ts` (`CallChangedError`), `chain/submit.ts`, `core/pool/plan.ts` `poolPresign`, `core/quotes/refresh.ts` | `test/chain/verifyAndSession.test.ts`, `test/chain/submit.test.ts`, `test/ui/controller.test.ts`, `test/ui/poolController.test.ts` |
| I4 | **Nothing is sent on a guess.** A read that fails keeps the review open with a message; a stalled head stream refuses; a missing figure refuses. | swap and pool `confirm()`, `core/swap/confirmNotice.ts`, `core/errors/invariant.ts` | `test/unit/headStall.test.ts`, `test/ui/controllerRecovery.test.ts` |
| I5 | **Never say "nothing was spent" or "not sent" when unsure.** Missing events are "unknown"; past the window on the best head is `expiryCheck`; only final blocks settle "expired"; a node rejection after signing is not stuck; an imported file cannot claim nothing was sent. While the outcome is pending the tracker offers no "again" action. | `chain/events.ts`, `chain/verifyTx.ts`, `core/lifecycle/txMachine.ts`, `src/ui/TxProgress.tsx`; DECISIONS 200 to 203, 212, 227, 244 | `test/unit/expiryCheck.test.ts`, `test/unit/finalityRules.test.ts`, `test/ui/moveNodeRejection.test.ts`, `test/ui/transactionViews.test.tsx` |
| I6 | **Results come from the chain's event, not the estimate.** Success needs `ExtrinsicSuccess` of our extrinsic; the swap result is the `SwapExecuted` matching the plan's exact side; batch item failures are read. | `chain/events.ts`, `chain/verifyTx.ts` | `test/unit/userSwapEvent.test.ts`, `test/chain/verifyAndSession.test.ts` |
| I7 | **Records are never silently dropped.** Unparseable rows are set aside verbatim; caps drop only finished, readable records, oldest first; an import never displaces existing records and says what it skipped; a finished state is never downgraded; tabs merge. | `core/storage/unreadable.ts`, `core/activity/activity.ts`, `features/bridge/history.ts` (`trimMoves`, `noDowngrade`), `features/bridge/controller.ts` `importHistory`; DECISIONS 125, 126, 195, 211, 241, 247 | `test/unit/unreadable.test.ts`, `test/ui/moveHistoryCap.test.ts`, `test/ui/moveNoDowngrade.test.tsx`, `test/ui/twoTabs.test.ts`, `test/ui/activityMoves.test.tsx` |
| I8 | **An Ethereum recipient is exactly 20 bytes, not zero, and not a contract the move uses.** Checked at every entry point and again where the send is encoded. | `core/bridge/evmAddress.ts`, `bridge/polkadex.ts`, `features/bridge/controller.ts`; DECISIONS 186, 192 | `test/unit/evmAddress20.test.ts`, `test/ui/evmAddress20.test.ts`, `test/ui/evmRecipientContract.test.ts` |
| I9 | **Only the pinned token contracts.** A route whose registry entry is any other contract, or does not map back to the same asset, is refused; a saved move naming an unpinned contract is flagged. | `bridge/polkadex.ts` `route()`, `config/validate.ts`, `features/bridge/history.ts` `pinMismatch`; DECISIONS 191, 199 | `test/chain/bridge394Route.test.ts`, `test/ui/movePinAndHelp.test.tsx` |
| I10 | **Assets by id, never by symbol.** Only configured ids; decimals cross-checked with the chain at start. | `config/networks.ts`, `core/encoding/assetKind.ts`, `chain/swapSession.ts`; DECISIONS 69 | `test/unit/config.test.ts`, `test/chain/verifyAndSession.test.ts` |
| I11 | **Unknown transaction extensions are refused before the wallet opens**, and every transaction uses CheckMetadataHash mode 0 (the library's encoding; the test fails if a wallet signs with the hash). | `chain/submit.ts`, `chain/txExtensions.ts` `unsignableExtensions`; DECISIONS 136 | `test/chain/signingExtensions.test.ts` |
| I12 | **The status bypass exists only in a development build on testnet with no keys configured.** A bad signature, rollback or halt never bypasses. | `chain/statusGate.ts` (`import.meta.env.DEV`), guard `no-dev-bypass` | `test/chain/statusGate.test.tsx`, `test/guards/guards.test.ts` |
| I13 | **No first deposit, and the pool can never be emptied.** | `core/pool/plan.ts`, `core/pool/preflight.ts`; DECISIONS 63 | `test/unit/pool.test.ts`, `test/ui/poolController.test.ts` |
| I14 | **Pre-flight against the pallet's real limits**: keep-alive and the 1 PDEX minimum, consumers, u128 overflow, the out token minimum the pool keeps, the minimum received for the least the signed call accepts. | `core/swap/preflight.ts`, `core/pool/preflight.ts`, `core/amm/*`; DECISIONS 228, 229, 232, 256 | `test/unit/preflight.test.ts`, `test/unit/amm.reference.test.ts`, `test/unit/amm.property.test.ts` |
| I15 | **No keys, secrets or keyed URLs in the repo or the build**; tests never send real funds; the e2e signer key never reaches `src` or `dist`. | guards `no-secrets`, `keyed-url`, `no-test-signer`; `e2e/support/wallet.ts` | `test/guards/guards.test.ts`, `test/e2eSupport/walletLeak.test.ts` |
| I16 | **Only bundled code runs**: strict CSP from config, no inline or third-party script or style, no Ethereum code in the Swap first load. | `config/csp.ts`, guards `csp-present`, `swap-first-load`, `sdk-confinement` | `test/guards/guards.test.ts`, `test/guards/releaseLows.test.ts` |
| I17 | **A release is what the commit says.** Clean tree, two byte-identical builds, `node_modules` equal to the lockfile, no env files, signed tag for mainnet. | `scripts/release/build.sh`, `repro-check.sh`, `lib/node-modules-check.mjs`, `check-tag.sh` | `test/guards/releaseScripts.test.ts`, `test/guards/tagRelease.test.ts`, `test/guards/nodeModulesCheck.test.ts` |
| I18 | **Network values only in `src/config`.** | guard `config-literals`; DECISIONS 188 | `test/guards/configLiterals.test.ts` |

---

## 8. Development workflow

### 8.1 Toolchain

Node 22.12 or newer within Node 22, and npm 10.9 (`package.json`
`engines`; `.npmrc` has `engine-strict`, so another npm, or a Node the locked
packages do not support, fails `npm ci` with `EBADENGINE`). The SBOM bytes
depend on the npm line, which is why it is pinned (DECISIONS 105, 115, 255).
Shell scripts must run on macOS bash 3.2 (no
`mapfile`, no `declare -A`, no `${x,,}`). Command blocks in docs must not
contain `#` comments (zsh runs them; `test/guards/docsCommandBlocks.test.ts`).
Startup problems: [STARTUP.md](STARTUP.md).

### 8.2 First run

```
bash scripts/check-runtime.sh
npm ci --ignore-scripts
npm run diagnose
npm run dev
```

`npm run diagnose` is read-only (DNS, websocket, metadata, genesis, minimum
spec). Never change the genesis check to make an endpoint connect.

### 8.3 Tests by level (AGENTS.md)

Every change is MONEY, NORMAL or LIGHT, and the highest level touched counts.
NORMAL has tests in the same pull request, LIGHT needs none. For MONEY: write the acceptance or regression
test, run it, confirm it fails for the intended reason, commit it
(`test(red): ...`), then the smallest change that passes (`fix: ...` or
`feat: ...`), then refactor with tests green. Characterization tests may pass
at once and are not called red. Transaction-flow changes must test async
cancellation, account changes, uncertain submissions and reload recovery.
Report environment-blocked checks as blocked, never as passed.

### 8.4 Commands

| Command | What it does |
|---|---|
| `npm run typecheck` | `tsc --noEmit`, strict, erasable syntax only, `.ts` import extensions |
| `npx vitest run <files>` | while iterating: only the affected tests |
| `npm run test:coverage` | the whole suite with the coverage gates (8.6) |
| `npm run build` | `dist/` plus postbuild files |
| `npm run guards` | all 20 guards on the real tree (build first, or seven guards fail closed on a missing `dist/index.html`) |
| `npm run check` | typecheck, build, coverage, guards |
| `bash scripts/release/repro-check.sh` | two builds, byte for byte |
| `npm run test:e2e` | Playwright (needs `npx playwright install chromium` once) |
| `npx playwright test --list` | must list every spec after any e2e change |
| `npm run audit` | dependency advisories, high and critical block (`audit-exceptions.json`, expiring) |

The full gate CI runs (`.github/workflows/ci.yml`): `npm ci
--ignore-scripts`, audit, `npm run check`, repro check, wrangler dry run for
both environments; and a separate `e2e` job in the pinned Playwright
container.

### 8.5 Guards

`scripts/guards/*.sh` (bash 3.2), run by `scripts/guards/run-all.sh`, which
derives the list from the directory. Each guard is proved failing on a
planted defect, with its message checked, in `test/guards/` before it runs on
the real tree. Rules for guards: list files by exclusion, never by
allowlist; render the failure message, not only the exit code; under `set
-e` capture status as `check=0; cmd || check=$?`.
Guards must not depend on grep's binary-file message (BSD grep on macOS prints
it on stdout, GNU grep on stderr): pass `-I` to skip binaries, or `-a` to read
them as text (secret scans), never neither (DECISIONS 265).

| Guard | Protects against |
|---|---|
| `actions-pinned` | a CI action or container not pinned by commit SHA or digest |
| `banned-words` | user copy with a banned word, or text written in a component |
| `bundle-budget` | the first load growing past budget (`bundle-budget.conf`) |
| `config-literals` | network values outside `src/config` |
| `core-purity` | `src/core` importing outside core or touching browser, network, time or randomness |
| `csp-present` | a missing or weakened CSP, wildcard or scheme-only sources, inline or third-party script; a share page (`dist/<tab>.html`) whose CSP or scripts differ from `index.html` |
| `dashes` | en or em dashes in any repo file |
| `ignore-hints` | a coverage ignore hint beyond the two documented in AGENTS.md and DECISIONS 252 |
| `internal-names` | an internal agent or model name in any repo file |
| `keyed-url` | keyed URLs, credentials in URLs, dead RPC vendors |
| `lockfile-audit` | loose versions, non-registry or non-sha512 entries, tarball name mismatch |
| `mainnet-nulls` | a mainnet release with null config |
| `no-dev-bypass` | the development status bypass in `dist/`, or the gate missing |
| `no-ts-directives` | a type-check escape directive (nocheck, ignore) anywhere in `scripts/` |
| `no-secrets` | secret-looking content in `dist/` or the source tree |
| `no-test-signer` | the e2e signer marker or a dev key in `src/` or `dist/` |
| `release-files` | missing or stale `_headers`, manifest or SBOM; a share page or `/og/*` without no-cache; a share page or preview image that is not a tab of the release's network, or a tab of it without its page or image; a page that is not `index.html` with only its own head values |
| `sdk-confinement` | the Hyperbridge SDK anywhere in the app |
| `status-min-seq` | a network's `status.minSeq` that is not a safe whole number, or lower than at any release tag reachable from HEAD or the merge base with main (DECISIONS 264; a pull request gate, not a deploy gate) |
| `swap-first-load` | Ethereum wallet or bridge code in the Swap first load |
| `tracked-paths` | a tracked `node_modules` path or a symlink out of the repo |

Never weaken a guard to make a change pass; fix the change.

### 8.6 Coverage

Measured: `src/**/*.ts(x)`, `scripts/release/lib/**/*.ts`,
`scripts/spikes/lib/**/*.ts` and `worker/**/*.ts` (`vitest.config.ts`). Each MONEY
path needs 100% lines, statements, branches and functions, and all of it together
90%. The paths are listed in AGENTS.md; `test/guards/coverageLevels.test.ts`
keeps both lists equal. No new ignore pragmas (AGENTS.md, Coverage). Two exist and are an open item
(DECISIONS 239). The CLI scripts (`scripts/release/*.mjs`,
`scripts/spikes/*.mjs`, `scripts/guards/lockfile-audit.mjs`) are outside both
typecheck and coverage today (REL-21, DECISIONS 237); their behaviour is
covered by tests that run them as child processes.

### 8.7 Reproducible build

`scripts/release/repro-check.sh` builds twice and compares every file;
`build.sh` refuses a dirty tree (or stamps `<sha>-dirty` with
`ALLOW_DIRTY=1`), env files, `VITE_POLKADEX_RPC_URL`, and a `node_modules`
that differs from the lockfile. Cross-machine reproducibility has not been
proven (only same machine).

### 8.8 Browser tests (e2e)

Playwright against a production-shaped build (`e2e/support/globalSetup.ts`
builds it with throwaway status keys, never touching
`src/config/statusKeys.ts`). The chain is faked: `e2e/support/fakeChain.ts`
(start-up responder) and `e2e/support/fakeNode.ts` (a stateful node with real
blocks, storage encoded with `metadata-394.json` by default, signed extrinsics decoded,
signature-checked and applied with an independent AMM implementation in
`e2e/support/amm.ts`). The wallet is `e2e/support/wallet.ts`: an injected
extension whose key stays in the test process. Status scenarios:
`e2e/support/status.ts`. No live chain, Ethereum wallet, bridge or phone is
covered; those stay in `docs/TESTING-*.md` checklists. `test/e2eSupport/`
proves the fakes in the normal suite. See [QUALITY.md](QUALITY.md).

### 8.9 Screenshot specs

`e2e/sprint4-screens.spec.ts` and `e2e/sprint5-screens.spec.ts` save PNGs at
1280 and 390 px (Sprint 4) or 1280 and 320 px (Sprint 5). The standard browser
suite skips these captures. Run both suites in a fresh directory for each
revision so stale images cannot hide a missing state.

```
screens=$(mktemp -d)
echo "$screens"
SPRINT4_SCREENS=1 SPRINT5_SCREENS=1 SCREENS_DIR="$screens" \
  npx --no-install playwright test e2e/sprint4-screens.spec.ts e2e/sprint5-screens.spec.ts --project=chromium
```

Keep the original views alongside the two extra phone screenshots. Sprint 4
screen 24 shows the pause notice after scrolling, and Sprint 5 screen 23
shows the full wallet-minimum warning in the review dialog. The regular
tracker focus tests check heading placement before any capture scrolling.

For the signed-status review, run `gh workflow run status-screens.yml --ref main`.
The same workflow runs when the capture specs, signed-status fixture or workflow
change in a PR or on main. Its artifact contains 14 PNGs for Sprint 4 screen 23
and Sprint 5 screens 12 and 13. Record the run URL and commit in the release issue
after reviewing the desktop and phone layouts.

Sprint 4 screens 7 and 8 use simulated changes to the bridge fee and a
failed route read. Check the error in the review sheet and on the form at
both widths. Screen 10 shows Latest move before and after a simulated
receipt. Keep the screen reader check open until someone hears the status
change and records the result. With both suites enabled, only Sprint 4
screen 29 still uses `test.fixme`. It requires a custom review window.

Sprint 5 screen 11 uses simulated route reads
to check keyboard focus on review and after Back. Screen 14 uses a saved
checkpoint and two fixture accounts. Screen 15 uses a simulated arrival
to show the Swap heading under Buy. Track live evidence separately.
Replace a `fixme` only when a fixture can exercise the intended state.

### 8.10 Live, read-only scripts

Against the testnet from a machine that can reach it; none signs or sends
unless a flag says so: `npm run diagnose`, `npm run diagnose:bridge`,
`scripts/spikes/live-quote-check.mjs`, `swap-dry-run.mjs`,
`pool-dry-run.mjs`, `bridge-394-check.mjs` (READY or NOT READY; `--write`
saves a metadata fixture), `fee-in-usdt-check.mjs` (`--submit` sends; use a
throwaway account). Run them with `node --experimental-strip-types`.

### 8.11 Branches, merges and review

- One branch per sprint or fix, from current `main`; commit messages say
  what changed and cite the finding or requirement id.
- Merge with merge commits, never squash; stacked branches merge in order.
  Do not use the hosting site's "Update branch" or "Resolve conflicts"
  buttons: a web merge once dropped hundreds of lines silently. Merge and
  resolve locally, run `npm run check`, push.
- Review by level (AGENTS.md): MONEY gets a separate full review, NORMAL one
  review, LIGHT the author's own check. UX changes start from a written design spec and get a
  fidelity review against screenshots.
- `npm run check`, the repro check and `npx playwright test --list` before
  every push; `npm run test:e2e` on a machine with Chromium.

---

## 9. Release and operations

All of it is in [RELEASE.md](RELEASE.md); the scripts refuse anything unsafe
and say why. In order:

| Step | Section | Script |
|---|---|---|
| Cloudflare tokens, one deploy and one KV-only status token per network | 1 | none (dashboard) |
| KV namespaces, ids into `wrangler.jsonc` | 1b | none |
| Key ceremony: three holders, any two sign | 3 | `status-keygen.mjs`, `status-rewrap.mjs` |
| Signed status file (intent, two signatures, combine, verify) | 4 | `status-sign.mjs`, `status-combine.mjs`, `status-verify.mjs` |
| Publish the status file to KV (no deploy) | 7 | `status-publish.sh` |
| Tag (mainnet requires it, before the deploy) | 6a | `tag-release.sh`, `check-tag.sh` |
| Deploy | 5 | `deploy-cloudflare.sh` (builds twice, tests, guards, asks for the token after you type `DEPLOY`) |
| Verify the live site | 6 | `verify-live.sh` |
| Halt and reopen (no routine re-sign) | 7 | as above |
| Rollback | 8 | redeploy the previous tag; never roll back to a Worker version from before the KV status change |
| IPFS backup | 10 | `ipfs-pack.sh` (later) |

Operational rules worth knowing before you touch anything:

- Tokens are never in the environment or a file; the scripts ask for them
  and pass them to `wrangler` only (DECISIONS 213, 223, 224).
- One status publisher at a time; KV has no compare-and-set (DECISIONS 225).
- The app ignores a status file's `minCommit` (DECISIONS 263), so a deploy
  never needs a new file. Only a build from before that decision enforces it,
  so `status-publish.sh` warns when it does not match the live build.
- A status file has no expiry (DECISIONS 262): the holders sign only to halt
  or to reopen, and the last published file stays live.
- A record saved with the `expiryCheck` note is unreadable to a build older
  than Sprint 5; after a rollback past it such rows are set aside, not lost.

---

## 10. How decisions are recorded

`docs/DECISIONS.md` holds every decision in force in short form, one to three
lines each. The reasons, evidence and history up to 24 December 2026 are in
`docs/archive/DECISIONS-FULL-2026-12-24.md`, which is not edited any more. Do
not read the archive whole; search it by number or finding:

```
grep -nE "^(12|313)\. " docs/DECISIONS.md
grep -nE -A20 "^264\. " docs/archive/DECISIONS-FULL-2026-12-24.md
grep -n "MON-14" docs/archive/DECISIONS-FULL-2026-12-24.md
```

Rules:

- A new entry takes the next number, gap-free; `test/guards/qualityDocs.test.ts`
  fails on a gap, an out-of-order number or a file over 40 KB. Never renumber or
  reuse.
- Format: `314. **One-sentence decision.**` and at most two more lines. The
  reasoning, the tests and what was rejected go in the pull request.
- Only real design choices and deviations from the design documents; not
  routine fixes.
- When a later decision changes an earlier one, mark the earlier entry
  `(changed by N)` or `**Superseded by N.**` in the short file. Never edit the
  archive.

Finding ids used in commits and decisions: `MON-*` (money path), `UI-*`,
`REL-*` (release) from the full audit of 2026-11-12; `S<n> M/L/N` from the
sprint reviews; `FR-*` and `NFR-*` from the product requirements.

---

## 11. Known gaps and traps

- **Two coverage ignore pragmas** in `src/core/pool/plan.ts` and
  `src/core/amm/liquidity.ts` are the only exceptions AGENTS.md (Coverage) allows (DECISIONS 239, 252).
- **CLI scripts are not typechecked** (347 strict errors, DECISIONS 237).
- **Runtime coverage (S6-9, #101).** The browser and fake ledger default to
  testnet spec 394, transaction version 3. The 393 upgrade-note test covers
  the older runtime without bridge fee storage. The signing-extension tests
  check both captures, but the end-to-end mode 1 signing harness explicitly
  uses 393 until an independent 394 metadata hash is pinned. Never reuse a
  hash from another runtime. The transaction matrix can be run with
  `npm run test:runtime-fixture -- 394 test/fixtures/metadata-394.json`.
- **One-approval sell.** The direct outbound checks on `v0.19.0-testnet`
  support adding the move fee to the amount. `sellAsOneApproval` stays off.
  A successful live batch test and the [CEO decision on #105](https://github.com/Polkadex-Substrate/polkapool/issues/105)
  are still required. See [Deployment requirements](TESTING-BRIDGE.md#deployment-requirements).
- **Timeout 0** means a transfer cannot expire or receive a timeout
  refund. This applies to current testnet and planned mainnet sends.
  Earlier moves keep the window they were sent with (decisions 187 and 302).
- **A re-registration of a bridge token** needs a config change and a
  release (DECISIONS 191). By design.
- **Mainnet bridge needs code**, not only config: `validate.ts` accepts only
  Sepolia routes.
- **Single price source**: testnet has one RPC and no cross-check endpoint;
  quotes, reference and balances come from the same server (MON-19).
- **`txExtensions.ts` is a verbatim port** of the explorer project's module;
  a fix belongs in both (DECISIONS 25).
- **Plain `npm run build` reads `.env.local`**; only release builds refuse
  it. A local build with an override is not the release's bytes.
- **The dev status bypass** makes `npm run dev` behave unlike production on
  testnet (DECISIONS 29). Test the gate with a production build or e2e.
- **KV edge caching**: a halt takes up to about a minute to reach every
  location (DECISIONS 214).
- **Never roll back to a Worker version from before the KV status change**:
  it serves the status file it was uploaded with (RELEASE.md section 8).
- **WalletConnect is refused by config validation**; turning the flag on
  fails at start (DECISIONS 80). Phone wallets that sign over WalletConnect
  with `CheckMetadataHash` mode 1 can be named in `features.metadataHashWallets`
  (DECISIONS 258) once that is reviewed and the chain team confirms the runtime
  is built with the metadata hash; not verified with a real wallet yet.
- **`docs/TESTING-M*.md` and `TDD-REVIEW.md` are dated snapshots**; their
  test counts are not current (QUALITY.md).
- **README gaps**: the guard table omits `no-secrets`; the "Release pipeline"
  section predates RELEASE.md; the licence is not chosen (`UNLICENSED`,
  DECISIONS 28).
- **The live testnet runs an old build** (section 2.2) without status keys.
- **Share pages are previews, not routes**: `/pool` is a static file that
  starts the app and moves to `/#/pool`; the router still only knows hash
  routes. Link previews are cached by each platform, so a changed image or
  title can take days to show where a link was shared before (DECISIONS 285).
- **No support mailbox, terms text or risk notice** yet (product and legal
  owners).

---

## 12. Where to go next

- [ROADMAP.md](ROADMAP.md): Sprint 6 onwards, each sprint self-contained.
- [TESTING-BRIDGE.md](TESTING-BRIDGE.md): bridge readiness, the live run
  sheet, manual recovery.
- [TESTING-FEE-USDT.md](TESTING-FEE-USDT.md): spike S3.
- [QUALITY.md](QUALITY.md): e2e, bundle budget, Lighthouse, audit exceptions.
- [EXPLORER-INTEGRATION.md](EXPLORER-INTEGRATION.md): what the explorer could
  add for swaps and moves.
- [UX-BLEND.md](UX-BLEND.md), [UX-REVIEW.md](UX-REVIEW.md): interface history.
