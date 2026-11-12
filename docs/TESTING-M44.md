# M44: Preserve input-method and browser keyboard shortcuts

Branch: `feat/m44-wallet-keyboard-shortcuts`, based on main `ebdad9b` after
[PR #47](https://github.com/Polkadex-Substrate/polkapool/pull/47) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43138256266)
passed; it validates the baseline, not this sprint.

## Behavior and test-first evidence

Wallet/account lists now ignore all navigation keys carrying Alt, Control or
Meta, or flagged as composing by the input method. Previously this protection
applied only to initial-letter navigation; arrows and Home/End still moved
wallet focus and prevented the native action. The guard now runs before any
list navigation. Ordinary arrows, Home/End, initial letters, Enter and Space
retain their existing behavior. No wallet connection or transaction rules change.

Sixteen regressions failed before implementation: each of ArrowDown, ArrowUp,
Home and End with Alt, Control, Meta or composition. They verify the event is
not prevented, focus and the Tab stop stay on the current option, and nothing
is selected. After implementation the four focused list/wallet suites passed
54 tests, including M43's initial-letter and explicit-selection cases.

The mobile Ethereum chooser browser scenario adds Control+Home and Control+End
while Beta is focused. Existing navigation, dismissal, axe, no-provider-request
and no-signature checks remain enabled. Composition coverage uses DOM events;
it does not claim testing with a real operating-system input method. Synthetic
metadata only exposes the chooser UI and supplies no executable bridge route.

## Validation

Node 22 `npm run check` passed 3,450 tests across 174 files, with two existing
fixture-dependent skips. Coverage is 100% for statements (7,451), branches
(6,876), functions (1,535) and lines (5,326). Type checking, production build
and all 15 guards passed with socket tests enabled. First-load JS/CSS measures
499,825 bytes raw and 150,639 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions are unchanged. The browser suite lists
87 cases in 26 files; this sprint extends an existing case.
Two production builds are byte-identical across 41 files, with the Worker
source digest verified.

Both Ethereum chooser browser cases were attempted locally, but macOS denied
Chromium's MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100)
before page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; DOM tests and test listing do not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m44-wallet-keyboard-shortcuts
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

Open a wallet/account chooser and focus an option other than the first.
Control+Home/End should not change the focused wallet or select it. Ordinary
Home/End and arrows should still navigate. With an input method active,
composition navigation should remain available to that input method.
