# M19: retain each transfer's reviewed delivery window

Branch: `feat/m19-transfer-windows`, based on main `588eb39` after
[PR #22](https://github.com/Polkadex-Substrate/polkapool/pull/22) merged.
Both CI jobs on that PR passed, including M18's browser clipboard scenarios.

## Behavior and review

Previously, progress compared a saved transfer's age with the current build's
configured timeout. A new release could therefore lengthen or shorten the
window shown for an older transfer. The controller now saves the reviewed
duration before asking the wallet, for incoming moves, outgoing moves and
the combined sell. Token allowance approvals have no transfer window.

The saved duration survives account changes, uncertain wallet responses,
reloads and Activity backups. Progress shows "Time limit you reviewed" using
the recorded value rather than the current bridge configuration.
Old records without the field remain trackable and explicitly show Not saved
for this transfer. No current default is substituted. Malformed durations
are rejected, and the existing unreadable-record mechanism retains the raw
row. Historical durations are not restricted to today's configuration range,
but must be positive whole seconds that convert to milliseconds safely.

The elapsed message is guidance from the device clock and the time the user
started the request. That time precedes wallet approval and source inclusion;
it is not an on-chain expiry timestamp. The copy states that the clock cannot
confirm expiry or a refund. Tracking continues, later verified delivery is
accepted, and no timer authorizes a replacement transfer or refund. Backup
metadata remains advisory; stored delivery claims and commitments are still
discarded before source verification. Help distinguishes new settings from
older transfers. Automatic timeout proofs and refund submission remain outside
this change.

## Test-first evidence

Before implementation, focused tests reproduced the missing stored duration,
history parsing that dropped it, invalid duration metadata being accepted,
progress using today's setting, and missing legacy-record explanations.
The initial focused run reported 38 failures and 35 passes. After implementing
the record field, parsing and UI, all 73 focused tests passed. Test setup was
also corrected to explicitly poll after source submission and to give the
existing delayed-delivery fixture its intended 24-hour window.

Review added a passing characterization of imported allowance approvals:
even a claimed transfer window is cleared because the record represents a
token permission. The focused suite now passes 74 tests. Characterization
cases also preserve cancellation during final checks and verify continued
tracking after elapsed time; these are not separate red phases.

Two browser scenarios cover a saved one-hour window and a legacy unknown
window on Activity, through export and reload, at 320 px with axe. They check
that old stored completion claims remain unverified and no transaction is
signed or submitted. The normal browser suite lists 52 scenarios in eight
files.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m19-transfer-windows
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
npm test -- test/unit/bridgeWindows.test.ts test/ui/bridgeWindowPersistence.test.ts test/ui/bridgeWindowView.test.tsx test/ui/transactionViews.test.tsx test/ui/copyLimits.test.tsx
npm run test:e2e -- e2e/transferWindows.spec.ts
```

With an existing transfer in Activity, confirm that its window is shown or
explicitly unknown, then export and reload. Check that the value remains the
same. Check again must recheck the network; it must never send a replacement.
Allowance approvals must not show a delivery window. Use the automated tests
to simulate older configurations and elapsed time without sending funds.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 2,963 tests across 141 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,196), branches (6,632), functions (1,461) and lines (5,147). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. First-load JS and CSS remain within budget at 490,130 bytes raw and
148,344 gzip. Two production builds were byte-identical across 41 files,
including the release manifest; the Worker digest check passed.

No dependency versions, coverage exclusions or ignore hints were added. Tests
use fake wallets, recorded metadata and controlled responses; no live funds
are sent.

The local browser attempt stopped before page startup: macOS denied
`bootstrap_check_in` for Chromium's MachPortRendezvousServer (permission denied
1100). The two new browser assertions await CI or another machine. Browser
layout and actual downloads are not established by the DOM and controller
tests. This sprint does not establish live relayer delivery or refund recovery.
