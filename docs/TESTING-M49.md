# M49: Transfer-scoped recovery input

Branch: `feat/m49-recovery-input-identity`, based on main `80d5ee5` after
[PR #52](https://github.com/Polkadex-Substrate/polkapool/pull/52) merged.
Both baseline check and browser jobs passed.

## Behavior and TDD

The bridge recovery field previously kept its draft at the MoveProgress level.
Changing the displayed record could therefore carry a typed sending reference
into another transfer's recovery action. The field now owns its draft inside
a child keyed by network and transfer ID. It resets when either changes, when
no transfer is displayed, or when a known reference removes the recovery form.
Normal updates to the same unresolved transfer preserve the draft and focus.

Four regressions failed before implementation: changed ID, changed network,
absent record, and a known reference followed by an unresolved state. The
same-transfer preservation characterization passed before the fix. After the
minimal extraction, all 30 tests in the focused recovery, recheck and reference
copy files pass. Tests also verify that typing/resetting never triggers recovery
and that an explicit recovery action receives the new draft and current ID.

The change scopes UI state only. Hash validation, polling, transaction signing,
account authorization and persisted history formats are unchanged. No transaction
was sent. The existing bridge recheck browser cases serve as compatibility checks;
record identity replacement is covered by the component regressions.

## Validation

`npm run check` passed under Node 22: 3,489 tests in 178 files, with two
existing skips and socket integration tests enabled. Coverage remains 100%:
7,457 statements, 6,894 branches, 1,537 functions and 5,329 lines. Type checking,
production build and all 15 release guards passed. Dependencies, coverage
exclusions and thresholds are unchanged.

First-load JavaScript and CSS total 500,053 bytes (150,711 gzip), within the
unchanged 534,765 / 162,050 gzip budgets. Both selected bridge-recheck browser
cases were attempted but Chromium failed before page startup with macOS
`MachPortRendezvousServer` permission error 1100. No browser assertions ran;
compatibility checks still require CI or an unrestricted local environment.
The reproducible-build check passed across 41 byte-identical output files,
including the release digest that incorporates Worker sources.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m49-recovery-input-identity
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/bridgeRechecks.spec.ts
```
