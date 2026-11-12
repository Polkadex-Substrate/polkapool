# M41: Preserve focus after delayed clipboard failures

Branch: `feat/m41-clipboard-focus-ownership`, based on main `940f5bd` after
[PR #44](https://github.com/Polkadex-Substrate/polkapool/pull/44) merged.
The [PR CI run](https://github.com/Polkadex-Substrate/polkapool/actions/runs/43133103159)
passed; that validates the baseline, not this change.

## Behavior and TDD

The shared clipboard hook now records the focused element when a copy attempt
starts. If copying fails, it focuses and selects the manual field only if focus
still belongs to that element. A user who tabs or clicks elsewhere keeps focus
there. The read-only fallback and accessible copying instructions remain
available. A deliberate retry records its own focus owner and can select the
complete fallback again. Success, duplicate prevention and stale-reply
cancellation retain their existing behavior.

Five regressions failed before implementation, covering page links, Activity
details, transaction references, bridge addresses and Polkadex receiving
addresses. They reject a deferred clipboard write after keyboard focus moves
to the next action, then verify fallback availability and an intentional retry.
The retry assertion was corrected to query the current textarea because most
controls remove their old fallback while another attempt is pending. All 15
clipboard accessibility tests pass, including existing immediate-failure and
pending-success checks.

Both Activity detail browser cases now keep the row mounted, move focus to
search, reject a pending copy, and verify that focus stays on search while the
full fallback appears. The cases retain filtering, stale replies, manual copying,
axe, saved-history integrity and zero-signature assertions. No transaction or
storage rules changed, and no live transfer is used.

## Validation

Node 22 `npm run check` passed 3,417 tests across 172 files, with two existing
fixture-dependent skips. Coverage remains 100% for statements (7,440), branches
(6,865), functions (1,533) and lines (5,320). Type checking, production build
and all 15 guards passed, with socket tests enabled. First-load JS/CSS measures
499,523 bytes raw and 150,510 gzip, within unchanged 534,765/162,050 budgets.
Dependencies and coverage exclusions remain unchanged.
Two production builds are byte-identical across 41 files, with the Worker
source digest verified. The browser suite lists 87 cases across 26 files;
this sprint extends two existing cases.

Both Activity detail browser cases were attempted locally, but macOS denied
Chromium's MachPortRendezvousServer `bootstrap_check_in` (permission denied 1100)
before page startup. No browser assertions executed. Hosted CI or a permitted
machine must validate them; DOM tests do not establish a Chromium pass.

## Run locally

Use Node 22 and npm 10.9.x:

```sh
git fetch origin
git switch feat/m41-clipboard-focus-ownership
git pull --ff-only
npm ci
npm run check
npx playwright install chromium
npm run test:e2e -- e2e/activityDetailsCopy.spec.ts
npm run dev
```

The deferred failure is reproducible with the test fixture. If clipboard
permission is denied during ordinary use, a manual field should still appear.
If focus stayed on Copy, its full value should be selected; if focus moved to
another control, it should stay there. Returning to Copy and retrying should
select the manual field after another failure.
