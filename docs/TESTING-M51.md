# M51: Bridge source explorer links

Branch: `feat/m51-bridge-source-explorers`, based on main `48c919f` after
[PR #54](https://github.com/Polkadex-Substrate/polkapool/pull/54) merged.
The PR API returned no checks; its merge CI was running when work began and
later reported cancelled. That run is not a passing baseline validation.

## Behavior and TDD

Incoming bridge transaction links now name the explorer from bridge config,
instead of always saying Sepolia. Outbound bridge records can now link to the
Polkadex source transaction using the network's configured `extrinsicUrl`
template. Links open separately with `noopener noreferrer` and require a
well-formed 32-byte hex transaction hash. Missing hashes, malformed hashes,
missing bridge configuration and absent outbound templates produce no link.

The shipped Polkadex transaction templates remain null: no unverified explorer
route has been enabled. Incoming testnet links now say "View on Sepolia
Etherscan". The app's existing general explorer navigation remains available.

Three tests failed before implementation: two configured incoming names and
an outbound source link. Five passing characterizations cover absent/invalid
references and missing configuration. All 31 tests in the three focused
explorer/details/reference files pass. They check the exact URL, accessible
name, new-tab protections and absence of recovery or poll side effects.

The existing incoming/outgoing mobile browser cases now assert the configured
source label/URL or absence of an unconfigured outbound link. No external
explorer is opened by those tests. Signing, bridge tracking and storage formats
are unchanged. No live transaction was sent.

## Validation

`npm run check` passed under Node 22: 3,504 tests in 179 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,458 statements, 6,899 branches, 1,538 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. The final browser additions
also passed a subsequent type check. Dependencies, coverage exclusions and
thresholds are unchanged.

First-load JavaScript and CSS total 500,047 bytes (150,711 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. Both selected mobile browser cases
were attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the expanded cases still require CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m51-bridge-source-explorers
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/bridgeAddressCopy.spec.ts
```
