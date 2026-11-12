# M45: Composition-safe dismissal

Branch: `feat/m45-composition-safe-dismissal`, based on main `189cc83` after
[PR #48](https://github.com/Polkadex-Substrate/polkapool/pull/48) merged.
Its [PR CI](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43139539575)
and [merge CI](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43140241384)
passed; those runs validate the baseline, not this sprint.

## Behavior and TDD

Escape marked as part of input-method composition no longer dismisses Swap
settings, Pool settings, the Polkadex wallet menu, Ethereum wallet choices or
transaction reviews. The review focus trap also leaves composing Tab events
alone. Ordinary Escape retains closure and focus return; native composition
is not prevented. This extends M44's list-navigation protection to the
surrounding controls that also process keyboard events.

Six regressions failed before implementation: one Escape case for each of the
five surfaces and a composing Tab case in the shared review hook. After the
minimal guards were added, all 105 tests in the five focused UI files passed.
They verify panels stay open, focus and custom protection values remain, no
provider is requested, and a later ordinary Escape still closes normally.

Existing browser cases for all five surfaces now dispatch composing keyboard
events before checking ordinary navigation/dismissal. These verify browser
handling of the event flags; they do not claim testing with a real operating-
system input method. Existing no-signature and no-transfer assertions remain.
No wallet, validation, transaction or storage behavior changed.

## Validation

`npm run check` passed under Node 22: 3,456 tests passed in 174 files, with
two existing skips. Socket integration tests remained enabled. Coverage is
100% for 7,453 statements, 6,886 branches, 1,535 functions and 5,327 lines.
Type checking, production build and all 15 release guards passed. No coverage
exclusions, thresholds or dependencies changed.

First-load JavaScript and CSS total 499,881 bytes (150,648 gzip), within the
unchanged 534,765-byte / 162,050-byte gzip budgets. The reproducible-build
check passed for all 41 output files and the Worker source digest.

Playwright discovers 87 tests in 26 files. All nine selected browser cases
were blocked before page startup: local Chromium exits with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
these cases still need execution in CI or an unrestricted local environment.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m45-composition-safe-dismissal
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/reviewDetailsFocus.spec.ts e2e/settingsFocusDismissal.spec.ts e2e/poolSettingsFocus.spec.ts e2e/ethereumPickerDismissal.spec.ts e2e/mobileWalletHandoff.spec.ts
npm run dev
```

With an input method active in a settings field, Escape used to cancel composition
should leave settings and the typed value intact. After composition ends, ordinary
Escape should close the panel and return focus as before. Verify the same distinction
in a review without submitting a transaction. Fixtures cover the event flags
without requiring a live wallet or transfer.
