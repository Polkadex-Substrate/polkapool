# M22: search and filter saved Activity

Branch: `feat/m22-activity-filters`, based on main `04fcc1c` after
[PR #25](https://github.com/Polkadex-Substrate/polkapool/pull/25) merged.
Both CI jobs on that PR passed, including M21's clipboard browser scenarios.

## Behavior and review

Activity now has an Activity type selector and a Search activity field for
accounts with loaded history. Users can show all activity, swaps, pool changes
or network moves. Search matches asset symbols, saved addresses, record IDs,
support codes and transaction references. It accepts partial text, ignores
case, and requires every whitespace-separated term to match the same record.
Characters are literal text, never regular expressions. Combined sales match
both assets, and approved spending permissions remain in network moves.

Filtering happens after account selection. Counts and results contain only
that account's loaded records; another account's matching reference cannot
appear. Changing account or network, disconnecting, leaving Activity or
reloading resets the controls. Clear filters restores the whole account view.
Filters are not stored, and neither search nor type changes initiate network
checks, submit transactions or change history order.

The results count states how many items are shown. No matching activity is
distinct from No activity yet. Existing loading, failure and unreadable-row
notices remain visible. If history is incomplete, an empty filtered result
explains that only currently available activity was searched. The ordinary
empty-account rules from M20 still apply.

Imports and verified tracking updates immediately participate in the active
filter. Delayed bridge history can fill a result without resetting the query.
Export still creates the complete browser backup for the network, including
records outside the visible filter and accounts other than the selected one.
Filtering does not change backup or source-verification semantics.

## Test-first evidence

Nineteen acceptance tests failed before implementation and passed afterward.
They cover named controls, account-only counts, each type, asset/address/hash
searches, literal characters, multiple terms, clearing, incomplete history,
new delivery references, import, complete exports, account changes and the
absence of transaction or storage writes from filtering.

Four additional passing characterization tests cover records without hashes,
incoming approvals, combined-sale assets, configured token symbols, literal
matching and preservation of input order. A fifth characterization covers
delayed history loading while a filter remains active. These supplement the
observed acceptance red/green cycle; they are not additional red phases.

Two browser scenarios cover keyboard controls at 320 px with axe, filtering,
importing a matching record, exporting with no visible matches, reload, and
history arriving after a deferred controller download. They use saved records
and controlled network responses, with no signing or transaction submission.

## Run locally

Use Node 22 (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m22-activity-filters
git pull --ff-only
node --version
npm --version
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/activityFilters.test.tsx test/unit/activityFilter.test.ts test/ui/activityHistory.test.tsx
npm run test:e2e -- e2e/activityFilters.spec.ts
```

Open Activity with existing records. Select Network moves and paste part of
a sending reference, then Clear filters. Search for another account's reference
and confirm it stays hidden. Switch accounts and check that the controls reset.
Export while a search has no matches, then check that the backup still contains
the full history. Reload and confirm the records remain and filters reset.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 3,062 tests across 147 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,244), branches (6,710), functions (1,481) and lines (5,179). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. First-load JS and CSS remain within budget at 493,188 bytes raw and
149,168 gzip. Two production builds were byte-identical across 41 files,
including the release manifest; the Worker digest check passed.

The browser suite lists 58 scenarios in eleven files. Both new scenarios were
attempted, but macOS denied `bootstrap_check_in` for Chromium's
MachPortRendezvousServer (permission denied 1100) before page startup.
They remain enabled for CI or another machine. Listing tests does not run
their assertions; narrow layout, browser downloads and axe results are not
established by the passing DOM tests.

No dependency versions, coverage exclusions or ignore hints were added.
Search covers records available in this browser; it is not a chain-wide
explorer search and cannot find unavailable or unreadable history. Address
search is literal text matching, not address validation or an alternate-prefix
lookup. No live testnet transfer or relayer delivery was performed.
