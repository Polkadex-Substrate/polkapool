# M47: Empty wallet-list navigation

Branch: `feat/m47-empty-wallet-navigation`, based on main `a3f3d13` after
[PR #50](https://github.com/Polkadex-Substrate/polkapool/pull/50) merged.
Both check and browser jobs passed for that baseline.

## Scope and TDD

A navigation event delivered to an empty shared Listbox previously attempted
`undefined.focus()` for ArrowUp, ArrowDown, Home and End. The component now
returns before consuming the event or attempting focus. This is component
resilience for empty/update states, not evidence of a reproduced live wallet
provider outage. Wallet discovery and transaction behavior are unchanged.

Four regressions failed with the undefined-focus error before the one-line
fix. Each removes existing options, sends a navigation event to the empty
list and checks for errors, default prevention, focus changes and activation.
The same test then restores choices and verifies the single tab stop and
normal End navigation, without automatically selecting a wallet.

The focused empty-list, focus-preservation and letter-navigation files pass
all 32 tests. No coverage exclusions, thresholds or dependencies changed.
The existing Ethereum chooser browser case is retained as a compatibility
check; it does not simulate an empty live provider list.

## Validation

`npm run check` passed under Node 22: 3,468 tests in 176 files, with two
existing skips and socket integration tests enabled. Coverage is 100% for
7,456 statements, 6,892 branches, 1,536 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. First-load JavaScript and
CSS total 500,013 bytes (150,702 gzip), within the unchanged 534,765 / 162,050
gzip budgets.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

Both existing Ethereum chooser browser cases were attempted. Chromium failed
before page startup with macOS `MachPortRendezvousServer` permission error
1100, so no browser assertions ran locally. CI validation remains necessary.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m47-empty-wallet-navigation
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
```
