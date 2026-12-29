# Required development workflow

Start with [the workstream startup guide](STARTUP.md) on each handoff.

Testing and review match the risk of the change (CEO, 24 December 2026). This
replaces strict test-driven development for every change. A branch that was
already in review on that date finishes under the old rules.

## The three levels

| Level | What it covers | Tests | Review |
|---|---|---|---|
| **MONEY** | Anything that builds, signs, submits or interprets a transaction. Amounts, balances, fees, prices, limits. Keys, wallets, sessions, login. The bridge. Order handling. Data migrations. Release, deploy, CI and security checks. | Strict test-driven development: the failing test first, with failure and race cases. | A separate full review by a senior reviewer who did not write the code. |
| **NORMAL** | Other features, data display, server reads, navigation, state. | In the same pull request, for the main behaviour and the likely failures, in any order. A bug fix has a test that fails without the fix. | One review by someone who did not write the code. |
| **LIGHT** | Copy, styling, layout, docs, images. | No new tests. The existing checks pass, and the author looks at the screen at desktop and phone width. | None required beyond the author's own check of the diff. |

- The highest level touched sets the level. If unsure, go one level up. Judge
  by what the code does, not by its folder or size.
- State the level and a one-line reason in every pull request. The reviewer can
  raise it.
- Keep all existing tests. Never delete, skip or weaken one to get a change
  through.
- One fix round per pull request. A second one only for a blocker or a High
  finding. Other findings are fixed in that round or go to the backlog.
- Run the affected tests while working and the full suite once at the end.
- Test evidence goes in the pull request only.
- One hand-off to an agent is one deliverable. Split anything large. Give a
  short brief with exact file paths, and search long files instead of reading
  them whole.

## MONEY work

1. Write the acceptance or regression test first. Run it, verify it fails for
   the intended reason, and commit the failing tests and their fixtures as a
   separate red commit. This applies to fixes found in review too.
2. Implement the smallest change that makes it pass, in a separate green commit
   with its documentation. Keep test edits in the red commit.
3. Refactor only with the tests green. Characterization tests for existing
   behavior may pass at once; do not call those a red phase.
4. Test async cancellation, account changes, uncertain submissions and reload
   recovery when a transaction flow changes.
5. For a safety check, remove it locally, see a test fail, then restore it.

Separate red and green commits are required for MONEY only.

## Coverage

`npm run check` enforces it (`vitest.config.ts`): **100%** of lines, statements,
branches and functions for each MONEY path below, and at least **90%** of all
measured code together. Everything stays measured. A new file that handles
transactions, amounts or wallets joins the list in the same pull request, in
both places; `test/guards/coverageLevels.test.ts` compares them.

<!-- money-paths -->
- `src/core/**`
- `src/wallets/**`
- `src/chain/**`
- `src/bridge/**`
- `src/config/**`
- `worker/**`
- `scripts/release/lib/**`
- `scripts/spikes/lib/**`
- `src/features/swap/**`
- `src/features/pool/**`
- `src/features/bridge/**`
- `src/features/activity/ActivityPage.tsx`
- `src/features/activity/filter.ts`
- `src/features/activity/recheck.ts`
- `src/features/activity/store.ts`
- `src/features/status/direction.ts`
- `src/ui/AppServices.tsx`
- `src/ui/ProtectionSettings.tsx`
- `src/ui/TxProgress.tsx`
- `src/ui/WalletBalances.tsx`
- `src/ui/WalletMenu.tsx`
- `src/ui/environment.ts`
- `src/ui/explorerLinks.ts`
- `src/ui/factories.ts`
- `src/App.tsx`
- `src/main.tsx`
<!-- /money-paths -->

The release, guard and CI scripts outside this list, and the workflows, are
MONEY work too. They run as child processes, so their tests cover them without
a coverage number.

No ignore hints. The only exceptions are the two `v8 ignore if` branches named
in decision 252 (proof in docs/archive/DECISIONS-FULL-2026-12-24.md; the pallet's amount1_optimal check in
`addLiquidityAmounts` and `simulateAdd`), which are proved unreachable. The
`ignore-hints` guard refuses any other.

## Every change

- Before changing anything a user sees, read [the UX rules](docs/UX-RULES.md) and
  [the design system](docs/DESIGN.md). The design system wins where they differ.
- Run `npm run check` with Node 22. Tests must never send real funds.
- Report environment-blocked checks accurately. Keep socket integration tests
  enabled in the normal check command even when a sandbox cannot run them.
- Use the [Polkapool project](https://github.com/orgs/Polkadex-Substrate/projects/50)
  for priority, status, iteration and rank, and its linked issues for evidence,
  dependencies, blockers and the next action. Check the saved fields and keep
  unfinished acceptance work open. Preserve completed IDs.
- Before every pull request, review the full diff against the intended base and
  the issue's acceptance criteria. Fix what you find and check the final diff.

See [the latest review](docs/TDD-REVIEW.md) and
[testnet acceptance checks](docs/TESTING-BRIDGE.md).

## CTO coordination (read first each working day)

Read the Project README under Project details each day, then the prioritized
backlog and new comments on active issues. Keep cards current. Post a Project
status update at every handoff as described in [STARTUP.md](STARTUP.md). Keep private
information out of the public repository. Follow the authorization for the
current run. Merge permission does not grant release or signing permission.
