# M30: Reliable Activity detail copying

Follow-up: [M31 validation](TESTING-M31.md) records PR #34's later browser
failures and fixes for keyboard focus and manual-field descriptions. The
results below describe the original M30 validation.

Branch: `feat/m30-activity-details-copy`, based on main `7b6212d` after
[PR #33](https://github.com/Polkadex-Substrate/polkapool/pull/33) merged.
The merge run was cancelled. The subsequent
[PR #33 run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43102384559)
passed both jobs, including all 72 browser scenarios. This validates M29's
browser corrections; it does not run the new M30 scenarios.

## Behavior and review

Each local swap or pool record's Copy details button now announces progress
and disables repeated clicks while the clipboard request is pending. Copied
appears only after the request succeeds. Denied, unavailable or synchronously
throwing clipboard access offers the complete details in a selected, read-only
text area, with instructions associated with the field and button.

Changing any copied detail resets feedback. Removing a row through filtering,
navigation or an account change invalidates its unfinished request. Its late
success or failure cannot report on another record or steal focus. Restored
rows start fresh. Identical record refreshes preserve a current attempt.
Two rows can copy independently, with distinct status IDs and descriptions.
Retrying a still-unavailable clipboard selects all details again.

The copy control follows the other row actions, so keyboard order follows
the buttons before reaching the manual text area beneath them. The field wraps
long references and addresses. Feedback stays separate from network-check
results and is never written into history. The text retains the existing
complete account, reference, amount and support-detail format.

Transaction-reference copying and Activity details now share the clipboard
lifecycle hook. Each caller keys its control by the record and copied value;
unmount invalidates unfinished replies. Existing reference-copy behavior is
preserved by its regression suite. Copying neither signs nor submits a
transaction, verifies a saved result, or changes bridge recovery state.

## Test-first evidence

Nine Activity acceptance cases failed against unchanged M29 code for missing
progress/status, selected fallback and current-record feedback. All passed
after implementation. The reference-copy refactor followed that green run.

Review then found a keyboard-order issue: after the network-check button,
Tab skipped the copy controls because their DOM order differed from their
visual position. A new keyboard regression failed before moving Copy details
after the other actions and passed afterward.

Seven further passing characterizations cover late success and rejection
through filtering, removal, navigation, account switches and disconnects,
repeated immediate clipboard failure, unchanged record refreshes and saved
history contents. Initial JSON comparisons were corrected to compare data
rather than property order; these were test corrections, not product defects.
The Activity suite has 17 cases and passes alongside all 16 reference-copy
cases. Existing screen tests now inspect the accessible text area instead of
the former non-interactive preformatted fallback.

Two browser scenarios cover real keyboard clipboard writes, denied and missing
clipboard fallbacks, full text selection, keyboard order, 320 px layout, axe,
pending results after filtering, reload and unchanged persisted records.
They assert no signatures, submissions, page/console errors, CSP violations or
unexpected network requests. No production test hooks were introduced.

## Run locally

Use Node 22 (`>=22.12.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m30-activity-details-copy
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityDetailsCopy.spec.ts
npm run dev
```

Focused component checks:

```sh
npm test -- test/ui/activityDetailsCopy.test.tsx test/ui/referenceCopy.test.tsx
```

Open Activity with a saved swap or pool change and use Copy details. Check the
full text in a text editor. With clipboard access denied, the manual field
should be focused and fully selected. Tab through the row's buttons and field.
Use the automated fixtures for repeatable pending requests and account changes;
they require no live funds or wallet signature.

## Validation and limits

The final full check passed 3,302 tests across 164 files with two existing
fixture-dependent skips. Coverage is 100% for statements (7,394), branches
(6,827), functions (1,521) and lines (5,277). Type checking, the production
build and all 15 guards passed; socket suites remained enabled.

First-load JS and CSS are 497,239 bytes raw and 150,040 gzip, within the
unchanged budgets of 534,765 and 162,050 bytes. Two production builds were
byte-identical across 41 files, including the release manifest; the Worker
source digest check passed. The browser suite lists 74 cases across 19 files.

Both new browser scenarios were attempted locally. macOS denied Chromium's
`bootstrap_check_in` for MachPortRendezvousServer (permission denied 1100)
before page startup, so none of their browser assertions executed. Listing
and type checking are not browser passes. M30 still requires hosted Chromium
or a permitted machine; the preceding 72-case CI pass validates M29 only.
No live testnet transfer or relayer delivery was performed. Dependencies,
coverage exclusions and coverage thresholds were unchanged.
