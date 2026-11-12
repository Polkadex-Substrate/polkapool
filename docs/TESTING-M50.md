# M50: Saved-swap recovery drafts

Branch: `feat/m50-swap-recovery-identity`, based on main `356011a` after
[PR #53](https://github.com/Polkadex-Substrate/polkapool/pull/53) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

The swap-before-bridge recovery field previously stored its draft on the
workspace, allowing a typed transaction reference to remain when the saved
swap changed. It now owns state in a child keyed by network, checkpoint account
and checkpoint ID. Removing the recovery form discards the draft, including
when a saved hash is obtained or the checkpoint disappears. Updates to the
same unresolved checkpoint preserve both the draft and focus.

Four regression cases failed before implementation: changed checkpoint ID,
changed checkpoint account, removed checkpoint and a checkpoint that gained
a hash before becoming unresolved again. A same-checkpoint characterization
passed. All 111 tests across the focused bridge screens, bridge controller and
transfer-recovery identity files pass after implementation. Tests verify the
new draft is passed only on explicit recovery, the wrong account remains
disabled, and resets do not call recovery or send transactions.

The tests use scripted snapshot replacements to exercise identity transitions;
they do not claim a live wallet reproduced every transition. The existing
read-only recovery integration still verifies the hash, block, call, account
and asset pair passed to the lookup. Controller validation, transaction signing,
polling, account authorization and persistence formats are unchanged.

## Validation

`npm run check` passed under Node 22: 3,494 tests in 178 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,458 statements, 6,894 branches, 1,538 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,053 bytes (150,714 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. Both existing swap-recovery-saving
browser cases were attempted but Chromium failed before page startup with
macOS `MachPortRendezvousServer` permission error 1100. No browser assertions
ran. These compatibility cases still require CI or unrestricted local execution;
checkpoint identity replacement is covered by the component regressions.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m50-swap-recovery-identity
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/swapRecoverySaving.spec.ts
```
