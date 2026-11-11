# M37: Pool settings keyboard dismissal

Branch: `feat/m37-pool-settings-dismissal`, based on main `cb4148e` after
[PR #40](https://github.com/Polkadex-Substrate/polkapool/pull/40) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43120045042)
passed. That validates the baseline, not this sprint's browser changes.

## Behavior and TDD

Pool settings now closes when focus moves outside both the panel and its
trigger, matching Swap settings. Focus stays at its destination. Custom
protection values and validation errors survive reopening, as do deposit
amounts and withdrawal percentages. Moving within settings or back to the
trigger leaves it open; Escape and Close keep their explicit focus return.
The existing pointer handler also handles `focusin`, with listener cleanup
on unmount. No transaction, quote, wallet or validation rules change.

Five regressions failed before implementation: forward exit for valid and
invalid protection in both deposit and withdrawal forms, and backward exit
past the trigger. All five reached the expected still-open-panel assertion.
After implementation, the withdrawal preservation assertion was corrected to
inspect the native radio's `checked` property rather than `aria-checked`.
All 19 Pool screen tests pass, including existing explicit-close and outside
pointer behavior. No test sends a live transaction.

Two mobile browser cases cover deposit and withdrawal settings at 320×700:
custom protection, validation, keyboard exit, reopening, single-click trigger
toggling, Escape, retained form input, axe and layout. They use the fake chain
without an injected signer and check page/console errors, unexpected requests
and CSP violations.

## Validation

Node 22 `npm run check` passed 3,400 tests across 172 files, with two existing
fixture-dependent skips. Coverage remains 100% for statements (7,409), branches
(6,850), functions (1,527) and lines (5,300). Type checking, production build and
all 15 guards passed with socket suites enabled. First-load JS/CSS measures
499,437 bytes raw and 150,488 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions are unchanged. The browser suite lists
85 cases across 25 files.
Two production builds are byte-identical across 41 files, with the Worker
source digest verified.

Both new browser cases were attempted locally, but macOS denied Chromium's
MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100) before
page startup. No browser assertions ran. Hosted CI or a permitted machine must
validate them; passing unit tests and test listing do not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m37-pool-settings-dismissal
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/poolSettingsFocus.spec.ts
npm run dev
```

On Pool, enter a deposit amount or choose a withdrawal percentage. Open
Settings, select Custom and type 1.2. Tab beyond the field: settings should
close without moving focus back. Reopen and verify the value and form input
remain. Repeat with 9 to verify its validation error persists. Shift+Tab past
the trigger should also dismiss; Escape should return focus to Settings.
Do not submit a deposit or withdrawal for these checks.
