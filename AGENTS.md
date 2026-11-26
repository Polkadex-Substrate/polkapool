# Required development workflow

The user requires strict test-driven development.

1. For every behavior change or bug fix, write the acceptance or regression
   test first. Run it and confirm it fails for the intended reason.
2. Implement the smallest change that makes that test pass.
3. Refactor only with the relevant tests green. Characterization tests for
   existing behavior may pass immediately; do not describe those as a red phase.
4. Run `npm run check` with Node 22. Keep the coverage gate at 100% for lines,
   statements, branches and functions across all runtime TypeScript in `src/`.
   Do not narrow coverage or add ignore hints to conceal missing tests.
   The only exceptions are the two `v8 ignore if` branches named in
   docs/DECISIONS.md 252 (the pallet's amount1_optimal check in
   `addLiquidityAmounts` and `simulateAdd`), which are proved unreachable.
5. Test async cancellation, account changes, uncertain submissions and reload
   recovery when changing transaction flows. Tests must never send real funds.
6. Report environment-blocked checks accurately. Keep socket integration
   tests enabled in the normal check command even when a sandbox cannot run them.
7. Use docs/PRODUCT-BACKLOG.md to select and track sprint work. Update affected
   items in the same commit/PR as implementation, fixes or acceptance work.
   Record status, dependencies and evidence; mark Done only when the item's
   acceptance criteria are met. At sprint close, preserve completed IDs,
   reconcile roadmap/acceptance notes and identify the next unblocked priority.

See [the latest review](docs/TDD-REVIEW.md) and
[testnet acceptance checks](docs/TESTING-BRIDGE.md).
