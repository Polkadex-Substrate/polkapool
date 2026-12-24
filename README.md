# Polkapool

[Start here for development and handoffs](STARTUP.md) | [Polkapool Backlog](https://github.com/orgs/Polkadex-Substrate/projects/50/views/3)

A static web app for swapping PDEX and USDT on the Polkadex chain's built-in
pool (pallet-asset-conversion), and for adding to and withdrawing from that
pool, from the user's own wallet. No server of ours holds funds or sits
between the wallet and the chain. The testnet network flow moves registered
pool assets between Ethereum Sepolia and Polkadex through Hyperbridge's
HyperFungibleToken pallet and contracts, ISMP messages and a relayer.

**Status: testnet only, including staged Hyperbridge swaps.** Brand Polkadex; the public
address will be https://swap.polkadex.ee/ (the testnet build has its own,
https://swap-testnet.polkadex.ee/). On the testnet you can connect a
polkadot.js-compatible wallet extension and swap PDEX and tUSDT both ways,
spending an exact amount or receiving an exact amount, with price protection,
a review that shows the exact call your wallet will approve, a live tracker,
results read from the network's event, and a local Activity list checked
against the network by transaction hash. On Pool you see the PDEX/tUSDT pool
(reserves, price both ways, total pool shares, the 0.3% pool fee that stays
in the pool) and your position (pool shares, share of the pool, what they are
worth now in both tokens); you can add both tokens at the pool price (type
either side, the other follows) and withdraw 25/50/75/100% or an exact number
of pool shares, with the same price protection, review, tracker, results from
the network's event and Activity. The pool can never be emptied, and the app
says how much can leave before the wallet opens. On Swap, choose **Across
networks** to move in and then review a swap, or swap first and move the
confirmed proceeds out. These are separate, explicitly approved transactions.
The app checks release 394 fee interfaces, exact token registrations, both
chain identities and destination receipts. A running relayer alone is not
enough to enable an unregistered pool token. See [Hyperbridge testing](docs/TESTING-BRIDGE.md).
Mainnet values are deliberately empty (`null`); the app refuses to run new
operations on mainnet until they are filled from governance output.

Every page has a footer link to [Polkadex explorer](https://explorer.polkadex.ee/),
labeled **mainnet** and opening in a new tab. The public explorer currently serves
mainnet, so testnet transaction records retain their copyable IDs rather than
linking to a different chain. See [explorer integration](docs/EXPLORER-INTEGRATION.md)
for the complementary explorer features proposed for swaps and network moves.

New swaps, moves and deposits also need a verified signed service status file.
Fetching, signature verification, rollback protection and pre-approval refresh
are implemented. Testnet signing keys and file hosting still need deployment.
Until then a production build keeps them off
by design (withdrawing from the pool never waits for it); `npm run dev`
(development mode, testnet only) lets them through. See `docs/TESTING-M2.md`
and `docs/TESTING-M3.md` for the manual test checklists.

## Run it

Node 22.12 or newer within Node 22 (`npm ci` refuses earlier Node 22 releases: the locked test tools need 22.12), and npm 10.9 (the npm Node 22.12 and later ship). The SBOM bytes depend on the npm line, so another npm is refused twice: `npm ci` stops first (`.npmrc` has `engine-strict`, so it prints `EBADENGINE`), and `npm run build` would stop second. The fix is the same either way: `npm install -g npm@10.9`, then run again.

```
bash scripts/check-runtime.sh &&
npm ci --ignore-scripts &&
npm run diagnose &&
npm run dev
```

The shell check runs even when Node cannot start and reports the selected
Node/npm paths and supported versions. It does not install or repair anything.
For a missing Homebrew library or an already-checked-out branch, see
[startup troubleshooting](docs/STARTUP.md). The `&&` chain stops on failure.

Open the printed address. The build targets testnet unless `NETWORK=polkadex`.

The public testnet RPC is `wss://polkadex-testnet.polkadex.ee`; it is the
default, so no `.env.local` is needed (`.env.example` shows the variable).
Set `VITE_POLKADEX_RPC_URL` in `.env.local` to override it. Restart the dev
server after edits; production builds need rebuilding. This value is bundled
into the app and its Content Security Policy, so use a public `wss://` URL
without credentials or API keys. The endpoint must serve the configured
testnet genesis; the override does not change chain identity or asset IDs.
The override is for testnet only: a build prints the override it uses, and a
mainnet build (`NETWORK=polkadex`) with it set fails instead of honouring it.
A testnet build with the override keeps `npm run check` green: the meta CSP and
the `_headers` CSP both name the override, so `npm run build` and the
`release-files` guard agree with the startup above. Only a release build refuses it.
A release build (`scripts/release/build.sh`, `repro-check.sh` and so the
deploy) refuses while `.env`, `.env.local`, `.env.production` or
`.env.production.local` exists or `VITE_POLKADEX_RPC_URL` is set, and names
each one: Vite would read them into the release, which would then differ from
a clean clone of the same commit. Move the file out of the repository first.
The Status page shows the configured address even while offline.

`npm run diagnose` checks DNS, the websocket, runtime metadata, genesis and
minimum runtime version without sending a transaction. Use its output to
distinguish a network problem from a wrong-chain endpoint. It reads the same
development environment files as `npm run dev`; use `MODE=production` to
check production environment files. Do not change the genesis check to make
an unrelated endpoint connect. If the diagnostic succeeds but the page does
not connect, restart Vite and inspect the browser's websocket and CSP errors.

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server (testnet swaps work here; see Status above) |
| `npm run diagnose` | Read-only check of the configured RPC and chain identity |
| `npm run diagnose:bridge` | Read-only Sepolia route, token mapping, precision and fee checks |
| `npm run build` | Production build to `dist/` plus `dist/version.json`, `dist/_headers`, `dist/sbom.cdx.json` and `dist/release-manifest.json` |
| `npm test` | All unit, adapter and guard self-tests (Vitest) |
| `npm run test:coverage` | The same, enforcing 100% coverage of the MONEY code and 90% of all measured TypeScript together (AGENTS.md, Coverage) |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run guards` | Every guard on the real tree; needs `npm run build` first |
| `npm run audit` | Scan installed production and development dependencies; fail on high or critical advisories (requires registry access) |
| `npm run audit:report` | Same scan, reporting moderate and above |
| `npm run check` | typecheck, tests with coverage, build, guards |
| `npm run test:e2e` | Browser tests (Playwright, Chromium): production build, in-memory chain, axe, 320 px, chaos drills. Not part of `check`; CI runs it as its own job. See `docs/QUALITY.md` |

CI runs `npm run audit:report` (report only) and `npm run audit`
(blocking) after installing the exact lockfile. The
`lockfile-audit` guard checks pinning and integrity; it does not scan for
vulnerabilities. Run both checks when updating dependencies.

Reproducible build: `bash scripts/release/repro-check.sh` builds twice and
compares every output file byte for byte.

Releases (Cloudflare Workers static assets at swap-testnet.polkadex.ee, later
swap.polkadex.ee), the status key ceremony, signing the status file, rollback
and the version check: see [docs/RELEASE.md](docs/RELEASE.md).

Testing and review match the risk of a change: MONEY (transactions, amounts,
wallets, the bridge, releases and checks) is strictly test-driven, NORMAL has
tests in the same pull request, LIGHT (copy, styling, docs) needs no new tests.
The levels and the paths are in [AGENTS.md](AGENTS.md).
Coverage measures every runtime `.ts` and `.tsx` file under `src/`; only type
declarations are excluded. Coverage reports are written to `coverage/`.

## Layout

The Swap screen opens first. Pool, Activity, Status and Help download when
opened, with a named loading state and Try again / Reload page recovery.
The wallet, connection and transaction controllers stay mounted during page
changes. Runtime approvals are checked when connecting and during network
updates; [M16 validation](docs/TESTING-M16.md) covers early refusal, recovery
and continued activity tracking. [M17 validation](docs/TESTING-M17.md) covers
stalled update recovery and the Status approval check. See [M15 validation](docs/TESTING-M15.md) for the bundle measurements,
test-first evidence and browser acceptance checks.
The wallet menu and incoming cross-network screen offer a full, copyable
Polkadex receiving address; [M18 validation](docs/TESTING-M18.md) covers
clipboard feedback, manual copying and account changes.
Saved transfers retain their reviewed delivery window across reloads and
backups. [M19 validation](docs/TESTING-M19.md) covers elapsed-time guidance,
older records without a saved window and continued network tracking.
Activity separates swaps and pool changes from network moves, with transfer
summaries ordered newest first for the selected account. [M20 validation](docs/TESTING-M20.md)
covers accurate empty states, exact reviewed amounts, account changes and reloads.
Copy controls on transaction references offer manual selection when clipboard
access fails. [M21 validation](docs/TESTING-M21.md) covers swap, pool and bridge
trackers, pending copies, account changes and reloads.
Activity can be filtered by type and searched by asset, address or reference.
[M22 validation](docs/TESTING-M22.md) covers account-only results, loading,
imports and full backups while filters are active.
Network move rechecks show progress, distinguish read failures from transfer
outcomes, and explain when another check is running. [M23 validation](docs/TESTING-M23.md)
covers retries, missing references, stale responses and reloads.
Swap and pool Activity checks share pending reads and preserve newer records.
[M24 validation](docs/TESTING-M24.md) covers duplicate prevention, stale replies,
reloads and complete finalized scans before reporting expiry.
Activity reports failed browser saves and offers separate retry controls for
swap/pool and move history. [M25 validation](docs/TESTING-M25.md) covers unsaved
backups, safe retries, checkpoint status and reloads.
When history could not load safely, Activity explains how to preserve a backup
and recover it through reload and import. [M26 validation](docs/TESTING-M26.md)
covers protected history, incomplete exports and recovery without overwrites.
Staged-swap recovery has its own save retry and reference-copy control in
Across networks and Activity. [M27 validation](docs/TESTING-M27.md) covers
late references, protected recovery data and safe reloads after saving.
Activity file imports show reading progress and can be cancelled. A newer
selection or navigation away discards an unfinished read.
[M28 validation](docs/TESTING-M28.md) covers stale-file protection, controller
loading, keyboard focus and backups that retain their browser-wide scope.
Activity exports explain their scope and report download requests separately
from browser saves. [M29 validation](docs/TESTING-M29.md) covers download retries,
partial backups with unreadable records, resource cleanup and CI report uploads.
Activity detail copying shows progress, prevents duplicate requests and offers
selected manual text when clipboard access fails. [M30 validation](docs/TESTING-M30.md)
covers current-record feedback, keyboard order and account/navigation changes.
Bridge recipient and contract addresses also offer progress and selected
manual copying. [M31 validation](docs/TESTING-M31.md) covers transfer changes
and fixes for clipboard keyboard focus and accessible instructions.
Mobile wallet guidance also offers progress and a selected page link when
clipboard access fails. [M32 validation](docs/TESTING-M32.md) covers full gateway
URLs, route changes, menu closure and stale clipboard replies.

The wallet panel dismisses when keyboard focus moves outside it, preserving
the destination and discarding late clipboard replies. [M33 validation](docs/TESTING-M33.md)
covers forward/backward navigation and reopening.

Swap settings also dismisses when keyboard focus leaves, retaining protection
values and validation. [M34 validation](docs/TESTING-M34.md) covers reopening
and forward/backward keyboard navigation.

Transaction review keyboard wrapping respects collapsed Details sections.
[M35 validation](docs/TESTING-M35.md) covers hidden address controls, nested
disclosures and disabled confirmation.

Cancelling a transaction review returns focus to its opener when it is still
available. [M36 validation](docs/TESTING-M36.md) covers focus ownership, repeated
cancellation and preserved swap amounts.

Pool settings now follows the same keyboard dismissal behavior as Swap,
preserving protection and form input. [M37 validation](docs/TESTING-M37.md)
covers deposit and withdrawal settings.

The Ethereum wallet chooser supports Escape and Close with focus return,
without requesting a wallet. [M38 validation](docs/TESTING-M38.md) covers
keyboard reopening and accessible chooser state.

Leaving Across networks cancels pending wallet discovery; repeated clicks
share one discovery attempt. [M39 validation](docs/TESTING-M39.md) covers stale
account prompts, timer cleanup and fresh attempts.

The Ethereum chooser also closes when keyboard focus or a pointer moves
outside it, preserving the destination. [M40 validation](docs/TESTING-M40.md)
covers dismissal without provider requests and keyboard reopening.

Delayed clipboard failures preserve focus when users have moved to another
control, while keeping manual copying available. [M41 validation](docs/TESTING-M41.md)
covers all five shared copy controls and retries.

Wallet-list updates preserve the focused choice as the keyboard tab stop,
without changing the selected account. [M42 validation](docs/TESTING-M42.md)
covers late announcements and focus outside the list.

In wallet/account lists, press a name’s initial to move focus; repeat it to
cycle through matches. Enter or Space still selects. [M43 validation](docs/TESTING-M43.md)
covers initial-letter navigation and shortcut compatibility.

Wallet lists leave modified navigation shortcuts and input-method composition
to the browser. [M44 validation](docs/TESTING-M44.md) covers this alongside
normal wallet navigation.

Escape used during input-method composition keeps settings, wallet choosers
and transaction reviews open. [M45 validation](docs/TESTING-M45.md) covers
composition events and ordinary Escape behavior.

See the [documentation index](docs/README.md) and [design system](docs/DESIGN.md) for colour roles and contrast checks.
See [UX blend](docs/UX-BLEND.md) for the legacy/current UI comparison,
presentation changes and validation checklist.
See [the TDD review](docs/TDD-REVIEW.md) for current findings, coverage and
validation limits.
See [review and release 394 integration](docs/UX-REVIEW.md) for connection
fixes and historical review notes. [Hyperbridge testing](docs/TESTING-BRIDGE.md)
describes the implemented flow, deployment requirements and validation limits.

```
src/config/   networks, limits, flags, contract allowlist, validation, CSP
src/core/     import-free pure TypeScript, 100% unit tested
src/chain/    thin polkadot.js adapters (client with failover, reads, quotes, cross-check, swap and pool builders, submit, verify by hash, the ChainSession the Swap and Pool screens use)
src/copy/     every user-facing string and the banned-words list
src/wallets/  injected-extension connection (window.injectedWeb3, no wallet library) and the wallet session (port of the explorer's)
src/features/ screens: Swap (controller + form, review sheet, tracker), Pool (controller, card, add and withdraw, review, tracker), Activity, Status, Help
src/ui/       app services (connection with retry, wallet, Activity store, status gate), the shared tracker and dialog keys, styles
scripts/guards/  release guards (bash 3.2; the Node helpers beside them are type-checked)
scripts/release/ the release, status-signing and deploy scripts (type-checked with the rest: `npm run typecheck` covers `scripts/`, DECISIONS 251)
scripts/spikes/  read-only scripts to run against the live testnet
test/         unit, adapter, screen (Testing Library + happy-dom) and guard tests; test/fixtures/ holds the recorded runtime metadata (393 and 394) and the live 394 bridge storage
```

`src/core` may import only `src/core` and must not touch browser or network
globals; a guard enforces it.

## Guards

Each guard is proved failing on a deliberately broken tree, with a readable
message, in `test/guards/guards.test.ts`, then run on the real tree by
`npm run guards`.

| Guard | Fails when |
|---|---|
| `keyed-url` | a URL in source or `dist/` carries an API key or token, or names a dead RPC vendor |
| `config-literals` | an asset or token id, chain id, `0x` + 40 hex address or decimals value is written outside `src/config`, the tests (`test/`, `e2e/`) and the docs (mainnet will have different ones) |
| `banned-words` | user copy uses a word from the PRD glossary's banned list, or a component carries its own text |
| `dashes` | an en or em dash appears in any of this repo's files |
| `core-purity` | `src/core` imports anything outside `src/core` or touches `window`, `document`, `fetch`, `localStorage` and similar |
| `lockfile-audit` | a dependency is not an exact version, a locked package is not from the npm registry with sha512, or a loose spec in the tree is not pinned by an override |
| `mainnet-nulls` | a mainnet release (`RELEASE_NETWORK=polkadex`) is attempted while a required mainnet value is null |
| `sdk-confinement` | the Hyperbridge SDK appears outside its future worker file, in `package.json`, or in a built chunk |
| `csp-present` | the built `index.html` lacks the strict meta CSP or loads an inline or third-party script or stylesheet (a `rel="canonical"` link loads nothing and is allowed) |
| `release-files` | `dist/_headers`, `release-manifest.json` or the SBOM (`sbom.cdx.json`, hashed in the manifest) is missing, stale or wrong |
| `no-test-signer` | a test signer marker or a well-known dev key is in `src/` or `dist/` |
| `no-dev-bypass` | the development-only status bypass marker is in `dist/`, or the status gate is missing from `dist/` |
| `bundle-budget` | the first load exceeds the budget, raw or gzip (measured + 10%, `scripts/guards/bundle-budget.conf`; how to re-measure is in that file) |
| `tracked-paths` | the git index holds a path named `node_modules`, or a symlink that points outside the repository (a worktree once committed one, which `.gitignore`'s `node_modules/` does not match) |
| `swap-first-load` | a chunk in the Swap first load (the entry graph of `dist/index.html`: scripts, modulepreloads and static imports) holds Ethereum wallet or bridge code (EIP-6963, `eth_*` calls, a viem-style library); also fails if the marker list is stale and no chunk holds the code (FR-W2) |
| `no-secrets` | a deploy token, private key or other secret pattern is in the source tree or in `dist/` (two marked exceptions are listed in DECISIONS 240) |
| `actions-pinned` | a workflow `uses:` is not pinned by commit SHA. Enforced with `ACTIONS_PINNED_MODE="fail"`; use `scripts/release/pin-actions.sh` when reviewing action upgrades. |

## Scripts to run against the testnet (on a machine that can reach it)

```
npm ci --ignore-scripts
node scripts/spikes/fetch-metadata-393.mjs
npm test
node --experimental-strip-types scripts/spikes/live-quote-check.mjs
node --experimental-strip-types scripts/spikes/swap-dry-run.mjs esYOURADDRESS
node --experimental-strip-types scripts/spikes/pool-dry-run.mjs esYOURADDRESS
```

The metadata script saves `test/fixtures/metadata-<observed runtime version>.json`
(its historical filename does not pin the runtime to 393) and prints the pallets
present (including the Hyperbridge family), the error lists and a live quote.
The committed 394 file is the capture of block 149531 (issue #101): add
`--out <dir>` to read the live chain without replacing it, or `--at-block 149531`
to write it again.
The second compares the runtime API quote with this app's own recompute from
the pool reserves at one block. The third builds, for an address and without
any key, the exact swap the app would build (10 PDEX to tUSDT by default;
`--usdt 5` for the other direction, `--protection 100` for 1%): quote and
consistency, cross-check, minimum received, call data, the network fee from
paymentInfo, balances, the app's pre-flight verdict, and a dry run when the
node offers one. The fourth does the same for the pool: one pool read at a
block (reserves, total pool shares, the address's shares), a deposit (1 tUSDT
by default, `--pdex 5` for the other side) and a withdrawal (25% by default,
`--percent` or `--shares`), each with its arguments, expected and least
amounts, call data, paymentInfo fee and the app's pre-flight verdict. All
four are read-only: nothing is approved or sent.

## Contributions

The [Polkapool Backlog](https://github.com/orgs/Polkadex-Substrate/projects/50/views/3) tracks delivery.
Record acceptance criteria, dependencies and handoffs on the linked issues.

[Decision #247](https://github.com/Polkadex-Substrate/polkapool/issues/247)
authorizes the Polkapool workstream to push tested branches, open pull requests
and merge them in this repository. Follow the
[review process](docs/cto/DEVELOPMENT-PROCESS.md#4-review-matched-to-risk)
and [main branch rules](https://github.com/Polkadex-Substrate/polkapool/rules/26564134).
Resolve review conversations and confirm `ci-ok` passed on the current head
before merging. Releases and deployments require separate authorization.

## Release pipeline

The release path is written down step by step in `docs/RELEASE.md`: the
reproducible build (`npm run release:build`, `bash scripts/release/repro-check.sh`),
the Cloudflare Worker deploy, the signed status file (two of three keys; the
Worker serves it from KV), the live checks, tagging, rollback and the IPFS
backup. Content-addressed hosting with DNSLink is the later step it marks as
such. Deviations from the design document are recorded in `docs/DECISIONS.md`, with the full history in `docs/archive/`.

## Licence

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The Inter
font files keep their own SIL Open Font License, which sits next to them.

The licence covers the code and the docs. It does not grant any right to the
names Polkadex or Polkapool, or to their logos (section 6 of the licence): a
copy of this app must not present itself as the Polkadex app or as Polkapool.
