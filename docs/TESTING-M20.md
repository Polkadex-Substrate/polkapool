# M20: account Activity and transfer summaries

Branch: `feat/m20-activity-history`, based on main `6f7abde` after
[PR #23](https://github.com/Polkadex-Substrate/polkapool/pull/23) merged.
Both CI jobs on that PR passed, including M19's browser scenarios.

## Behavior and review

Activity previously showed No activity yet whenever its swaps and pool list
was empty, even if saved bridge transfers were visible. It also made that
claim while bridge history was loading or could not be read. Activity now
waits for both history sources and storage reads before showing its empty
state. Unreadable records and failed preservation keep that state suppressed;
failed reads explain that the list may be incomplete.

The selected wallet scopes both history sections. The page filters incoming
transfers by recipient and outgoing transfers by sender, comparing SS58 public
keys. Changing or disconnecting the selected wallet immediately removes the
previous account's history even if the bridge controller has not yet received
the wallet notification. Equivalent SS58 prefixes retain the same history.

Moves across networks now has a heading and a list of transfer summaries:
asset, direction, network names, start time and exact reviewed amount. Spending
approvals have their own title and no transferred amount. Combined sales are
identified as a swap followed by a move. Incoming amounts use the saved EVM
precision, outgoing amounts the saved local precision. Reviewed amounts do
not claim receipt or completion; outcome verification remains unchanged.

Bridge history is newest first, with an ASCII ID tie break. Import updates
the displayed order without rewriting the controller's tracking or backup
order. Local operations have their own Swaps and pool changes section. The
standalone current-transfer screen keeps its existing Latest move title.

## Test-first evidence

Before implementation, 21 acceptance tests failed for the intended behavior:
false empty states, missing summaries and list semantics, unsorted history,
and old-account records surviving a wallet selection change. All 21 passed
after the implementation. An existing empty-state fixture has no bridge
adapter, so its expectation now reflects incomplete history; the new suite
separately tests the fully loaded empty account.
An existing progress fixture now supplies a complete saved transfer for the
history summary. A passing characterization checks equal-time sorting,
stable equal identities and immutable input; it is not an additional red phase.

Two browser scenarios cover bridge-only Activity at 320 px with axe, exact
amounts, newest-first order, other-account filtering, reload, and waiting for
the bridge controller chunk before declaring an account empty. They check
that stored completion claims stay unverified and nothing is signed or sent.
These supplement the observed DOM acceptance failures; browser assertions
have not been observed passing locally.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m20-activity-history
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
npm test -- test/ui/activityHistory.test.tsx test/ui/moveHistoryView.test.tsx test/unit/bridgeHistory.test.ts test/ui/transactionViews.test.tsx
npm run test:e2e -- e2e/activityHistory.spec.ts
```

With existing saved transfers, open Activity and confirm the selected account
appears above its history. Check transfer direction, asset, reviewed amount
and start time. Import a backup containing a newer move and check its position.
Switch accounts, disconnect, and reload. A bridge-only account must not show
No activity yet; a fully loaded account with neither kind of record should.
Use the automated fixtures to test unavailable storage and slow loading
without making a transaction.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 2,993 tests across 143 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,204), branches (6,674), functions (1,464) and lines (5,153). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. First-load JS and CSS remain within budget at 490,934 bytes raw and
148,589 gzip. Two production builds were byte-identical across 41 files,
including the release manifest; the Worker digest check passed.

The browser suite lists 54 scenarios in nine files. Both new scenarios were
attempted, but macOS denied `bootstrap_check_in` for Chromium's
MachPortRendezvousServer (permission denied 1100) before page startup.
Their browser assertions await CI or another machine. Listing tests does not
execute them, and DOM tests do not establish browser layout or axe results.

No dependency versions, coverage exclusions or ignore hints were added. Tests
use fake wallets, recorded metadata and controlled responses; no live funds
are sent. This sprint does not establish live relayer delivery or refund
recovery. Network labels use the active network configuration, and saved
start times come from the device clock, not chain inclusion timestamps.
