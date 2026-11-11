# M36: Return focus after review cancellation

Branch: `feat/m36-review-focus-return`, based on main `21c00d4` after
[PR #39](https://github.com/Polkadex-Substrate/polkapool/pull/39) merged.
Its observed CI run was cancelled, so this sprint does not claim that run passed.

## Behavior

Closing a review with Escape, Close or Cancel now returns keyboard focus to
the control that opened it. The shared modal hook records the opener before
focusing the heading and restores it on cleanup only when it remains connected
and enabled, and focus is still in the departing dialog or has fallen to the
page body. A new screen or another deliberately focused control keeps focus.
Removed or disabled openers are not focused. This also handles repeated review
cancellation under React StrictMode.

The real Swap review preserves the typed amount when cancelled and can be
reopened from the focused Review button. Transaction and approval rules are
unchanged. A submission that removes or disables the opener does not receive
an inappropriate focus return. No signatures or live transfers are needed to
test cancellation.

## Test-first evidence

Four tests failed before implementation: Escape, Close, Cancel and repeated
StrictMode cancellation. All passed after implementation. The initial focused
hook/wallet suites passed 13 tests. Five passing characterizations cover removed
and disabled openers, focus deliberately moved elsewhere, an absent opener and
an unrendered review. A real Swap screen test verifies focus return and retained
amount. These later characterizations are not described as a red phase.

The full run also exposed a Pool test reading the asynchronously loaded position
before it appeared. The isolated suite passed. Its existing exact expectation
now uses `findByText` to await the position instead of a synchronous query;
there is no sleep or weakened assertion. The three focused screen/hook files
passed 68 tests before the final full check.

The existing mobile browser review scenario now exercises Escape, Cancel and
Close, reopening by Enter, retained amount, and zero wallet signatures, alongside
its Details, focus-wrap and axe checks. The case was attempted locally, but
macOS denied Chromium's MachPortRendezvousServer `bootstrap_check_in`
(permission denied 1100) before page startup. No browser assertions executed.
Hosted CI or a permitted machine must validate the browser behavior.

## Validation

The final Node 22 `npm run check` passed 3,394 tests across 172 files, with two
existing fixture-dependent skips. Coverage remains 100% for statements (7,407),
branches (6,850), functions (1,527) and lines (5,296). Type checking, production
build and all 15 guards passed with socket tests enabled. First-load JS/CSS is
499,437 bytes raw and 150,483 gzip, within unchanged 534,765/162,050 budgets.
The browser suite lists 83 cases across 24 files; this sprint extends an existing
case. Dependencies and coverage exclusions remain unchanged.
Two production builds were byte-identical across 41 files, with the Worker
source digest verified.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m36-review-focus-return
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/reviewDetailsFocus.spec.ts
npm run dev
```

Enter a swap amount and open Review. Press Escape: focus should return to Review
and the amount should remain. Press Enter to reopen, then use Cancel or Close
and check the same behavior. Do not confirm a transfer for these checks.
