# M54: Bridge activity filters

Branch: `feat/m54-bridge-activity-filters`, based on main `77c184c` after
[PR #57](https://github.com/Polkadex-Substrate/polkapool/pull/57) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

Activity type now offers Incoming transfers, Outgoing transfers and Token
approvals. Approvals are excluded from both transfer-specific filters, even
though their saved form has an incoming direction. Network moves remains the
combined view. These choices combine with existing literal search and retain
account scoping, ordering, tracking, Clear filters and complete backups.

Seven acceptance checks failed before implementation: three pure filter cases,
the option-list expectation and three account-scoped UI scenarios. All 39
focused filter/UI tests pass. Tests cover exclusion of approvals from transfers,
local-operation exclusion, combined network/ID search, other-account isolation,
restoring the combined view and leaving stored history unchanged.

A new mobile browser case seeds a swap, an incoming transfer, an outgoing
transfer and an approval. It checks the new filters, combined search and a
complete export while filtered to approvals, plus accessibility and page width.
The existing pool, export and delayed-load cases remain enabled. No real wallet
or funds are used; fixtures run against a local fake chain. No transaction
construction, approval, recovery or storage format changed.

## Validation

`npm run check` passed under Node 22: 3,527 tests in 179 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,459 statements, 6,905 branches, 1,538 functions and 5,331 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,274 bytes (150,750 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. All four Activity browser cases were
attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the new mobile/export case still requires CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m54-bridge-activity-filters
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityFilters.spec.ts
```
