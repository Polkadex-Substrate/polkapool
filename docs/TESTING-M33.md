# M33: Keyboard dismissal of the wallet panel

Branch: `feat/m33-wallet-keyboard-dismissal`, based on main `39d2f72` after
[PR #36](https://github.com/Polkadex-Substrate/polkapool/pull/36) merged.

## Behavior and review

The wallet panel is non-modal. Previously, moving focus to another control
with Tab left it open. A pending clipboard rejection could subsequently select
its manual field and pull focus back into the panel.

Focus moving outside the wallet wrapper now closes the panel without changing
focus. Moving within the panel, including automatically selecting a manual
copy field, keeps it open. Returning to the trigger also keeps it open so a
single click can still toggle it; this avoids a focus-close/click-reopen race.
Escape and Close retain their explicit return-to-trigger behavior. Outside
pointer dismissal remains unchanged. Closing unmounts clipboard controls, so
late replies cannot affect focus or a reopened panel.

The implementation shares the existing outside-pointer handler with `focusin`
and removes both listeners on closure/unmount. It adds no timers, focus trap,
wallet requests, transaction changes, dependencies or storage writes.

## Test-first evidence

Four regressions failed before implementation: forward Tab dismissal,
backward Tab dismissal, and late clipboard success/rejection after dismissal
and reopening. All passed after the fix. The existing page-link and account
picker suites also passed (30 tests across the three focused files).

Two passing characterizations then covered trigger toggle/Escape behavior and
manual-field selection followed by Tab dismissal. Existing account-list tests
retain arrow navigation and account selection coverage.

Two browser cases at 320×700 cover late clipboard success/rejection without
focus theft, reopening with fresh feedback, forward/backward keyboard exit,
trigger toggling, Escape, axe and page/request/CSP checks. They use the fake
chain and do not submit transactions.

## Validation

Node 22 `npm run check` passed 3,371 tests across 170 files, with two existing
fixture-dependent skips. All four coverage metrics remain 100%: 7,392
statements, 6,837 branches, 1,524 functions and 5,282 lines. Type checking,
production build and all 15 guards passed, with socket tests enabled.
First-load JS/CSS measures 498,934 bytes raw and 150,317 gzip, within the
unchanged 534,765/162,050 budgets. Coverage exclusions are unchanged.
The final browser additions pass type checking; the suite lists 80 cases in
22 files. Two production builds are byte-identical across 41 files, with the
Worker source digest verified.

Both new browser cases were attempted locally. macOS denied Chromium's
MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100) before
page startup. No browser assertions ran. Hosted CI or a permitted machine
must validate them; unit coverage does not establish a browser pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m33-wallet-keyboard-dismissal
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/walletFocusDismissal.spec.ts e2e/mobileWalletHandoff.spec.ts
npm run dev
```

Open the wallet panel and Tab through its controls. When focus reaches the
next page control, the panel should close and focus should remain there.
Shift+Tab through the trigger to the preceding control should also dismiss it.
Reopen and press Escape: focus should return to the wallet trigger. In mobile
emulation, denied clipboard access should still select the manual URL field
inside the panel. The fixtures exercise late clipboard replies deterministically.
