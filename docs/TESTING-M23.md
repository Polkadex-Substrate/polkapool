# M23: feedback when checking a saved network move

Branch: `feat/m23-bridge-rechecks`, based on main `8b23f19` after
[PR #26](https://github.com/Polkadex-Substrate/polkapool/pull/26) merged.
Both CI jobs passed, including M22's browser scenarios.

## Behavior and review

Check again on a network move now shows Checking while the read is running,
disables duplicate clicks, and announces its outcome in a named polite status.
This works in both the move screen and Activity. A completed read distinguishes
a still-pending transfer from a verified final result. A verified failed
transaction is a completed check; an RPC failure is a failed check and preserves
the previous transfer status. Neither outcome authorizes sending again.

The controller explicitly reports when another check is running. The UI asks
the user to try again shortly instead of pretending the requested record was
checked. Checks are not queued. The existing automatic tracking schedule is
retained. Manually checking an older transfer still verifies its sending
reference and never replaces the active transfer. A missing sending reference
disables Check again with an explanation; the existing recovery field remains
available for unknown submissions.

Feedback belongs to the displayed record, network, reference and controller.
Changing those, filtering the row away, disconnecting, leaving the page or
reloading clears it. Late results cannot update a replacement row or controller.
Review found that stopping and restarting the same controller could previously
accept an old response; a lifetime counter now rejects both stale success and
failure responses. Already-running RPC reads are not cancelled, and account
changes do not stop legitimate background tracking of stored transfers.

No transaction, approval, self-delivery or refund is submitted by a check.
Persisted records and backups contain transfer data, not check feedback.
Imported or reloaded completion claims still require source verification.
Local swap and pool recheck controls are outside this sprint.

## Test-first evidence

Twenty-three acceptance tests failed for missing feedback and return outcomes
before implementation, then passed. They cover outgoing and incoming reads,
token approvals, pending and final results, transport errors, duplicate clicks,
busy checks, missing references, stopped controllers, record changes and
account disconnection while a check is in flight.

Review added two failing regressions for a controller stopped and restarted
while a request was pending, followed by the lifetime fix. Two further failing
regressions caught UI feedback surviving controller replacement; feedback now
resets and ignores the old promise. All four passed after their respective fixes.

Two additional passing characterization tests exercise Activity during a real
background read and a filter change, and preserve a previously verified delivery
when a later manual read fails. These were not additional red phases.

Two browser scenarios cover keyboard rechecking with a held RPC response,
checking and pending feedback, 320 px layout with axe, reference recovery and
reload. They use controlled chain responses and assert zero signing/submission.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m23-bridge-rechecks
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
npm test -- test/ui/bridgeRecheckController.test.ts test/ui/bridgeRecheckView.test.tsx
npm run test:e2e -- e2e/bridgeRechecks.spec.ts
```

In Activity, use Check again on a saved network move. While checking, the action
should be disabled. A read with no final result must leave the move pending;
a network error must preserve the previous status and offer retry. A busy
check must explain that another network check is in progress. Reload and
confirm that references remain while the temporary feedback clears. For an
unknown move, recover its existing sending reference before checking it.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 3,101 tests across 149 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,266), branches (6,728), functions (1,485) and lines (5,194). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. The focused controller and DOM suites pass all 29 tests.

First-load JS and CSS remain within budget at 493,796 bytes raw and 149,324
gzip. Two production builds were byte-identical across 41 files, including
the release manifest; the Worker digest check passed.

The browser suite lists 60 scenarios in twelve files. Both new scenarios were
attempted, but macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. They
remain enabled for CI or another machine. Listing tests does not execute them;
browser keyboard behavior, narrow layout and axe assertions remain unverified
locally. M22's browser assertions passed in PR #26 CI.

No dependency versions, coverage exclusions or ignore hints were added. No
live testnet transfer or relayer delivery was performed. Pending feedback
describes the read result; it is not a guarantee of eventual delivery.
