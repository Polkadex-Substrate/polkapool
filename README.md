# Polkapool

A static web app for swapping PDEX and USDT on the Polkadex chain's built-in
pool (pallet-asset-conversion), and for adding to and withdrawing from that
pool, from the user's own wallet. No server of ours holds funds or sits
between the wallet and the chain. Later milestones add moving USDT between
Ethereum and Polkadex through Hyperbridge's HyperFungibleToken pallet,
ISMP messages and a relayer, targeting the Polkadex node 394 release.

**Status: testnet only, milestone M3 (Pool).** Brand Polkadex; the public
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
says how much can leave before the wallet opens. The full wallet picker (M4)
and moving USDT to and from Ethereum (M5, M6) come later.
Mainnet values are deliberately empty (`null`); the app refuses to run new
operations on mainnet until they are filled from governance output.

New swaps and deposits also need the signed service status file, whose
testnet keys are issued in M7. Until then a production build keeps them off
by design (withdrawing from the pool never waits for it); `npm run dev`
(development mode, testnet only) lets them through. See `docs/TESTING-M2.md`
and `docs/TESTING-M3.md` for the manual test checklists.

## Run it

Node 22 (22.6 or newer), npm 10.

```
npm ci --ignore-scripts
cp -n .env.example .env.local
npm run diagnose
npm run dev
```

Open the printed address. The build targets testnet unless `NETWORK=polkadex`.

The public testnet RPC is `wss://polkadex-testnet.polkadex.ee`.
Set `VITE_POLKADEX_RPC_URL` in `.env.local` to override it. Restart the dev
server after edits; production builds need rebuilding. This value is bundled
into the app and its Content Security Policy, so use a public `wss://` URL
without credentials or API keys. The endpoint must serve the configured
testnet genesis; the override does not change chain identity or asset IDs.
The override is for testnet only: a build prints the override it uses, and a
mainnet build (`NETWORK=polkadex`) with it set fails instead of honouring it.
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
| `npm run build` | Production build to `dist/` plus `dist/version.json` |
| `npm test` | All unit, adapter and guard self-tests (Vitest) |
| `npm run test:coverage` | The same, enforcing 100% coverage of `src/core` |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run guards` | Every guard on the real tree; needs `npm run build` first |
| `npm run check` | typecheck, tests with coverage, build, guards |

Reproducible build: `bash scripts/release/repro-check.sh` builds twice and
compares every output file byte for byte.

## Layout

See [UX blend](docs/UX-BLEND.md) for the legacy/current UI comparison,
presentation changes and validation checklist.
See [review and release 394 integration](docs/UX-REVIEW.md) for connection
fixes, validation limits and the remaining Hyperbridge work.

```
src/config/   networks, limits, flags, contract allowlist, validation, CSP
src/core/     import-free pure TypeScript, 100% unit tested
src/chain/    thin polkadot.js adapters (client with failover, reads, quotes, cross-check, swap and pool builders, submit, verify by hash, the ChainSession the Swap and Pool screens use)
src/copy/     every user-facing string and the banned-words list
src/wallets/  injected-extension connection (window.injectedWeb3, no wallet library) and the wallet session (port of the explorer's)
src/features/ screens: Swap (controller + form, review sheet, tracker), Pool (controller, card, add and withdraw, review, tracker), Activity, Status, Help
src/ui/       app services (connection with retry, wallet, Activity store, status gate), the shared tracker and dialog keys, styles
scripts/guards/  release guards (bash 3.2)
scripts/spikes/  read-only scripts to run against the live testnet
test/         unit, adapter, screen (Testing Library + happy-dom) and guard tests; test/fixtures/metadata-393.json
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
| `banned-words` | user copy uses a word from the PRD glossary's banned list, or a component carries its own text |
| `dashes` | an en or em dash appears in any of this repo's files |
| `core-purity` | `src/core` imports anything outside `src/core` or touches `window`, `document`, `fetch`, `localStorage` and similar |
| `lockfile-audit` | a dependency is not an exact version, a locked package is not from the npm registry with sha512, or a loose spec in the tree is not pinned by an override |
| `mainnet-nulls` | a mainnet release (`RELEASE_NETWORK=polkadex`) is attempted while a required mainnet value is null |
| `sdk-confinement` | the Hyperbridge SDK appears outside its future worker file, in `package.json`, or in a built chunk |
| `csp-present` | the built `index.html` lacks the strict meta CSP or loads an inline or third-party script or stylesheet (a `rel="canonical"` link loads nothing and is allowed) |
| `no-test-signer` | a test signer marker or a well-known dev key is in `src/` or `dist/` |
| `no-dev-bypass` | the development-only status bypass marker is in `dist/`, or the status gate is missing from `dist/` |
| `bundle-budget` | the first load exceeds the budget (the budget is set by spike S1; until then it prints the sizes) |

## Scripts to run against the testnet (on a machine that can reach it)

```
npm ci --ignore-scripts
node scripts/spikes/fetch-metadata-393.mjs
npm test
node --experimental-strip-types scripts/spikes/live-quote-check.mjs
node --experimental-strip-types scripts/spikes/swap-dry-run.mjs esYOURADDRESS
node --experimental-strip-types scripts/spikes/pool-dry-run.mjs esYOURADDRESS
```

The first saves `test/fixtures/metadata-393.json` and prints the pallets
present (including the Hyperbridge family), the error lists and a live quote.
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

## Release pipeline

Coming in M7: content-addressed release (CAR file), pinning, two-person CID
check, DNSLink switch, signed release notes, and the signed status file.
Deviations from the design document are recorded in `docs/DECISIONS.md`.

## Licence

TODO: Licence: to be chosen before the repo is public.

Not chosen yet; `package.json` says UNLICENSED until then.
