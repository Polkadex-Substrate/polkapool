# M21: copy transaction references and recover from clipboard failures

Branch: `feat/m21-reference-copy`, based on main `99a8d72` after
[PR #24](https://github.com/Polkadex-Substrate/polkapool/pull/24) merged.
Both CI jobs on that PR passed, including M20's Activity browser scenarios.

## Behavior and review

Bridge progress and Activity previously displayed sending and delivery
references without copy actions. The swap and pool tracker had a Copy button
only when an explorer link was unavailable. Clipboard failures produced no
guidance, repeated clicks could overlap, and feedback survived changes to the
displayed transaction.

A shared reference control now copies the exact full value. Its accessible
name identifies the reference, and a separate named status announces progress
and completion. The button waits for the clipboard promise and disables repeat
clicks while pending. It does not recheck, recover or submit a transaction.
Swap and pool trackers retain copying alongside configured explorer links.
Sending and delivery references have independent controls on each bridge
record; unknown references have no copy action.

If clipboard access is missing, throws or is denied, the control shows a
labeled read-only field containing the full reference, focuses it and selects
the value for manual copying. A retry remains available. Feedback belongs to
the record, network and reference; replacing or removing that identity clears
it. Cleanup invalidates late clipboard results after navigation, account
disconnect or a different record, so they cannot focus or announce an old
reference. This does not cancel a write already handed to the browser.

Copying does not establish delivery, expiry or a refund. Existing explorer
links, hash recovery and chain verification remain in place. A reloaded
bridge record still requires source verification before its delivery
reference is shown.

## Test-first evidence

Seventeen acceptance tests failed before implementation and passed afterward.
They cover named keyboard actions, exact values, pending/repeated clicks,
missing and denied clipboard access, manual selection, retry, changing hashes
and records, independent sending and delivery references, and copying beside
an explorer link. The fixture's explorer label was corrected to match the
existing UI before implementation; both red runs still had all 17 failures.

Review exposed one more bug: two synchronous clipboard failures could leave
the fallback in the same state, so retry did not restore its full selection.
Two new regressions failed before the fix. Each copy attempt now has distinct
state, allowing the selection effect to run again on repeated immediate
failures. The focused suites pass all 25 cases after this second red/green cycle.

Additional characterization tests check unmount, loss of a hash, unknown
references and wallet disconnect during pending copies. Reconnecting in that
fixture explicitly selects the account because a prior Disconnect prevents
automatic selection. Those cases supplement the acceptance cycle; they are
not additional red phases. Existing screen tests now use the more descriptive
accessible name for the Copy button.

The original browser scenarios exercised Activity at 320 px with keyboard copying to the
real clipboard, manual selection after denied access, accessible names, axe,
reference persistence after reload and reset of copy feedback. Both use saved
records and a fake network, with no signing or submission.

## Run locally

On main, the #225 checks compare both Move references in Activity
at 320 and 1280 px with normal and doubled text.

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch main
git pull --ff-only
node --version
npm --version
npm ci --ignore-scripts
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/referenceCopy.test.tsx test/ui/bridgeReferenceCopy.test.tsx test/ui/transactionViews.test.tsx
npm run test:e2e -- e2e/referenceCopy.spec.ts
```

Open an existing move in Activity. Use Copy beside "Reference from the wallet
you used". Paste into a text editor and compare the entire sending hash.
When "Reference to check if the funds arrived" appears, copy that delivery
reference separately. Its presence alone does not prove arrival. If the browser denies
clipboard access, use its normal Copy action on the selected field. Reload
and confirm the sending reference remains while copy feedback resets. Use the
automated tests for rejection and pending requests without sending funds.

## Validation and limits

Final `npm run check` on Node 22.23.0 passed 3,023 tests across 145 files,
with two existing fixture-dependent skips. Coverage is 100% for statements
(7,220), branches (6,685), functions (1,469) and lines (5,164). Type checking,
the production build and all 15 release guards passed. Socket suites stayed
enabled. First-load JS and CSS remain within budget at 492,415 bytes raw and
148,941 gzip. Two production builds were byte-identical across 41 files,
including the release manifest; the Worker digest check passed.

The browser suite lists 56 scenarios in ten files. Both new scenarios were
attempted, but macOS denied `bootstrap_check_in` for Chromium's
MachPortRendezvousServer (permission denied 1100) before page startup.
They remain enabled for CI or another machine. Listing tests does not run
their assertions; real clipboard behavior, narrow layout and axe results are
not established by the passing DOM tests.

No dependency versions, coverage exclusions or ignore hints were added. The
tests use fake wallets and controlled responses. This sprint does not
establish live relayer delivery, refund recovery or support for any new wallet.
