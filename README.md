# Polkadex Swap

A static web app for swapping PDEX and USDT on the Polkadex chain's built-in
pool (pallet-asset-conversion), from the user's own wallet. No server of ours
holds funds or sits between the wallet and the chain. Later milestones add the
pool screens and moving USDT between Ethereum and Polkadex.

**Status: testnet only, milestone M1 (foundation).** The screens are
placeholders. What exists is the tested core: amount maths, the pool formula
reproduced to the base unit against two real testnet swaps, SCALE encodings,
the transaction lifecycle, error copy, quote integrity rules, the status-file
kill switch logic, the chain adapters (with fakes), and the release guards.
Mainnet values are deliberately empty (`null`); the app refuses to run new
operations on mainnet until they are filled from governance output.

## Run it

Node 22 (22.6 or newer), npm 10.

```
npm ci --ignore-scripts
npm run dev
```

Open the printed address. The build targets testnet unless `NETWORK=polkadex`.

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Production build to `dist/` plus `dist/version.json` |
| `npm test` | All unit, adapter and guard self-tests (Vitest) |
| `npm run test:coverage` | The same, enforcing 100% coverage of `src/core` |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm run guards` | Every guard on the real tree; needs `npm run build` first |
| `npm run check` | typecheck, tests with coverage, build, guards |

Reproducible build: `bash scripts/release/repro-check.sh` builds twice and
compares every output file byte for byte.

## Layout

```
src/config/   networks, limits, flags, contract allowlist, validation, CSP
src/core/     import-free pure TypeScript, 100% unit tested
src/chain/    thin polkadot.js adapters (client with failover, reads, quotes, swap builder, submit)
src/copy/     every user-facing string and the banned-words list
src/wallets/  wallet session (port of the explorer's)
src/features/ screens (placeholders in M1)
scripts/guards/  release guards (bash 3.2)
scripts/spikes/  read-only scripts to run against the live testnet
test/         unit, adapter and guard tests; test/fixtures/metadata-393.json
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
| `csp-present` | the built `index.html` lacks the strict meta CSP or loads an inline or third-party script |
| `no-test-signer` | a test signer marker or a well-known dev key is in `src/` or `dist/` |
| `no-dev-bypass` | the development-only status bypass marker is in `dist/`, or the status gate is missing from `dist/` |
| `bundle-budget` | the first load exceeds the budget (the budget is set by spike S1; until then it prints the sizes) |

## Spikes to run against the testnet (on a machine that can reach it)

```
npm ci --ignore-scripts
node scripts/spikes/fetch-metadata-393.mjs
npm test
node --experimental-strip-types scripts/spikes/live-quote-check.mjs
```

The first saves `test/fixtures/metadata-393.json` and prints the pallets
present (including the Hyperbridge family), the error lists and a live quote.
The second compares the runtime API quote with this app's own recompute from
the pool reserves at one block. Both are read-only.

## Release pipeline

Coming in M7: content-addressed release (CAR file), pinning, two-person CID
check, DNSLink switch, signed release notes, and the signed status file.
Deviations from the design document are recorded in `docs/DECISIONS.md`.

## Licence

TODO: Licence: to be chosen before the repo is public.

Not chosen yet; `package.json` says UNLICENSED until then.
