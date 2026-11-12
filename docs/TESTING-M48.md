# M48: Transaction-result focus ownership

Branch: `feat/m48-tracker-focus-ownership`, based on main `9f2d231` after
[PR #51](https://github.com/Polkadex-Substrate/polkapool/pull/51) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

Swap and Pool share a transaction tracker. Previously, a successful or terminal
update always focused its heading, including when the user had deliberately
focused a reference-copy button or another part of the app while waiting.
The tracker now focuses the heading only when the document body owns focus.
The existing polite live region continues to announce results. A focused
control, including a manual-copy field, retains ownership of keyboard focus.

Twelve regression cases failed before implementation: in-block success,
finalization, rejection, failure, invalidation and dropping, each while focus
was on a copy button or an outside action. Two passing characterizations cover
the heading fallback and an unresolved signing update. All 45 tests in the
three focused tracker/reference files pass after the minimal fix.

A new browser case holds the fake wallet response, moves focus to the Activity
navigation link, then releases the response and checks focus after finalization.
Only the in-process test wallet and fake chain transact; no live funds are used.
The test also checks the result's live region and exactly one fake signature
and included transaction. It verifies DOM focus, not screen-reader speech.
Transaction construction, signing, outcome classification and storage are unchanged.

## Validation

`npm run check` passed under Node 22: 3,483 tests in 177 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,456 statements, 6,894 branches, 1,536 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,053 bytes (150,705 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. Playwright discovers 88 tests in
27 files. The new browser case was attempted, but Chromium failed before page
startup with macOS `MachPortRendezvousServer` permission error 1100. No browser
assertions ran. A subsequent correction to the test's wallet-delay setup passes
type checking and discovery; browser execution still requires CI or an
unrestricted local environment.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m48-tracker-focus-ownership
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/trackerFocus.spec.ts
```
