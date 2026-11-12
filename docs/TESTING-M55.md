# M55: Activity status filter

Branch: `feat/m55-activity-status-filter`, based on main `5141e48` after
[PR #58](https://github.com/Polkadex-Substrate/polkapool/pull/58) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

Activity has a separate status selector that combines with type and search:

| Status | Local activity | Bridge activity |
| --- | --- | --- |
| Pending or uncertain | Built, signing, broadcast, in-block and unconfirmed | Unknown, source and delivery |
| Completed | Finalized | Delivered or approved |
| Stopped | Rejected, failed, invalid or dropped | Failed |

Inclusion alone and unknown outcomes never enter the completed view. A completed
approval is still labelled and filtered as an approval, not as a delivered
transfer. Clear filters resets all three controls; account changes and reloads
retain the existing fresh-view behavior. Filtering does not alter tracking,
transaction outcomes or complete backups.

Seven acceptance tests failed before implementation: three local-state matrices,
three bridge-state matrices and a UI combination/reset test. A subsequent
integration check verifies a confirmed delivery leaves the pending view while
the selected controls remain intact. The 47 focused filter/UI tests pass. Existing account isolation, export and
no-extra-submission checks remain enabled.

Browser cases now check status counts for pending/completed/stopped, complete
export while filtered, the updated keyboard order and status reset on reload.
These use local fake-chain fixtures and no real wallet or funds.

## Validation

`npm run check` passed under Node 22: 3,541 tests in 179 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,465 statements, 6,921 branches, 1,542 functions and 5,336 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,472 bytes (150,803 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. All four Activity browser cases were
attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
the expanded cases still require CI or unrestricted local execution.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## CI fixture correction

[CI job 131015712676](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43168438859/job/131015712676)
reported `Items shown: 3` where the browser scenario expected one pending row.
The fixture had persisted delivered/approved bridge states, but the production
history reader deliberately resets every hashed bridge record to `source`
until it is verified again. The correct reloaded distribution is three pending,
zero completed and one stopped local swap. Production filtering is unchanged.

The browser fixture and its expected counts now live in a shared test helper.
A new test sends those exact records through the production history readers,
account scoping and status filters. Pending and completed expectations failed
before correction; all four helper tests and all 51 focused tests now pass.
The browser scenario also explicitly checks the empty completed view before
exporting all four records. Browser confirmation requires CI because of the
local Chromium startup restriction described above.
The full post-fix `npm run check` passes: 3,545 tests in 180 files, two existing
skips, unchanged 100% coverage, type checking, build and all 15 release guards.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m55-activity-status-filter
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityFilters.spec.ts
```
