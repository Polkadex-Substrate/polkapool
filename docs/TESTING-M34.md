# M34: Swap settings keyboard dismissal

Branch: `feat/m34-swap-settings-dismissal`, based on main `6892e03` after
[PR #37](https://github.com/Polkadex-Substrate/polkapool/pull/37) merged.
Its [PR CI](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43113228078)
and [merge CI](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43115886909)
passed. These runs validate the baseline, not this change.

## Behavior

Swap settings is a non-modal panel. It now closes when keyboard focus moves
outside the panel and its trigger, matching existing outside-pointer dismissal.
Focus stays at the destination. Returning to the trigger alone does not close
it, so clicking it toggles the panel once rather than closing on focus and
reopening on click. Escape and Close still return focus to the trigger.

Dismissing settings preserves custom protection values and validation errors.
Reopening focuses the selected option. Typing and quote refreshes within the
panel keep focus and leave it open. The change adds a `focusin` listener to
the existing outside-pointer handler and removes it when the panel unmounts.
No transaction, quote, wallet, storage or validation rules changed.

## Test-first evidence

Three new screen regressions failed before implementation: Tab exit with valid
custom protection, Tab exit with invalid custom protection, and backward exit
past the settings trigger. The tests verify preservation on reopening and that
invalid settings retain their error. After implementation, both focused screen
files passed all 56 cases, including existing typing, quote-refresh, Escape,
Close and outside-pointer behavior. No coverage exclusions were changed.

Two browser cases at 320×700 cover these valid/invalid values, actual keyboard
focus, reopening, single-click toggling, Escape, Close, axe and horizontal
layout. They check page/console errors, unexpected requests and CSP violations.
They use a fake chain without an injected signer and do not send transactions.

## Validation

Node 22 `npm run check` passed 3,375 tests across 170 files, with two existing
fixture-dependent skips. Coverage remains 100% for statements (7,394), branches
(6,837), functions (1,524) and lines (5,286). Type checking, production build
and all 15 guards passed with socket tests enabled. First-load JS/CSS measures
499,015 bytes raw and 150,324 gzip, within unchanged budgets of 534,765 and
162,050 bytes. Two production builds were byte-identical across 41 files;
the Worker source digest was verified. The browser suite lists 82 cases in
23 files. Dependencies and coverage exclusions are unchanged.

## Browser execution limits

Both new cases were attempted locally, but macOS denied Chromium's
MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100) before
page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; passing DOM tests do not establish a Chromium pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m34-swap-settings-dismissal
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/settingsFocusDismissal.spec.ts
npm run dev
```

On Swap, open Settings and select Custom. Type 1.2, then Tab beyond the final
setting: the panel should close and focus should reach the payment field.
Reopen to verify 1.2 remains selected. Repeat with 9 and verify the validation
error remains. Shift+Tab past the trigger should close without returning focus.
Escape and Close should return focus to Settings. These checks need no transfer.
