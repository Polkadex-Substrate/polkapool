# M43: Initial-letter wallet navigation

Branch: `feat/m43-wallet-letter-navigation`, based on main `c02a562` after
[PR #46](https://github.com/Polkadex-Substrate/polkapool/pull/46) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43136693755)
passed; it validates the baseline, not this sprint.

## Behavior and TDD

The shared wallet/account list supports initial-letter navigation. Press a
letter or digit to focus the next visible name beginning with that character;
repeat it to cycle through matches and wrap around. Matching ignores case and
supports Unicode letters and numbers. This is initial-character navigation,
not buffered multi-character search. It changes focus and the list's Tab stop,
not selection. Enter or Space still explicitly activates the choice.

Alt, Control, Meta and composition events are ignored by this feature. Unknown
letters and other keys leave focus unchanged. Existing arrows, Home/End and
list-refresh behavior remain intact. No wallet or transaction rules change.

Four regressions failed before implementation: repeated-letter cycling and
uppercase, accented-letter and digit matches. The four focused list/wallet
files then passed 33 tests. Five later compatibility cases verify modifier and
composition handling, unmatched letters and explicit Enter/Space selection;
these are not described as the red phase.

The existing mobile Ethereum chooser browser scenario now navigates Alpha/Beta
by their initials and retains zero-provider-request and no-signature assertions.
Its synthetic metadata only opens the UI and supplies no executable bridge
route. No live wallet or transfer is needed for the tests.

## Validation

Node 22 `npm run check` passed 3,432 tests across 174 files, with two existing
fixture-dependent skips. Coverage is 100% for statements (7,449), branches
(6,875), functions (1,535) and lines (5,325). Type checking, production build
and all 15 guards passed with socket tests enabled. First-load JS/CSS measures
499,816 bytes raw and 150,630 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions are unchanged.
Two production builds are byte-identical across 41 files, with the Worker source
digest verified. The browser suite lists 87 cases in 26 files; this sprint extends
an existing scenario.

Both Ethereum chooser browser cases were attempted locally, but macOS denied
Chromium's MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100)
before page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; DOM tests and test listing do not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m43-wallet-letter-navigation
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/ethereumPickerDismissal.spec.ts
npm run dev
```

Open a wallet/account chooser and focus an option. Press the initial of a listed
name; repeat to cycle through matches. The selected account must not change until
Enter or Space is pressed. Tab and Shift+Tab should follow the newly focused
choice. Escape/Close and outside dismissal retain their existing behavior.
