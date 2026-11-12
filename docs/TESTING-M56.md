# M56: Activity order

Branch: `feat/m56-activity-order`, based on main `3d6b957` after
[PR #59](https://github.com/Polkadex-Substrate/polkapool/pull/59) merged.
Both baseline check and browser jobs passed, including the corrected reload
status-fixture expectations.

## Behavior and TDD

Activity offers Newest first and Oldest first. Sorting applies within the
existing local-operation and network-move sections after type, status and
search filtering; it does not combine them into a single timeline. Newest
first retains the existing source ordering. Oldest first sorts a filtered
copy by creation time and preserves the order of equal-time records.

Clear filters restores newest-first ordering alongside the other defaults.
Account changes and reloads retain fresh-view behavior. Stored history,
automatic tracking and complete backup contents are unchanged.

Three acceptance tests failed before implementation: local ordering, move
ordering and the UI sort/reset scenario. All 50 focused filter/UI tests pass.
They cover equal timestamps, combination with search, frozen input arrays,
unchanged stored history and restoring the original newest-first view.

The existing mobile browser case now checks the order of older/newer imported
moves, export while sorted and filtered, the updated keyboard order, Clear
filters and reload defaults. The shared fixture/readers regression from M55
remains enabled, so persisted bridge outcomes are not mistaken for verified
completed transactions. No real wallet or funds are used.

## Validation

`npm run check` passed under Node 22: 3,552 tests in 180 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,473 statements, 6,927 branches, 1,546 functions and 5,341 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,584 bytes (150,841 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. All four Activity browser cases were
attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the expanded cases still require CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m56-activity-order
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityFilters.spec.ts
```
