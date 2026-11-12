# M46: Unavailable review controls

Branch: `feat/m46-hidden-review-focus`, based on main `6372b1f` after
[PR #49](https://github.com/Polkadex-Substrate/polkapool/pull/49) merged.
Its check and browser CI passed. Those results validate the baseline.

## Behavior and test-first evidence

The shared review focus trap skips controls hidden by a `hidden` or `inert`
ancestor, disabled controls (including those with an explicit tabindex), and
controls with negative tabindex. Eligibility is recalculated on each Tab press,
so restored controls participate immediately. Closed Details filtering,
composition protection, ordinary dismissal and focus return remain intact.

Five retained regression cases failed before implementation and now pass,
covering forward/backward wrapping and restoring eligibility. An additional
initial disabled-fieldset regression exposed a happy-dom limitation: its
`:disabled` matching does not model inherited fieldset state. That scenario
is therefore covered in the browser case, not by adding a production workaround.
The browser case inserts temporary boundary controls into a real review and
checks focus without activating those controls or sending a transaction.

This scope covers HTML availability and explicit tabindex; it does not claim
complete CSS visibility detection or native input-method verification.
No transaction, wallet, storage or connection behavior changed.

## Validation

The three focused modal files pass all 21 tests. `npm run check` passes:
3,463 tests in 175 files, with two existing skips and socket tests enabled.
Coverage remains 100%: 7,454 statements, 6,890 branches, 1,536 functions and
5,328 lines. Type checking, production build and all 15 release guards pass.
Dependencies, coverage exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 499,984 bytes (150,695 gzip), within the
unchanged 534,765 / 162,050 gzip budgets.
The reproducible-build check passed: two byte-identical builds across all 41
output files, including the release digest that incorporates Worker sources.

The selected Playwright case was attempted but Chromium failed before page
startup with macOS `MachPortRendezvousServer` permission error 1100. No browser
assertions ran locally; the expanded case requires CI or unrestricted local
execution. Browser fixture checks do not imply a new user-facing control.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m46-hidden-review-focus
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/reviewDetailsFocus.spec.ts
```
