# M53: Pool activity filters

Branch: `feat/m53-pool-activity-filters`, based on main `9ed536c` after
[PR #56](https://github.com/Polkadex-Substrate/polkapool/pull/56) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

Activity type now offers Pool deposits and Pool withdrawals, alongside the
existing combined Pool changes option. Each selects the corresponding saved
operation and combines with literal network, asset, address and reference
search. Account scoping, ordering, Clear filters, automatic tracking and
complete backups remain unchanged. These filters do not initiate transactions.

Five acceptance checks failed before implementation: two pure operation-filter
cases, the option-list expectation and two UI selection/search scenarios.
All 33 focused filter/UI tests pass. The new tests check exclusion of swaps,
bridge moves and the opposite pool operation, preserve the combined pool view,
combine search terms and verify that filtering does not mutate saved records.

A new mobile browser case seeds one swap, one deposit, one withdrawal and one
move. It checks each pool filter, combined network/reference search, a complete
export while filtered, the combined pool view, accessibility and page width.
The earlier Activity browser cases remain enabled. No real wallet or funds are
used; their fixtures run against a local fake chain.

## Validation

`npm run check` passed under Node 22: 3,517 tests in 179 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,458 statements, 6,900 branches, 1,538 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,142 bytes (150,721 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. All three Activity browser cases were
attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the new mobile/export case still requires CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m53-pool-activity-filters
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityFilters.spec.ts
```
