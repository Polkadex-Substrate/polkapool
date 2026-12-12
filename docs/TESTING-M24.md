# M24: reliable checks for swaps and pool activity

Branch: `feat/m24-activity-rechecks`, based on main `929e8af` after
[PR #27](https://github.com/Polkadex-Substrate/polkapool/pull/27) merged.
Both CI jobs passed, including M23's browser scenarios.

## Behavior and review

Check on the network now disables duplicate clicks while a swap or pool
record is being read. Each item has a named, polite status for checking and
the result. Automatic recovery and manual checks for the same saved record
and session share one request. Different records can still be checked
independently. A failed read preserves the saved status and allows retry.

The verifier applies a result only if the same record is still current and
the request has not been replaced. Removing a record or receiving a live
tracking update wins over an older network response. Since #209 an import
cannot replace an existing ID or transaction hash, so an in-flight read of
the original record can still finish. A stale check explains that the activity changed and asks for
another check. An older completion cannot clear a newer request's tracking.

Temporary feedback clears when the session or sending reference changes,
when the row is filtered away, on account disconnection, navigation or reload.
A late callback cannot label a replacement row. Reads already in progress
can still update their original saved record when it remains current, so
leaving Activity does not lose a valid result. Check feedback is not stored
or exported, and a check does not request a signature or submit a transaction.

Review also found two sources of misleading expiry claims. An empty scan
previously announced that nothing happened even when the transaction's saved
state was finalized or its included outcome was still unknown. Those states
now retain their status and explicitly say the check did not find the
transaction. Separately, the shared by-hash verifier now requires every block
in the saved sending window to be readable and finalized before reporting
conclusive absence. Missing blocks and an advancing best head cannot prove
expiry. The scan remains bounded to the existing mortality window plus two
block reads. A found transaction still uses its own events and finality.

## Test-first evidence

Fifteen acceptance tests failed before implementation and passed afterward.
They cover all three activity types, duplicate clicks, joining a recovery
read, removal, updates, imports, contradictory expiry messages, RPC failure
and retry, independent records, filtering, account disconnection and navigation.

Two additional failing regressions drove the shared scan fix: a missing block
after the window and a best head beyond the window while finality lagged.
Two passing scan characterizations cover an advancing-head boundary, a complete
finalized scan, and finding the transaction despite another missing block.
These passing cases were not additional red phases.

Twelve more passing characterizations cover reference changes during a failed
read, request sharing, independent stores, missing recovery inputs, stale
snapshots, replacing a session or record, completion order, conclusive expiry
and retry after a synchronous RPC exception. One existing screen test was
corrected to expect preserved finalized status after an empty scan instead
of the old, contradictory claim that nothing happened.

Two browser scenarios cover keyboard checking while automatic recovery is
pending, 320 px layout with axe, clearing feedback on reload, and a pool scan
with a missing block. Restoring that block and reloading permits a complete
finalized scan. Both scenarios assert zero signing and transaction submission.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m24-activity-rechecks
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
npm test -- test/ui/activityRechecks.test.tsx test/ui/activityRecheckRequests.test.ts test/chain/verifyAndSession.test.ts
npm run test:e2e -- e2e/activityRechecks.spec.ts
```

In Activity, check a saved swap or pool change. The button should stay disabled
until its read finishes. An error should leave the saved status intact and
allow retry. Filter the row away or disconnect while a check is pending, then
return: old feedback must not appear. Reload and verify that saved references
and verified results remain while temporary check feedback clears.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 3,136 tests across 151 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,306), branches (6,743), functions (1,492) and lines (5,218). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. The focused new request and UI suites pass all 27 tests.

First-load JS and CSS remain within budget at 494,026 bytes raw and 149,381
gzip. Two production builds were byte-identical across 41 files, including
the release manifest; the Worker digest check passed.

The browser suite lists 62 scenarios in thirteen files. Both new scenarios
were attempted, but macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. They
remain enabled for CI or another machine. Listing tests does not execute
their assertions; keyboard behavior, narrow layout and axe remain unverified
locally. M23's browser assertions passed in PR #27 CI.

No dependency versions, coverage exclusions or ignore hints were added. No
live testnet transaction was sent. A node that cannot provide all required
historical blocks may leave absence unconfirmed; the app does not infer a
failed transaction from that missing data. This remains a bounded scan by
the saved transaction reference, not a search of all chain history.
