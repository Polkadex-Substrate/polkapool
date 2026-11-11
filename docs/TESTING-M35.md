# M35: Review focus with collapsed Details

Branch: `feat/m35-review-details-focus`, based on main `c408f66` after
[PR #38](https://github.com/Polkadex-Substrate/polkapool/pull/38) merged.

## Behavior

The shared review focus trap previously counted interactive controls inside
collapsed Details sections. In an outgoing bridge review with an unconfirmed
pasted recipient, Confirm is disabled: backward wrapping could target a hidden
address link instead of the visible Details summary.

Wrap targets now exclude descendants concealed by a closed Details ancestor.
Only that section's first direct summary and its descendants remain eligible.
The filter evaluates current DOM state on every Tab press, so opening or
closing a section changes the eligible controls immediately. Nested sections
must be exposed by every ancestor. A section without an explicit summary
cannot expose its hidden child controls as wrap targets.

This change is limited to Details visibility. It does not claim a general
focusability implementation for arbitrary CSS, inert subtrees or positive
`tabindex` ordering. Current dialog structure, Escape handling, transaction
validation, approvals and signing behavior are unchanged.

## Test-first evidence

Five regressions failed before implementation: backward wrapping with closed
Details, the same with nested Details, forward wrapping from the last visible
summary, closing a previously open section, and a section with no summary.
All five passed after implementation; the focused hook/wallet suite passed
nine tests.

A passing integration characterization covers the actual outgoing bridge
review with a different pasted recipient and disabled Confirm, then opening
and closing Details. The fixture originally used the connected wallet's
address, which correctly left Confirm enabled; it now uses a different address.
The DOM environment does not implement native Enter toggling for summary, so
this integration test explicitly sets `details.open`. It verifies focus targets,
not native disclosure activation. All 14 move-details tests pass.

A browser regression covers the shared hook in the production Swap review at
320×700: initial heading focus, backward and forward wrapping, native Enter
opening/closing Details, axe, Escape and zero signatures. It is a regression
check for the shared hook, not browser proof of the bridge-specific hidden
address case. The tests use fake chain/wallet fixtures and send no live funds.

## Validation

The final Node 22 `npm run check` passed 3,382 tests across 171 files, with
two existing fixture-dependent skips. Coverage is 100% for statements (7,402),
branches (6,843), functions (1,526) and lines (5,291). Type checking, production
build and all 15 guards passed, with socket suites enabled. First-load JS/CSS
is 499,224 bytes raw and 150,429 gzip, within unchanged 534,765/162,050 budgets.
The browser suite lists 83 cases in 24 files. Dependencies and coverage
exclusions are unchanged. Two production builds are byte-identical across
41 files, with the Worker source digest verified. PR #38's CI runs were still
pending at last check; they are not reported as successful here.

## Browser execution limits

The new browser case was attempted locally, but macOS denied Chromium's
MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100) before
page startup. No browser assertions executed. Hosted CI or a permitted machine
must validate native keyboard behavior. DOM tests and test listing do not
establish a Chromium pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m35-review-details-focus
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/reviewDetailsFocus.spec.ts
npm run dev
```

On a configured bridge route, review an outgoing transfer to a different pasted
recipient without checking recipient confirmation. Do not submit. Shift+Tab
from the review heading should focus the collapsed Details summary. Open Details
and repeat: the last exposed address control should be reachable. Close Details
and verify it returns to the summary. Escape should dismiss the review. The
unit fixture exercises this state without a deployed bridge or real funds.
