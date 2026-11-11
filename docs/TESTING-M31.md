# M31: Bridge address copying and clipboard accessibility

## PR #35 CI follow-up

[Job 130814294828](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43107427314/job/130814294828)
ran 76 browser cases: 74 passed and two failed. The trace identifies both causes:

- The incoming address-copy fixture had `evmTx: null`. Incoming saved moves
  require their Ethereum transaction payload, so the production reader correctly
  rejected the row before any Copy button could render. The shared browser fixture
  now supplies that payload. Its test failed through the production parser before
  the correction and passes for both directions afterward. The incoming scenario
  also stubs only chain identity and pending receipt reads, so background tracking
  cannot reach a live endpoint or submit a transaction.
- During the pool CTA's disabled-to-enabled transition, axe measured `#fefefe`
  text on `#e6007a`: 4.48:1, below 4.5:1. The final color pair is compliant.
  Primary CTA colors now switch immediately. A failing CSS regression drove this
  change; companion checks verify resting, hover and disabled color pairs. The
  mobile pool scenario checks the computed transition property and retains its
  original axe assertions, without sleeps, retries or rule exclusions.

The follow-up full check passes 3,342 tests across 168 files, with two existing
fixture skips, unchanged 100% coverage, and all 15 guards. The three targeted
browser cases were attempted locally but macOS again blocked Chromium before
page startup. Hosted CI must confirm the browser fixes. Earlier results below
describe the original M31 validation.

Branch: `feat/m31-bridge-address-copy`, based on main `fce1738` after
[PR #34](https://github.com/Polkadex-Substrate/polkapool/pull/34) merged.
The merge run was cancelled. The later
[PR run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43104831105)
passed its main check but reported 72 browser passes and two failures.
Those failures and the product fixes are recorded below.

## Bridge address behavior

Recipient, source-wallet, gateway, token and host address controls now show
copying progress and prevent repeated requests. The full address, including
its letter case, is copied. When clipboard access is denied, missing or throws,
the control selects a read-only field containing the complete address. Retrying
an immediate failure restores the complete selection.

Each address owns its feedback. A replacement transfer or network also resets
the progress-view control, even when its recipient address is identical.
Late replies cannot update or focus a newer control. Separate history rows
with identical recipients keep independent status and description IDs. Status
updates for the same transfer and address preserve an existing copy attempt.

Ethereum explorer links still use the configured explorer. Polkadex addresses
never receive Ethereum explorer links. Manual fields wrap at mobile widths and
follow a field, Copy button, explorer-link keyboard order. Copying does not
check a transfer, confirm a recipient, request approval, sign, send, or change
saved history. Closing review, switching accounts, disconnecting, filtering
and navigating away invalidate unfinished feedback.

## CI findings and accessibility fixes

PR #34's two new Activity browser scenarios exposed real accessibility issues:

- A native disabled Copy button lost focus in Chromium and remained unfocused
  after the clipboard completed.
- The fallback field pointed its description at a named status node. Chromium
  read that node's label, "Activity details copy status", instead of the manual
  copying instructions.

Bridge addresses, Activity details, transaction references and Polkadex
receiving addresses now use the shared clipboard hook. Their buttons remain
focusable with `aria-disabled` while busy. A synchronous guard in the handler
blocks repeated keyboard or click requests, including before React renders
progress. The buttons retain disabled styling. Completion does not move focus
back if the user has deliberately moved elsewhere.

Named live status regions remain available. Field and button descriptions
point to the actual message in a separate, unlabelled child span. Receiving
addresses now share the same lifecycle implementation as the other controls.
Existing receiving-address tests continue to cover selection, account changes,
unmount and wallet-source changes.

M30's two browser scenarios remain enabled with their focus and description
assertions unchanged. The existing reference and receiving-address browser
scenarios also assert these behaviors. Passing DOM tests do not establish a
Chromium pass for the fixes.

## Test-first evidence

Twelve bridge-address acceptance cases failed before implementation. Four
directly reproduced stale success/failure on a new transfer or network with
the same address. The other cases cover progress, duplicate prevention,
selected fallback, retries and address replacement. All twelve passed after
the minimal implementation.

Eight later accessibility regressions failed before their fixes, covering
focusable busy controls and message descriptions across all four controls.
The first description assertions passed in the DOM accessibility shim even
though Chromium had failed. The regressions therefore also verify that the
description target has the message text and no overriding `aria-label`.
The browser assertions continue to verify the computed accessible description.

Eight passing address characterizations cover independent rows, repeated
immediate failure, explorer links, keyboard order, Polkadex selection, transfer
status updates and account/navigation boundaries. Three review integration
characterizations cover complete wallet/contract selection and late success
or rejection after closing and reopening the dialog, without any submission.
The six focused clipboard/review files pass 85 tests.

Two new browser scenarios cover incoming and outgoing saved moves at 320 px:
real clipboard writes, denied and unavailable clipboard fallbacks, selection,
keyboard order, pending feedback after filtering, reload and preserved
recipients. They check axe, layout, no signatures/submissions, and no unexpected
requests, CSP violations or page/console errors.

## Run locally

Use Node 22 (`>=22.10.0 <23`) and npm 10.9.x.

```sh
git fetch origin
git switch feat/m31-bridge-address-copy
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
npm run dev
```

Focused checks:

```sh
npm test -- test/ui/bridgeAddressCopy.test.tsx test/ui/clipboardAccessibility.test.tsx test/ui/moveDetails.test.tsx
npm run test:e2e -- e2e/bridgeAddressCopy.spec.ts e2e/activityDetailsCopy.spec.ts
```

In Activity, copy a saved move's recipient by keyboard. With clipboard access
denied, check that its complete address is selected and the instructions are
associated with the field. In a bridge review, the same fallback is available
for source and contract addresses under Details. Copying requires no transfer
confirmation. Use the fixtures for repeatable failures and pending requests.

## Validation and limits

The full check passed 3,337 tests across 166 files with two existing
fixture-dependent skips. Coverage is 100% for statements (7,380), branches
(6,829), functions (1,518) and lines (5,267). Type checking, the production
build and all 15 guards passed; socket suites remained enabled. The build and
guards also passed after the final CSS selector review. Focused tests passed
again after reviewing the independent-status assertions.

First-load JS and CSS are 497,679 bytes raw and 150,096 gzip, within the
unchanged budgets of 534,765 and 162,050 bytes. Two production builds were
byte-identical across 41 files, including the release manifest; the Worker
source digest check passed. The browser suite lists 76 cases across 20 files.

Both new bridge scenarios and M30's two Activity scenarios were attempted
locally. macOS denied Chromium's `bootstrap_check_in` for
MachPortRendezvousServer (permission denied 1100) before page startup. None
of their browser assertions executed. The new cases and CI corrections still
need hosted Chromium or a permitted machine; DOM tests and test listing do
not establish a browser pass. PR #34's 72 passes do not validate these fixes.
No live testnet transfer or relayer delivery was performed. Dependencies,
coverage thresholds and coverage exclusions were unchanged.
