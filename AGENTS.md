# Required development workflow

The user requires strict test-driven development.

1. For every behavior change or bug fix, write the acceptance or regression
   test first. Run it, verify it fails for the intended reason, and commit the
   failing tests and their fixtures as a separate red commit. This applies
   to fixes found during self-review, independent review or CI.
2. Implement the smallest change that makes that test pass. Commit the
   implementation and any accompanying documentation in a separate green
   commit. Keep test edits in the red commit.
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

8. Before every pull request, the author reviews the full diff against the
   intended base and checks it against the issue's acceptance criteria.
   Inspect changed behavior, relevant failure paths, tests, documentation
   and commit order. Fix findings, rerun affected checks, and review the
   final diff. In the PR or CEO hand-off, record the self-review result,
   red and green evidence, coverage and any checks still outstanding.
   The independent review required by the development process follows.

See [the latest review](docs/TDD-REVIEW.md) and
[testnet acceptance checks](docs/TESTING-BRIDGE.md).

## CTO coordination (read first each working day)

Priorities, standing instructions, decisions and status for this repository live in `docs/cto/`. Read `docs/cto/README.md` once, then each day read `docs/cto/FROM-CTO.md`, `docs/cto/DECISIONS.md`, and new comments on issue #145 ("CTO notes").
The backlog is the GitHub Project https://github.com/orgs/Polkadex-Substrate/projects/50: file every item there with a priority. `docs/PRODUCT-BACKLOG.md` (rule 7) keeps sprint evidence.
At the end of each working block update `docs/cto/STATUS.md` in the same pull request as the work.
Nothing is merged, deployed, signed or published without the CEO. No credentials anywhere.
