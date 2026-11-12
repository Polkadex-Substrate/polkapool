# M52: Activity search by network

Branch: `feat/m52-activity-network-search`, based on main `99575c0` after
[PR #55](https://github.com/Polkadex-Substrate/polkapool/pull/55) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

Activity search includes the configured local network label and identifier.
Bridge records additionally match the configured remote chain name, for both
incoming and outgoing moves. Users can combine these with existing terms,
for example `Sepolia USDT`. The placeholder advertises network search.
No remote name is invented when bridge configuration is absent.

Search remains case-insensitive, literal and partial, with every whitespace-
separated term required on the same record. A token prefix that also matches
a network name can therefore return more records: `POLKA` matches Polkadex.
The existing asset-symbol test now states that overlap explicitly and also
checks a distinct token symbol that matches only the combined swap/move.

Six acceptance checks failed before implementation: four pure filter cases,
the placeholder expectation and the account-scoped UI scenario. All 29 focused
filter/UI tests pass. They cover incoming/outgoing network names, configured
labels and IDs, missing bridge config, combined terms, activity types and
exclusion of other accounts. Existing export and no-extra-network-read checks
remain enabled. Search changes neither saved history nor backup contents.

The mobile browser case adds a combined remote-network/asset query and a local
network query before its existing keyboard, export and reload checks. Network
names come from current config, matching the names used in transfer history;
this is not a query of remote explorer history or other networks' wallets.

## Validation

`npm run check` passed under Node 22: 3,510 tests in 179 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,458 statements, 6,901 branches, 1,538 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,056 bytes (150,710 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. Both selected Activity browser cases
were attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the expanded cases still require CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m52-activity-network-search
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityFilters.spec.ts
```
